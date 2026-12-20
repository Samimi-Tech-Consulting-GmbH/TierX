from test_workflows_v2 import setup, minimal
from app.api.v2 import entrypoints, definitions, workflows

BASE = "/api/v2/workflows"
ADMIN = "/api/v2/admin/workflow-definitions/workflow/demo"
URL = BASE + "/demo/tenants/one"


def prepare(setup, monkeypatch, **cfg):
    client, mongo, user = setup
    monkeypatch.setattr(entrypoints, "Tenant", workflows.Tenant)
    client.app.include_router(entrypoints.router, prefix="/api/v2")
    client.app.include_router(definitions.router, prefix="/api/v2")
    user.role = "PLATFORM_ADMIN"
    graph = minimal()
    graph["format_version"] = "2.0"
    graph["nodes"][0]["config"] = cfg
    assert (
        client.put(
            ADMIN, json={"name": "Demo", "tenant_ids": ["one"], "configuration": graph}
        ).status_code
        == 200
    )
    assert client.post(ADMIN + "/publish").status_code == 200
    return client, mongo, user, graph


def test_manual_selection_and_draft_permissions(setup, monkeypatch):
    client, mongo, user, graph = prepare(setup, monkeypatch, trigger="manual")
    user.role = "TENANT_OPERATOR"
    assert (
        client.get(BASE + "/manual/tenants/one/available").json()["items"][0]["code"]
        == "demo"
    )
    endpoint = URL + "/manual?revision=1"
    mongo.tenant_one.alerts.insert_many([{"alert_id": "a"}, {"alert_id": "b"}])
    mongo.tenant_two.alerts.insert_one({"alert_id": "foreign"})
    mongo.tenant_one.clusters.insert_many(
        [
            {"cluster_id": "c", "alert_ids": ["a", "b"]},
            {"cluster_id": "d", "alert_ids": ["b"]},
        ]
    )
    body = {
        "request_id": "example",
        "confirmed": True,
        "cluster_ids": ["c", "c", "d"],
        "payload": {"host": "one"},
    }
    assert client.post(endpoint, json={**body, "confirmed": False}).status_code == 422
    assert client.post(endpoint, json={**body, "alert_ids": ["a"]}).status_code == 422
    assert client.post(endpoint.replace("/one/", "/two/"), json=body).status_code == 403
    result = client.post(endpoint, json=body)
    assert result.status_code == 202 and result.json()["alert_id"] is None
    assert client.post(endpoint, json=body).json()["run_id"] == result.json()["run_id"]
    assert client.post(endpoint, json={**body, "cluster_ids": ["c"]}).status_code == 409
    assert (
        client.post(endpoint, json={**body, "cluster_ids": ["foreign"]}).status_code
        == 404
    )
    assert mongo.tenant_one.v2_runs.count_documents({}) == 1
    assert mongo.tenant_one.v2_runs.find_one()["selection"]["alerts"] == ["a", "b"]
    graph["nodes"][1]["label"] = "Unpublished"
    draft = {**body, "configuration": graph, "draft_version": 1}
    assert client.post(URL + "/test", json=draft).status_code == 403
    user.role = "PLATFORM_ADMIN"
    result = client.post(URL + "/test", json=draft)
    assert result.status_code == 202, result.text
    assert mongo.tenant_one.v2_runs.find_one({"test_run": True})["graph"] == graph
    assert "label" not in mongo.tenant_one.v2_revisions.find_one()["graph"]["nodes"][1]


def test_cron_activation_and_preview(setup, monkeypatch):
    client, mongo, _, graph = prepare(
        setup, monkeypatch, trigger="schedule", cron="0 9 * * *", schedule_enabled=True
    )
    assert mongo.tierx_platform.workflow_definitions.find_one()["schedule_enabled"]
    assert (
        client.post(BASE + "/schedule/preview", json={"cron": "0 9 * * *"}).status_code
        == 200
    )
    assert (
        client.post(
            BASE + "/schedule/preview",
            json={"cron": "0 9 * * *", "timezone": "Missing"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            URL + "/manual?revision=1",
            json={"request_id": "example", "confirmed": True},
        ).status_code
        == 409
    )
