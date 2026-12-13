import os


# Unit tests do not read the repository's local .env file. Supply explicit,
# non-production values before test modules import the application.
os.environ.setdefault("PYTHON_ENV", "test")
os.environ.setdefault("MONGO_URL", "mongodb://unit-test.invalid/")
os.environ.setdefault("JWT_SECRET_KEY", "unit-test-jwt-key-not-for-deployment")
os.environ.setdefault("PLATFORM_ADMIN_EMAIL", "test-admin@example.com")
os.environ.setdefault("PLATFORM_ADMIN_PASSWORD", "unit-test-admin-password")


import pytest


@pytest.fixture(autouse=True)
def synthetic_authorization_principals(request, monkeypatch):
    """Route tests construct principals outside the users collection.
    Never substitute users for tokens issued by login or tested in security tests.
    """
    from types import SimpleNamespace
    from app.core.security import create_access_token, decode_access_token
    if getattr(request.module, "create_access_token", None) is not create_access_token:
        return
    from app.api.dependencies import auth
    real_lookup = auth.session_user
    principals = {}

    def issue(*args, **kwargs):
        token = create_access_token(*args, **kwargs)
        p = decode_access_token(token)
        principals[tuple(sorted(p.items()))] = SimpleNamespace(
            user_id=p["sub"], email=p["email"], role=p["role"],
            tenant_id=p["tenant_id"], session_version=p["sv"])
        return token

    def lookup(payload):
        return principals.get(tuple(sorted(payload.items()))) or real_lookup(payload)

    monkeypatch.setattr(request.module, "create_access_token", issue)
    monkeypatch.setattr(auth, "session_user", lookup)
