# Starting workflows

Choose one Entry trigger per workflow. Existing entries retain their original
alert behavior. REST and Jira default to creating an alert, Manual and Schedule
to context only. Context-only JSON does not require alert fields or a timestamp.
A run always has a run ID. Its alert ID may be null. Debug lists both kinds.

## Test or launch

In Workflow Studio save the draft and its tenant grants first. **Test run**
compiles the current editor graph and published dependencies into a private
run snapshot, without activating a revision. Select a tenant, enter a JSON
object, and confirm. Use **Run again** to repeat the input. Tests are live:
they can incur costs and write alerts, call tools or post Jira comments.
Jira delivery requires a trusted existing submission ID for that workflow
and tenant. Manual selections are not inferred from JSON fields.

Users with write access can select up to 200 alerts from one tenant in Alerts
and choose **Create cluster** or **Add to cluster**. Named manual clusters
accept one to 1,000 members without displacing automatic correlations.
From Clusters choose **Send to workflow** for up to 200 clusters and 1,000
distinct alerts in a single run, or **Run workflow** without a selection.
The launch captures the selected clusters and their member IDs. Direct
alert selections are rejected, including in editor tests.
Only publish manual workflows whose actions are safe for tenant operators.
When Create alert is enabled supply the configured raw payload or an envelope
with source_system, alert_type, timestamp and raw_payload.

Authenticated API paths under /api/v2/workflows:

- GET /manual/tenants/{tenant}/available lists eligible workflows and revisions.
- POST /{code}/tenants/{tenant}/manual?revision=1 takes
  `{"request_id":"unique-id","confirmed":true,"payload":{"host":"demo"},"cluster_ids":[]}`.
- POST /{code}/tenants/{tenant}/test requires platform admin and additionally
  takes configuration, draft_version and optionally jira_submission_id.
- POST /schedule/preview takes cron and timezone, returning next in UTC.

Generate a fresh request_id per confirmed launch and reuse it for transport retries.
Launch responses contain run_id, optional alert_id and trace_url. Confirmation
does not bypass normal tenant, connector, model or Jira policies.

## Context and records

Use trigger.input, trigger.type, trigger.jira, trigger.scheduled_at, vars,
nodes, alerts and correlations. Example: alerts.0.status. Selected records
and results are projected from tenant storage by ID, deduplicated and bounded
to 1,000 references per collection and 1 MiB of materialized evidence. Search
returns count, record_refs and truncated. Each search defaults to 50 records,
maximum 200. Member expansion returns at most 200 matching alerts.
Use filters for literal criteria and filter_paths for dynamic criteria, e.g.
`{"status":"trigger.input.status"}`. Use since_hours or ISO timestamps in
created_after and created_before; q searches text and identifiers.

Select model evidence explicitly with context_paths, e.g. ["trigger.input",
"alerts","correlations"]. Without an alert Python receives a context adapter
with an empty alert ID and trigger, vars, alerts and correlations under
normalized_payload. Context-aware agents use context_paths; reusable playbooks
must declare raw input capability if they don't require normalization.
Webhooks receive a nullable alert_id; ensure their schema accepts null.

Create alert maps an object path to a new raw alert with a configured type
and permitted source. Use it once outside parallel branches. Normalize the
new alert before alert-specific processing. Save analysis preserves the first committed
original alert result. **Save cluster analysis** takes a result object path
(e.g. nodes.reason.output.result) and writes independently to each explicitly
selected cluster in a manual workflow. Provide a verdict field for the list.
Cluster history includes only runs targeting the cluster. Earlier alert appends
remain in Debug; republish retired Append analysis graphs with the new node
before launching them. Search never grants write
access. For explicit Jira notification without an alert map the result path.

## Schedule

Use five numeric cron fields (minute hour day-of-month month weekday), an
IANA timezone (UTC default), and optional input JSON. Enable and publish to
activate. Each granted active tenant gets its own occurrence. No catch-up:
a missed minute is skipped. Nonexistent local times are skipped, repeated
local times use the first occurrence. Disable the workflow to stop dispatch
immediately, or publish with scheduling off. Use Debug to inspect the trigger,
scheduled time and pinned version.
