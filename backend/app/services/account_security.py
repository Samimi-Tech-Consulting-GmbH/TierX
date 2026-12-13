"""Shared account controls. Persist only digests of bearer challenges."""

import base64
import hashlib
import hmac
import math
import os
import socket
import secrets
import time
from datetime import datetime, timezone, timedelta
from ipaddress import ip_address

import pyotp
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from mongoengine.connection import get_db
from pymongo.errors import DuplicateKeyError

from app.models.user import User
from app.services.user_service import UserService
from app.services.webhook_signing_service import WebhookSigningService

DUMMY = UserService.hash_password(secrets.token_urlsafe(24))


def ensure_indexes():
    for name in ("auth_limits", "auth_challenges"):
        get_db()[name].create_index("expires", expireAfterSeconds=0)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def reserve(key, limit, window):
    """CAS a bounded rolling window; in-flight checks count until success."""
    collection = get_db().auth_limits
    key = digest(key)
    ticket = secrets.token_hex(16)
    for _ in range(64):
        doc = collection.find_one({"_id": key})
        now = time.time()
        entries = [e for e in doc["entries"] if e["at"] > now - window] if doc else []
        if len(entries) >= limit:
            retry = max(1, math.ceil(entries[0]["at"] + window - now))
            raise HTTPException(
                429, "Too many attempts", headers={"Retry-After": str(retry)}
            )
        entries.append({"at": now, "id": ticket})
        replacement = {
            "_id": key,
            "entries": entries,
            "version": ticket,
            "expires": datetime.fromtimestamp(now + window, timezone.utc),
        }
        if not doc:
            try:
                collection.insert_one(replacement)
            except DuplicateKeyError:
                continue
        elif not collection.replace_one(
            {"_id": key, "version": doc["version"]}, replacement
        ).matched_count:
            continue
        return key, ticket
    raise HTTPException(429, "Too many attempts", headers={"Retry-After": "1"})


def release(reservation):
    key, ticket = reservation
    get_db().auth_limits.update_one(
        {"_id": key},
        {
            "$pull": {"entries": {"id": ticket}},
            "$set": {"version": secrets.token_hex(16)},
        },
    )


def client_address(request):
    """Named Docker edge mode requires Uvicorn forwarding disabled.
    Resolve on each login so recycled container IPs never retain trust.
    """
    host = request.client.host if request.client else "unknown"
    proxy = os.getenv("AUTH_EDGE_SERVICE")
    if proxy and request.headers.get("x-forwarded-for"):
        try:
            peers = socket.getaddrinfo(proxy, None, type=socket.SOCK_STREAM)
            if any(peer[4][0] == host for peer in peers):
                return str(
                    ip_address(
                        request.headers["x-forwarded-for"].split(",")[-1].strip()
                    )
                )
        except (OSError, ValueError):
            pass
    try:
        addr = ip_address(host)
        host = str(getattr(addr, "ipv4_mapped", None) or addr)
    except ValueError:
        pass
    return host


def check_password(request, email, password, user=None):
    host = client_address(request)
    ip = reserve("ip:" + host, 50, 900)
    try:
        account = reserve("password:" + email.casefold(), 5, 300)
    except HTTPException:
        release(ip)
        raise
    if user is None:
        user = User.objects(email=email, is_active=True).first()
    valid = UserService.verify_password(
        password, user.hashed_password if user else DUMMY
    )
    if not valid or not user:
        raise HTTPException(401, "Invalid email or password")
    release(account)
    release(ip)
    return user


def now():
    return datetime.now(timezone.utc)


def bound(user):
    query = {"user_id": user.user_id, "session_version": user.session_version}
    if user.session_version == 0:
        query["session_version"] = {"$in": [None, 0]}
    return query


def change(user, action, actor, fields, reason=""):
    db = get_db()
    audit = {
        "action": action,
        "actor": actor,
        "target": user.user_id,
        "tenant": user.tenant_id,
        "at": now(),
        "reason": reason,
        "outcome": "pending",
    }
    event = db.security_audit.insert_one(audit).inserted_id
    result = User._get_collection().update_one(
        {**bound(user), "role": user.role, "is_active": user.is_active},
        {
            "$set": {**fields, "updated_at": now(), "updated_by": actor},
            "$inc": {"session_version": 1},
        },
    )
    db.security_audit.update_one(
        {"_id": event},
        {"$set": {"outcome": "success" if result.matched_count else "conflict"}},
    )
    if not result.matched_count:
        raise HTTPException(409, "Account changed; sign in again")


def clear_mfa(user, actor, reason):
    change(user, "clear-mfa", actor, {"mfa_secret": None, "mfa_step": None}, reason)


def challenge(user, purpose, **extra):
    token = secrets.token_urlsafe(32)
    get_db().auth_challenges.insert_one(
        {
            "_id": digest(token),
            "purpose": purpose,
            "user_id": user.user_id,
            "version": user.session_version,
            "expires": now() + timedelta(minutes=5),
            **extra,
        }
    )
    return {"challenge": token, "step": purpose}


def load(token, purpose):
    doc = get_db().auth_challenges.find_one(
        {"_id": digest(token), "purpose": purpose, "expires": {"$gt": now()}}
    )
    if doc:
        user = User.objects(user_id=doc["user_id"], is_active=True).first()
        if user and user.session_version == doc["version"]:
            return user, doc
    raise HTTPException(401, "Challenge expired")


def consume(doc):
    if (
        not get_db()
        .auth_challenges.delete_one({"_id": doc["_id"], "expires": {"$gt": now()}})
        .deleted_count
    ):
        raise HTTPException(401, "Challenge expired")


def cipher():
    try:
        key = WebhookSigningService.encryption_key()
    except RuntimeError:
        raise HTTPException(503, "MFA encryption unavailable") from None
    return AESGCM(hmac.digest(key, b"tierx:mfa:v1", "sha256"))


def encrypt(user, secret):
    nonce = secrets.token_bytes(12)
    return base64.urlsafe_b64encode(
        nonce + cipher().encrypt(nonce, secret.encode(), user.user_id.encode())
    ).decode()


def verify_code(user, code, enrollment=None):
    try:
        raw = base64.urlsafe_b64decode(enrollment or user.mfa_secret)
        secret = cipher().decrypt(raw[:12], raw[12:], user.user_id.encode()).decode()
    except (InvalidTag, ValueError, TypeError):
        raise HTTPException(503, "MFA encryption unavailable") from None
    ticket = reserve("mfa:" + user.user_id, 5, 900)
    totp = pyotp.TOTP(secret)
    current = int(time.time()) // 30
    for step in (current, current - 1, current + 1):
        if not code.isascii() or not hmac.compare_digest(totp.at(step * 30), code):
            continue
        if (
            not enrollment
            and not User._get_collection()
            .update_one(
                {
                    **bound(user),
                    "$or": [{"mfa_step": None}, {"mfa_step": {"$lt": step}}],
                },
                {"$set": {"mfa_step": step}},
            )
            .matched_count
        ):
            break
        release(ticket)
        return step
    raise HTTPException(401, "Invalid or already used code")
