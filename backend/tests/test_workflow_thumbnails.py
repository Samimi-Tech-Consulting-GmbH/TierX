import base64
import struct
import zlib

import pytest
from pydantic import ValidationError

from app.api.v2 import definitions
from test_workflow_jira_and_controls import prepare, setup  # noqa: F401


def png(width=640, height=360):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    data += chunk(b"IDAT", zlib.compress(bytes((width * 3 + 1) * height))) + chunk(b"IEND", b"")
    return "data:image/png;base64," + base64.b64encode(data).decode()


@pytest.mark.parametrize("value", ["https://example.com/image.png", "data:image/png;base64,invalid!", png(32, 32), "a" * 180_001])
def test_rejects_invalid_thumbnail(value):
    with pytest.raises(ValidationError):
        definitions.Definition(name="Test", tenant_ids=[], configuration={}, thumbnail=value)


def test_thumbnail_persists_with_draft_and_revision_not_runtime_bundle(setup, monkeypatch):
    client, mongo, _ = prepare(setup, monkeypatch)
    path = "/api/v2/admin/workflow-definitions"
    code = path + "/workflow/raw"
    draft = client.get(path).json()["items"][0]
    request = {key: draft[key] for key in ("name", "tenant_ids", "configuration")}
    image = png()
    result = client.put(code, json={**request, "expected_version": 1, "thumbnail": image})
    assert result.status_code == 200 and result.json()["thumbnail"] == image
    assert client.get(path).json()["items"][0]["thumbnail"] == image
    assert client.post(code + "/publish?expected_version=1").status_code == 409
    result = client.post(code + "/publish?expected_version=2")
    assert result.status_code == 200
    revision = result.json()["revision"]
    assert client.get(code + "/revisions").json()["items"][0]["thumbnail"] == image
    runtime = mongo.tenant_one.v2_revisions.find_one({"flow_id": "workflow:raw", "revision": revision})
    assert image not in str(runtime)
    assert client.put(code, json={**request, "expected_version": 1}).status_code == 409
    assert client.put(code, json={**request, "expected_version": 2}).json()["thumbnail"] is None
