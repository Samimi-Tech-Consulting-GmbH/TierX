# Synthetic schema and alert reference fixtures

These files are synthetic examples, not tenant exports or an automatic test
installation. See [provenance](PROVENANCE.md). Do not replace them with customer
alerts or credentials.

| File | Purpose |
| --- | --- |
| `base_schema.yml` | Historical base-envelope validation reference |
| `alert_type_schema_splunk_malware.yml` | Splunk-to-normalized-field mapping reference |
| `valid_alert.json` | Historical synthetic Splunk alert envelope and raw payload |
| `pipeline-scenarios/` | Stage-specific historical/regression fixtures, not all ingestion payloads |

The `tenant_id: test-tenant` in older fixtures is a logical demonstration name,
not an installed tenant UUID. Some schema fields describe the retired pipeline;
do not assume these files create a tenant, workflow or active schema on upload.
Use the current [workflow contract](../docs/workflows.md) and
[released-image installation](../examples/usage/README.md).

## Send a sample through a current workflow

Legacy `/api/v1/alerts/ingest` and debug-ingestion mutations return `410 Gone`.
Do not post directly to the ingestion-proxy port or use unauthenticated tenant
management commands from older instructions.

1. As platform administrator, create/activate a **synthetic** tenant with `SPLUNK`
   in its allowed sources. Record its actual tenant UUID.
2. Configure the alert-type schema in Schema Registry using the current editor
   and activate the intended version. The mapping fixture is reference data.
3. Create a workflow with an entry matching this sample, explicit validation and
   mapping nodes, and any desired published playbook/agent. Grant that tenant,
   save and publish. No tenant-default workflow is created automatically.
4. Generate that workflow/tenant's fixed ingestion URL and copy-once credential.
   Keep it private. Management login credentials and ingestion credentials are
   different; never embed either in a sample file or URL.
5. Use the [local Alert Simulator](../examples/workflow-sandbox/README.md) to send
   and observe the sample, or your authenticated integration.

For a **raw** workflow entry, set source `SPLUNK`, type
`splunk.notable.endpoint_malware` and timestamp path `result._time`, then use only
the raw payload:

```sh
python3 -c 'import json; print(json.dumps(json.load(open("test-samples/valid_alert.json"))["raw_payload"], indent=2))'
```

Run that command from the repository root and paste its output into the simulator.
For an **envelope** entry instead, use `source_system`, `alert_type`, `timestamp`
and `raw_payload`, omitting the fixture's legacy `tenant_id`. The authenticated
workflow URL determines tenant and revision; payloads cannot choose them.

Keep original timestamps for a historical replay. For fresh synthetic events,
explicitly refresh the timestamp/uniqueness fields in memory and preserve the
committed fixture. Whether identical submissions deduplicate depends on the
workflow's explicit fingerprint/deduplication nodes and idempotency contract.

Acceptance returns a run/alert identity before processing completes. Open **Debug**
to inspect the pinned workflow, every executed node and nested call, and inspect
the initiating alert's saved result. A `202` alone is not a successful analysis.

For a self-contained dedicated Python runner smoke workflow, use the separate
[Linux runner example](../examples/usage/python-runner/README.md).
