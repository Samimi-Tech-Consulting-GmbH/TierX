"""TENANT_VIEWER is read-only and limited to alerts and clusters.

The sweep below walks every route that authenticates a user and fails when a
route outside the viewer allowlist does not reject a viewer. A new route is
therefore closed to viewers unless it is added to VIEWER_READ_PATHS on purpose.
"""

import re
from datetime import datetime, timedelta, timezone

import mongoengine
import mongomock
import pytest
from fastapi.testclient import TestClient

from main import app
from app.api.dependencies.auth import VIEWER_READ_PATHS, viewer_may_request
from app.core.security import create_access_token
from app.services.cluster_service import ClusterService
from app.services.user_service import UserService
from app.schemas.user import UserCreate, UserRole

mongoengine.disconnect_all()
mongoengine.connect(
    "tierx_platform",
    host="mongodb://root:example@mongodb:27017/",
    mongo_client_class=mongomock.MongoClient,
    alias="default",
    uuidRepresentation="standard",
)

client = TestClient(app)
TENANT = "tenant-1"
VIEWER_DENIED = "TENANT_VIEWER can only read alerts and clusters."


def headers(role="TENANT_VIEWER", tenant_id=TENANT, user_id="viewer-1"):
    token = create_access_token(
        user_id=user_id,
        email=f"{user_id}@example.com",
        role=role,
        tenant_id=tenant_id,
    )
    return {"Authorization": f"Bearer {token}"}


def user_routes():
    """Every operation that authenticates a user with the bearer session token.

    get_current_user is the only dependency using the HTTPBearer scheme, so the
    OpenAPI security requirement identifies exactly the routes it protects.
    """
    for path, operations in app.openapi()["paths"].items():
        for method, operation in operations.items():
            if any("HTTPBearer" in item for item in operation.get("security", [])):
                yield method.upper(), path


PATH_VALUES = {"tenant_id": TENANT, "kind": "alerts"}


def concrete(path: str) -> str:
    return re.sub(
        r"\{([^}:]+)(?::[^}]+)?\}",
        lambda match: PATH_VALUES.get(match.group(1), "x"),
        path,
    )


def test_sweep_finds_the_protected_routes():
    routes = set(user_routes())
    assert len(routes) > 100
    assert ("PUT", "/api/v2/tenants/{tenant_id}/alerts/{alert_id}/decision") in routes
    assert ("POST", "/api/v1/auth/password") in routes


def test_every_allowlisted_path_is_a_real_get_route():
    templates = {concrete(path) for method, path in user_routes() if method == "GET"}
    unmatched = [
        pattern.pattern
        for pattern in VIEWER_READ_PATHS
        if not any(pattern.fullmatch(path) for path in templates)
    ]
    assert unmatched == []


def test_viewer_is_rejected_on_every_route_outside_the_allowlist():
    leaks = []
    checked = 0
    for method, path in user_routes():
        url = concrete(path)
        if viewer_may_request(method, url):
            continue
        checked += 1
        response = client.request(method, url, headers=headers())
        # Retired routes answer 410 for every caller before authentication.
        if response.status_code == 410:
            continue
        if response.status_code != 403 or response.json().get("detail") != VIEWER_DENIED:
            leaks.append((method, path, response.status_code))
    assert checked > 100
    assert leaks == []


@pytest.mark.parametrize(
    "method,path",
    [
        ("PUT", f"/api/v2/tenants/{TENANT}/alerts/a1/decision"),
        ("POST", f"/api/v2/tenants/{TENANT}/alerts/a1/feedback"),
        ("POST", f"/api/v2/workflows/demo/tenants/{TENANT}/manual"),
        ("GET", f"/api/v2/workflows/manual/tenants/{TENANT}/available"),
        ("POST", "/api/v1/auth/password"),
        ("POST", "/api/v1/auth/mfa/start"),
        ("POST", "/api/v1/auth/mfa/enable"),
        ("POST", "/api/v1/auth/mfa/disable"),
        ("PATCH", f"/api/v1/tenants/{TENANT}/clusters/c1/status"),
        ("POST", f"/api/v1/tenants/{TENANT}/clusters/c1/notes"),
        ("GET", f"/api/v1/tenants/{TENANT}/dashboard/summary"),
        ("GET", f"/api/v1/tenants/{TENANT}/dead-letters"),
        ("GET", f"/api/v1/tenants/{TENANT}/playbooks"),
        ("GET", f"/api/v1/tenants/{TENANT}/schema-registry"),
        ("GET", f"/api/v1/tenants/{TENANT}/knowledge-base/documents"),
        ("POST", f"/api/v1/tenants/{TENANT}/knowledge-base/search"),
        ("GET", f"/api/v1/tenants/{TENANT}/users"),
        ("GET", f"/api/v2/tenants/{TENANT}/runs"),
        ("GET", f"/api/v2/tenants/{TENANT}/runs/r1"),
        ("GET", f"/api/v2/tenants/{TENANT}/debug/executions"),
        ("GET", "/api/v1/releases/latest"),
        ("GET", "/api/v1/admin/tenants"),
    ],
)
def test_viewer_cannot_write_or_read_other_areas(method, path):
    response = client.request(method, path, headers=headers(), json={})
    assert response.status_code == 403
    assert response.json()["detail"] == VIEWER_DENIED


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/me",
        f"/api/v1/tenants/{TENANT}",
        f"/api/v1/tenants/{TENANT}/alerts",
        f"/api/v1/tenants/{TENANT}/alerts/stats",
        f"/api/v1/tenants/{TENANT}/alerts/a1",
        f"/api/v1/tenants/{TENANT}/alerts/a1/analysis/runs",
        f"/api/v1/tenants/{TENANT}/clusters",
        f"/api/v1/tenants/{TENANT}/clusters/c1",
        f"/api/v1/tenants/{TENANT}/clusters/c1/alerts",
        f"/api/v1/tenants/{TENANT}/clusters/c1/summary/history",
        f"/api/v1/tenants/{TENANT}/clusters/c1/analysis/runs",
        f"/api/v2/tenants/{TENANT}/alerts/a1/investigations",
        f"/api/v2/tenants/{TENANT}/clusters/c1/investigations",
        f"/api/v2/tenants/{TENANT}/alerts/a1/workflow-analyses",
        f"/api/v2/tenants/{TENANT}/alerts/a1/feedback",
        f"/api/v2/tenants/{TENANT}/clusters/c1",
    ],
)
def test_allowlist_covers_alert_and_cluster_reads_only(path):
    assert viewer_may_request("GET", path)
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        assert not viewer_may_request(method, path)
    assert not viewer_may_request("GET", path + "/")
    assert not viewer_may_request("GET", path + "/extra/unknown/segment")


@pytest.fixture
def cluster_db(monkeypatch):
    database = mongomock.MongoClient()["tenant"]
    monkeypatch.setattr(ClusterService, "_db", staticmethod(lambda tenant_id: database))
    now = datetime.now(timezone.utc)
    database.clusters.insert_one(
        {
            "cluster_id": "cluster-1",
            "tenant_id": TENANT,
            "lead_alert_id": "alert-1",
            "alert_ids": ["alert-1"],
            "alert_count": 1,
            "is_open_for_grouping": True,
            "debounce_expires_at": now,
            "grouping_window_expires_at": now + timedelta(hours=24),
            "correlation_basis": {
                "method": "ENTITY_OVERLAP",
                "shared_entities": [],
                "mitre_techniques": [],
            },
            "first_seen": now,
            "last_seen": now,
            "severity": {"max": 3, "avg": 3.0, "distribution": {"3": 1}},
            "analysis_type": "SINGLE_ALERT_ANALYSIS",
            "status": "OPEN",
            "created_at": now,
            "updated_at": now,
        }
    )
    return database


def test_viewer_reads_clusters_of_own_tenant_only(cluster_db):
    own = client.get(f"/api/v1/tenants/{TENANT}/clusters", headers=headers())
    assert own.status_code == 200
    assert own.json()["total"] == 1
    detail = client.get(f"/api/v1/tenants/{TENANT}/clusters/cluster-1", headers=headers())
    assert detail.status_code == 200

    other = client.get("/api/v1/tenants/tenant-2/clusters", headers=headers())
    assert other.status_code == 403
    assert other.json()["detail"] == "Access denied: tenant context mismatch."


def test_viewer_cannot_change_a_cluster(cluster_db):
    response = client.patch(
        f"/api/v1/tenants/{TENANT}/clusters/cluster-1/status",
        headers=headers(),
        json={"status": "CLOSED"},
    )
    assert response.status_code == 403
    assert cluster_db.clusters.find_one({"cluster_id": "cluster-1"})["status"] == "OPEN"


def test_operator_is_not_affected_by_the_viewer_allowlist(cluster_db):
    response = client.get(
        f"/api/v1/tenants/{TENANT}/clusters",
        headers=headers(role="TENANT_OPERATOR", user_id="operator-1"),
    )
    assert response.status_code == 200


@pytest.fixture
def tenant_record():
    from app.models.tenant import Tenant
    from app.models.user import User

    Tenant.drop_collection()
    User.drop_collection()
    Tenant(
        tenant_id=TENANT,
        name="viewer-test-tenant",
        display_name="Viewer test tenant",
        db_name="tenant_viewer_test",
        status="ACTIVE",
    ).save()
    yield
    Tenant.drop_collection()
    User.drop_collection()


def test_viewer_account_can_be_created_and_read_its_identity(tenant_record):
    viewer = UserService.create_user(
        UserCreate(
            email="guest-viewer@example.com",
            password="synthetic-viewer-password",
            role=UserRole.TENANT_VIEWER,
            tenant_id=TENANT,
        ),
        created_by="test",
    )
    me = client.get(
        "/api/v1/auth/me",
        headers=headers(user_id=viewer.user_id),
    )
    assert me.status_code == 200
    assert me.json()["role"] == "TENANT_VIEWER"
    assert me.json()["tenant_id"] == TENANT


def test_tenant_admin_can_create_viewer_but_not_admin(tenant_record):
    admin = headers(role="TENANT_ADMIN", user_id="tenant-admin-1")
    created = client.post(
        f"/api/v1/tenants/{TENANT}/users",
        headers=admin,
        json={
            "email": "second-viewer@example.com",
            "password": "synthetic-viewer-password",
            "role": "TENANT_VIEWER",
        },
    )
    assert created.status_code == 201
    assert created.json()["role"] == "TENANT_VIEWER"

    refused = client.post(
        f"/api/v1/tenants/{TENANT}/users",
        headers=admin,
        json={
            "email": "second-admin@example.com",
            "password": "synthetic-admin-password",
            "role": "TENANT_ADMIN",
        },
    )
    assert refused.status_code == 403

@pytest.mark.parametrize("suffix", ["", "/cluster-1/members"])
def test_viewer_cannot_group_alerts(suffix):
    response = client.post(f"/api/v2/tenants/{TENANT}/manual-clusters{suffix}",
                           headers=headers(), json={"name":"Test","alert_ids":["alert-1"]})
    assert response.status_code == 403
    assert response.json()["detail"] == VIEWER_DENIED
