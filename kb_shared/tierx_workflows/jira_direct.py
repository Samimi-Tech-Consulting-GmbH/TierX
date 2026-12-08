"""Fixed Atlassian gateway and domain-separated credential storage."""

import base64
import os
import re
from urllib.parse import quote

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


PROJECT = re.compile(r"[A-Z][A-Z0-9_]{0,63}")
ISSUE = re.compile(r"(?:[0-9]{1,32}|[A-Z][A-Z0-9_]{0,63}-[0-9]{1,32})")
ISSUE_ID = re.compile(r"[0-9]{1,32}")
CLOUD = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")


def gateway(cloud_id):
    if not CLOUD.fullmatch(cloud_id):
        raise ValueError("Invalid Jira Cloud ID")
    return f"https://api.atlassian.com/ex/jira/{cloud_id}/rest/api/3"


def aad(row):
    return f"tierx:jira-direct:v1:{row['code']}:{row['cloud_id']}".encode()


def cipher(encoded):
    key = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    if len(key) != 32:
        raise ValueError("Invalid credential encryption key")
    return AESGCM(key)


def encrypt(row, encoded, token):
    nonce = os.urandom(12)
    return {"nonce": nonce.hex(), "ciphertext": cipher(encoded).encrypt(nonce, token.encode(), aad(row)).hex()}


def decrypt(row, encoded):
    stored = row["credentials"]
    return cipher(encoded).decrypt(bytes.fromhex(stored["nonce"]),
                                   bytes.fromhex(stored["ciphertext"]), aad(row)).decode()


def comment_request(pinned, current, origin, tenant, issue, text):
    if not current or not current["enabled"] or tenant not in current["tenant_ids"] or pinned["cloud_id"] != current["cloud_id"]:
        raise ValueError("JIRA_DIRECT_CONNECTION_REVOKED")
    project = origin.get("project_key")
    if origin.get("type") != "JIRA" or not origin.get("submission_id") or origin.get("cloud_id") != pinned["cloud_id"] or (
        project not in pinned["project_keys"] or project not in current["project_keys"]
    ):
        raise ValueError("JIRA_DIRECT_ORIGIN_NOT_ALLOWED")
    issue_id = origin.get("issue_id")
    if not isinstance(issue_id, str) or not ISSUE_ID.fullmatch(issue_id) or not isinstance(issue, str) or (
        not ISSUE.fullmatch(issue) or issue not in (issue_id, origin.get("issue_key"))
    ):
        raise ValueError("JIRA_DIRECT_ISSUE_MISMATCH")
    if not isinstance(text, str) or not text.strip() or len(text.encode()) > 8192:
        raise ValueError("JIRA_DIRECT_INVALID_COMMENT")
    body = {"type": "doc", "version": 1, "content": [
        {"type": "paragraph", "content": [{"type": "text", "text": line}] if line else []}
        for line in text.split("\n")
    ]}
    # A configured key is only a way to verify the binding; dispatch always
    # uses the immutable ID so a renamed or historical key is not the target.
    return f"{gateway(pinned['cloud_id'])}/issue/{quote(issue_id, safe='')}/comment", {"body": body}
