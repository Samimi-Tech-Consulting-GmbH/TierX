import base64
import os
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import mongomock
import mongoengine
import pyotp
import pytest
from fastapi.testclient import TestClient
from mongoengine.connection import get_db
from main import app
from app.services import account_security as sec
from app.services.user_service import UserService
from app.models.user import User
from app.cli import manage_users

client = TestClient(app)
password = "synthetic test password"
new = "replacement synthetic password"


@pytest.fixture(autouse=True)
def database(monkeypatch):
    mongoengine.disconnect_all()
    mongoengine.connect("tierx_platform", mongo_client_class=mongomock.MongoClient)
    monkeypatch.setenv(
        "WEBHOOK_SECRET_ENCRYPTION_KEY",
        base64.urlsafe_b64encode(os.urandom(32)).decode(),
    )
    sec.ensure_indexes()
    hashed = UserService.hash_password(password)
    for name, role in [
        ("root", "PLATFORM_ADMIN"),
        ("other", "PLATFORM_ADMIN"),
        ("ta", "TENANT_ADMIN"),
        ("op", "TENANT_OPERATOR"),
    ]:
        User(
            user_id=name,
            email=name + "@example.com",
            hashed_password=hashed,
            role=role,
            tenant_id=None if role == "PLATFORM_ADMIN" else "tenant",
        ).save()
    yield
    for collection in get_db().list_collection_names():
        get_db().drop_collection(collection)


def post(path, headers=None, **data):
    return client.post("/api/v1/auth/" + path, json=data, headers=headers or {})


def login(name="root", pw=password):
    return post("login", email=name + "@example.com", password=pw)


def bearer(response):
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def me(headers):
    return client.get("/api/v1/auth/me", headers=headers).status_code


def enroll(name):
    headers = bearer(login(name))
    setup = post("mfa/start", headers, password=password)
    assert setup.headers["cache-control"] == "no-store"
    doc = setup.json()
    assert doc["qr"].startswith("data:image/svg+xml;base64,")
    secret = doc["manual_key"]
    code = pyotp.TOTP(secret).now()
    assert (
        post("mfa/enable", headers, challenge=doc["challenge"], code=code).status_code
        == 200
    )
    assert me(headers) == 401
    assert secret not in str(get_db().users.find_one({"user_id": name}))
    return secret


def test_enroll_replay_disable_and_revoke():
    other = bearer(login("other"))
    secret = enroll("root")
    pending = login().json()
    assert "access_token" not in pending and pending["step"] == "mfa"
    args = {"challenge": pending["challenge"], "code": pyotp.TOTP(secret).now()}
    assert post("verify", **args).status_code == 401
    # Simulate the following time step.
    get_db().users.update_one({"user_id": "root"}, {"$inc": {"mfa_step": -1}})
    headers = bearer(post("verify", **args))
    assert post("verify", **args).status_code == 401
    assert me(headers) == 200
    assert post("mfa/disable", headers, password=password).status_code == 401
    assert (
        post(
            "mfa/disable",
            headers,
            password=password,
            code=pyotp.TOTP(secret).at(sec.time.time() + 30),
        ).status_code
        == 200
    )
    assert me(headers) == 401 and me(other) == 200
    assert "access_token" in login().json()
    assert secret not in str(list(get_db().security_audit.find()))


def test_password_and_redaction(monkeypatch):
    headers = bearer(login())
    alternate = bearer(login())
    other = bearer(login("other"))
    monkeypatch.delenv("WEBHOOK_SECRET_ENCRYPTION_KEY")
    assert post("mfa/start", headers, password=password).status_code == 503
    for bad in ["too short", "é" * 37, password]:
        result = post("password", headers, password=password, new_password=bad)
        assert result.status_code == 422 and bad not in result.text
    assert (
        post("password", headers, password=password, new_password=new).status_code
        == 200
    )
    assert me(headers) == me(alternate) == 401 and me(other) == 200
    assert login().status_code == 401 and login(pw=new).status_code == 200


def test_admin_recovery():
    admin = bearer(login())
    tenant = bearer(login("ta"))
    enroll("op")
    enroll("other")
    body = {"password": password, "reason": "Verified in person"}
    assert post("mfa/recover/op", tenant, **body).status_code == 403
    assert post("mfa/recover/other", admin, **body).status_code == 403
    assert post("mfa/recover/op", admin, password=password).status_code == 422
    assert post("mfa/recover/op", admin, **body).status_code == 200
    assert "access_token" in login("op").json()
    assert get_db().security_audit.find_one({"action": "clear-mfa"})["actor"] == "root"


def cli(action):
    with (
        patch.object(
            manage_users.sys, "argv", ["manage_users", action, "--user-id", "root"]
        ),
        patch.object(manage_users.sys.stdin, "isatty", return_value=True),
        patch.object(manage_users.sys.stdout, "isatty", return_value=True),
        patch("builtins.input", side_effect=["operator", "verified", action]),
        patch("app.db.mongodb.DatabaseManager.initialize"),
    ):
        manage_users.main()


def test_cli_reset_preserves_factor_and_requires_replacement(capsys):
    secret = enroll("root")
    old = login().json()
    cli("reset-password")
    temporary = capsys.readouterr().out.strip().split()[-1]
    assert post("verify", challenge=old["challenge"], code="000000").status_code == 401
    assert login().status_code == 401
    pending = login(pw=temporary).json()
    assert pending["step"] == "mfa"
    proof = post(
        "verify",
        challenge=pending["challenge"],
        code=pyotp.TOTP(secret).at(sec.time.time() + 30),
    ).json()
    assert proof["step"] == "replace" and "access_token" not in proof
    assert me({"Authorization": "Bearer " + proof["challenge"]}) == 401
    assert (
        post("replace", challenge=proof["challenge"], new_password=new).status_code
        == 200
    )
    assert (
        post("replace", challenge=proof["challenge"], new_password=new).status_code
        == 401
    )
    assert login(pw=temporary).status_code == 401
    cli("clear-mfa")
    assert "access_token" in login(pw=new).json()
    assert temporary not in str(list(get_db().security_audit.find()))


def test_rolling_limit(monkeypatch):
    clock = [sec.time.time()]
    monkeypatch.setattr(sec, "time", type("Clock", (), {"time": lambda: clock[0]}))
    for name in ("root", "missing"):
        for _ in range(5):
            assert login(name, "bad").status_code == 401
        result = login(name)
        assert result.status_code == 429 and result.headers["retry-after"] == "300"
    clock[0] += 300
    assert login().status_code == 200


def test_concurrent_reservations():
    def attempt(_):
        try:
            sec.reserve("concurrent", 5, 300)
            return True
        except sec.HTTPException as exc:
            assert exc.status_code == 429
            return False

    with ThreadPoolExecutor(max_workers=10) as pool:
        assert sum(pool.map(attempt, range(25))) == 5


def test_mfa_budget_shared():
    enroll("root")
    for n in range(6):
        challenge = login().json()["challenge"]
        assert post("verify", challenge=challenge, code="invalid").status_code == (
            429 if n == 5 else 401
        )
