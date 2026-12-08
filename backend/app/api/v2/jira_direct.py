"""Admin-only credentials for direct Jira Cloud comment delivery."""

import re

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError
from pymongo.errors import DuplicateKeyError
from tierx_runtime import env_value
from tierx_workflows.jira_direct import CLOUD, PROJECT, decrypt, encrypt, gateway

from app.api.dependencies.auth import require_platform_admin
from app.db.mongodb import DatabaseManager

router = APIRouter(prefix="/admin/jira-direct-connections", tags=["Jira direct connections"],
                   dependencies=[Depends(require_platform_admin)])


class Connection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=128)
    cloud_id: str = Field(max_length=36)
    project_keys: list[str] = Field(min_length=1, max_length=100)
    tenant_ids: list[str] = Field(max_length=1000)
    enabled: bool = True
    token: SecretStr | None = Field(default=None, min_length=1, max_length=4096)
    expected_revision: int = Field(default=0, ge=0)


def collection():
    return DatabaseManager.get_tenant_database("tierx_platform").workflow_jira_direct_connections


def public(row):
    return {key: row[key] for key in ("code", "name", "cloud_id", "project_keys", "tenant_ids", "enabled", "revision")}


@router.get("")
def listing():
    return {"items": [public(row) for row in collection().find().sort("_id", 1)]}


@router.put("/{code}", openapi_extra={"requestBody": {"required": True, "content": {
    "application/json": {"schema": Connection.model_json_schema()}}}})
async def save(code: str, request: Request):
    # Never echo validation input: it can contain a write-only token.
    try:
        body = Connection.model_validate(await request.json())
    except (ValueError, ValidationError):
        raise HTTPException(422, "Invalid Jira direct connection") from None
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", code) or not CLOUD.fullmatch(body.cloud_id) or not all(
        PROJECT.fullmatch(project) for project in body.project_keys
    ):
        raise HTTPException(422, "Invalid connection code, Cloud ID or project key")
    db = collection()
    old = db.find_one({"_id": code})
    if (old or {}).get("revision", 0) != body.expected_revision:
        raise HTTPException(409, "Connection changed")
    if old and old["cloud_id"] != body.cloud_id:
        raise HTTPException(422, "Cloud ID is fixed; create a new connection")
    if not old and not body.token:
        raise HTTPException(422, "Scoped Jira token required")
    row = body.model_dump(exclude={"token", "expected_revision"})
    row.update(_id=code, code=code, revision=body.expected_revision + 1)
    try:
        row["credentials"] = (encrypt(row, env_value("webhook_secret_encryption_key") or "", body.token.get_secret_value())
                              if body.token else old["credentials"])
    except Exception:
        raise HTTPException(503, "Credential encryption unavailable") from None
    try:
        if old:
            if not db.replace_one({"_id": code, "revision": body.expected_revision}, row).matched_count:
                raise HTTPException(409, "Connection changed")
        else:
            db.insert_one(row)
    except DuplicateKeyError:
        raise HTTPException(409, "Connection changed") from None
    return public(row)


@router.post("/{code}/test")
async def test_connection(code: str):
    row = collection().find_one({"_id": code, "enabled": True})
    if not row:
        raise HTTPException(404, "Connection unavailable")
    try:
        token = decrypt(row, env_value("webhook_secret_encryption_key") or "")
        async with httpx.AsyncClient(timeout=10, trust_env=False, follow_redirects=False) as client:
            response = await client.get(f"{gateway(row['cloud_id'])}/mypermissions",
                                        params={"projectKey": row["project_keys"][0],
                                                "permissions": "BROWSE_PROJECTS,ADD_COMMENTS"},
                                        headers={"Authorization": f"Bearer {token}"})
            response.raise_for_status()
            permissions = response.json()["permissions"]
            if not all(permissions[key]["havePermission"] is True for key in ("BROWSE_PROJECTS", "ADD_COMMENTS")):
                raise ValueError("Insufficient Jira permissions")
    except Exception:
        raise HTTPException(422, "Jira permission check failed") from None
    return {"ok": True, "project_key": row["project_keys"][0]}
