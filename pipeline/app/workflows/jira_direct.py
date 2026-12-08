"""A durable Jira comment attempt; an ambiguous dispatch is never repeated."""

import asyncio
import json
import re
import time

import httpx
from pymongo.errors import DuplicateKeyError
from tierx_workflows.jira_direct import comment_request, decrypt

from app.core.config import settings
from app.workflows.tools import NodeFailure, now


async def post_comment(url, body, token):
    async with httpx.AsyncClient(timeout=10, trust_env=False, follow_redirects=False) as client:
        async with client.stream("POST", url, json=body, headers={"Authorization": f"Bearer {token}"}) as response:
            if 400 <= response.status_code < 500 and response.status_code != 408:
                return "REJECTED", f"JIRA_DIRECT_HTTP_{response.status_code}"
            if response.status_code == 201:
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > 65536:
                        break
                    data.extend(chunk)
                else:
                    comment_id = json.loads(data).get("id")
                    if isinstance(comment_id, str) and re.fullmatch(r"[0-9]{1,32}", comment_id):
                        return "DELIVERED", comment_id
    return "UNCERTAIN", "JIRA_DIRECT_DELIVERY_UNCERTAIN"


def receipt(row):
    if row["state"] == "DELIVERED":
        return {key: row[key] for key in ("state", "issue", "comment_id", "duration_ms")}
    raise NodeFailure(row.get("error", "JIRA_DIRECT_DELIVERY_UNCERTAIN"))


async def deliver(db, platform, run, job, code, issue, text):
    deliveries = db.v2_jira_comment_deliveries
    identity = job["job_id"]
    prior = await deliveries.find_one({"_id": identity})
    if prior:
        if prior["state"] == "DISPATCHING":
            await deliveries.update_one({"_id": identity, "state": "DISPATCHING"}, {"$set": {
                "state": "UNCERTAIN", "error": "JIRA_DIRECT_DELIVERY_UNCERTAIN", "completed_at": now()
            }})
            prior = await deliveries.find_one({"_id": identity})
        return receipt(prior)
    if run.get("parent_run_id"):
        raise NodeFailure("JIRA_DIRECT_ROOT_ONLY")
    pinned = run["resources"].get("jira_direct", {}).get(code)
    if not pinned:
        raise NodeFailure("JIRA_DIRECT_CONNECTION_UNAVAILABLE")
    current = await platform.workflow_jira_direct_connections.find_one({"_id": code})
    try:
        url, body = comment_request(pinned, current, run.get("source_reference") or {}, run["tenant_id"], issue, text)
    except ValueError as exc:
        raise NodeFailure(str(exc)) from exc
    try:
        token = decrypt(current, settings.webhook_secret_encryption_key)
    except Exception:
        raise NodeFailure("JIRA_DIRECT_CREDENTIAL_UNAVAILABLE") from None
    row = {"_id": identity, "run_id": run["run_id"], "job_id": identity, "issue": issue,
           "connection_code": code, "connection_revision": current["revision"], "state": "DISPATCHING",
           "started_at": now()}
    try:
        await deliveries.insert_one(row)
    except DuplicateKeyError:
        return receipt(await deliveries.find_one({"_id": identity}))
    start = time.monotonic()
    try:
        state, detail = await asyncio.wait_for(post_comment(url, body, token), timeout=12)
    except (TimeoutError, httpx.HTTPError, ValueError, AttributeError):
        state, detail = "UNCERTAIN", "JIRA_DIRECT_DELIVERY_UNCERTAIN"
    fields = {"state": state, "duration_ms": round((time.monotonic() - start) * 1000), "completed_at": now(),
              ("comment_id" if state == "DELIVERED" else "error"): detail}
    updated = await deliveries.update_one({"_id": identity, "state": "DISPATCHING"}, {"$set": fields})
    if not updated.matched_count:
        return receipt(await deliveries.find_one({"_id": identity}))
    return receipt({**row, **fields})
