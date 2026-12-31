import os
from datetime import datetime, timezone, timedelta
from typing import Optional

import jwt

JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
if not JWT_SECRET_KEY:
    raise RuntimeError("JWT_SECRET_KEY is required")

# The values in .env.example are public. They are acceptable for a local
# stack only, so every other environment refuses to start with them.
LOCAL_ENVIRONMENTS = {"development", "test"}
SAMPLE_SECRET_MARKER = "change-me"
MINIMUM_JWT_SECRET_BYTES = 32
GUARDED_SECRETS = (
    "JWT_SECRET_KEY",
    "PLATFORM_ADMIN_PASSWORD",
    "MONGO_URL",
    "MONGO_ROOT_PASSWORD",
    "WEBHOOK_SECRET_ENCRYPTION_KEY",
)


def validate_deployment_secrets(environ=None) -> None:
    """Refuse published sample secrets and short signing keys outside local use.

    An unset PYTHON_ENV is treated as a deployment, so the check fails closed.
    Error messages name the variable and never include its value.
    """
    env = os.environ if environ is None else environ
    if (env.get("PYTHON_ENV") or "").strip().lower() in LOCAL_ENVIRONMENTS:
        return
    problems = [
        f"{name} still contains a sample value from .env.example"
        for name in GUARDED_SECRETS
        if SAMPLE_SECRET_MARKER in (env.get(name) or "").lower()
    ]
    if len((env.get("JWT_SECRET_KEY") or "").encode()) < MINIMUM_JWT_SECRET_BYTES:
        problems.append(
            f"JWT_SECRET_KEY must be at least {MINIMUM_JWT_SECRET_BYTES} bytes"
        )
    if problems:
        raise RuntimeError(
            "Refusing to start outside PYTHON_ENV=development: "
            + "; ".join(problems)
        )


validate_deployment_secrets()
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_HOURS = int(os.getenv("JWT_EXPIRATION_HOURS", "24"))


def create_access_token(
    user_id: str,
    email: str,
    role: str,
    tenant_id: Optional[str] = None,
    session_version: int = 0,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "sv": session_version,
        "email": email,
        "role": role,
        "tenant_id": tenant_id,
        "iat": now,
        "exp": now + timedelta(hours=JWT_EXPIRATION_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
