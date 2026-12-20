"""Run one synthetic publication in an isolated worker process for transfer acceptance."""

import asyncio
import sys
from unittest.mock import AsyncMock

from app.workflows import runtime
from bson import json_util
from test_workflow_runtime import Database, WorkflowDatabase, drive, mongomock, run


async def main():
    data = json_util.loads(sys.stdin.read())
    mongo = mongomock.MongoClient(tz_aware=True)
    for name in ("workflow_definitions", "v2_llm_profiles", "v2_llm_profile_revisions"):
        mongo.platform[name].insert_many(data[name])
    runtime.get_database = lambda: Database(mongo.platform)
    runtime.infer = AsyncMock(return_value={"kind": "final", "result": {"host": "synthetic"}})
    bundle = data["bundle"]
    root = bundle["definitions"][bundle["root"]]
    parent = run(root["graph"])
    parent.update(bundle=bundle, definition_ref=bundle["root"], resources=root["resources"])
    result = await drive(mongo, WorkflowDatabase(Database(mongo.tenant)), parent)
    assert result["state"] == "SUCCEEDED", list(mongo.tenant.v2_jobs.find({}, {"error": 1}))
    assert runtime.infer.await_count == 1
    print(json_util.dumps({k: list(mongo.tenant[k].find({})) for k in ("v2_jobs", "v2_runs")}))


if __name__ == "__main__":
    asyncio.run(main())
