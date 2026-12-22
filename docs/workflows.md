# Workflows, playbooks, agents and tools

## Definitions and ownership

Platform administrators manage shared definitions and tenant grants in the
Workflows, Playbooks, and Agents libraries. A workflow is the outer graph; a
playbook is an executable nested graph; an agent is a reusable prompt, tested
model profile, output schema and bounded tool allowlist.

## Editor experience

Each library opens with search, status cards and one create action. Select an
item to edit it; templates create an unpublished copy. For a new workflow or
playbook, confirm the name, code and tenant access in the creation dialog.
Create and open editor saves the draft and opens Flow Editor. The editor separates
the canvas/agent setup from Settings, Ingestion (workflows only), Executions and
Versions. Save draft stores edits; Publish activates an immutable revision for
new runs. Publication and credential rotation require explicit confirmation.

Save draft also stores unfinished workflows and playbooks, including disconnected
steps and missing settings. The editor shows what needs fixing before Test run
or Publish. Saving does not activate the graph, but tenant access and enabled
settings take effect on save. If a save fails, keep the editor open and retry
or download the graph JSON before leaving. Restore that graph by pasting it
into Code Editor and saving the draft. The download excludes library settings and
may contain sensitive values from the canvas.

Back, title, draft status, Save and Publish occupy the dashboard top bar while
editing. Descriptions live in Settings. The platform health badge remains on
ordinary dashboard pages, not in the editor toolbar.

Add step opens an overlay palette on demand. Selecting a node overlays its inspector
without shrinking the canvas. Expand canvas uses the full viewport and retains
the editor actions; Escape dismisses the inspector/palette before leaving expanded
mode. Each node has a keyboard-focusable Inspect control. Code Editor shows
the full graph JSON. Edit connections directly in the `edges` array. Save draft
before switching between Flow Editor and Code Editor. Both use the graph
returned by the last confirmed save. Invalid JSON, duplicate IDs and references
to nonexistent steps block code saves; Reset to saved discards code edits
after confirmation. Disconnected steps can still be saved. Unsaved changes are guarded
when returning to the library or leaving the page. Tenant grants use a searched,
paged name selector rather than a comma-separated UUID field.

Tools & integrations and Model profiles are under Settings and have separate
searchable libraries and editors. Credentials remain write-only. Test saved
profiles and discover saved MCP tools only after saving changes. Execution
inspection keeps the pinned flow version prominent and technical identifiers
under an expandable section. The execution tab shows matching runs from the
recent tenant run page, not an unbounded historical search.

## Choose models per step

Platform admins register a profile in **Settings → Model profiles**, enter
the provider's exact model ID, grant it to the intended tenants, then **Save**
and **Test saved profile**. The test uses synthetic content; it never
executes an external tool. The catalog does not download or discover models.

| Provider | Endpoint and credentials |
| --- | --- |
| Ollama | Ollama origin, such as `http://ollama:11434`; no `/v1` |
| vLLM | Serving URL ending in `/v1`; use the server's advertised model ID and its key if required |
| OpenAI | Fixed OpenAI endpoint; API key required |
| Anthropic | Fixed Anthropic endpoint; API key required |
| OpenAI-compatible | Existing custom servers; use their API base path, commonly `/v1` |

HTTPS inference requires explicit external-data approval. Only enable a profile
if its assigned tenants allow normalized alert fields, upstream findings, and
tool evidence to reach that endpoint. Private vLLM HTTP endpoints must resolve
only to private or loopback addresses. Use TLS on a trusted network boundary;
HTTP does not protect API keys or evidence in transit. To stop external use,
disable the profile or remove the tenant grant. A key is never carried over to a
different provider or endpoint.

Choose a tested profile independently in **Routing model profile**, **LLM
profile** on analysis/report nodes, or the agent's model settings. An agent
requires native or JSON-emulated tools; analysis-only profiles are not eligible.
Native tool support depends on the selected model and the server's tool parser.
TierX validates outputs against the original node schema, controls tool execution,
and does not automatically retry with a different provider. Model call records
in Debug show provider, model ID, and pinned profile revision. Republish to adopt
a new tested profile revision. Embedding and knowledge-base model selection are
unchanged.

## Definitions and runtime

Workflows, Playbooks and Agents use the same icon-based node kit, categorized
searchable palette, typed settings and advanced JSON escape hatch. The separate
Ingestion V2 editor is retired; its entry URLs redirect to the Studio. Selecting
a direct call or selector reveals all referenced subflows, including static
mappings, model candidates and fallback roles. Expand a bordered preview or open
the nested definition, then return using breadcrumbs. These are current editable
definition previews; Debug displays the immutable revisions actually executed.

Publication activates a revision for new ingestion. Existing runs pin the entire dependency bundle: workflow, playbooks, agents, schemas, connectors and profiles. Republish a workflow to adopt updated children. Immediate enable/grant revocation prevents further calls even from pinned revisions.

Graphs are acyclic, with explicit conditions, paired parallel fork/join nodes and error routes. Agent reasoning is a bounded internal loop. No business stage is permanently locked at the front. Typed prerequisites still require normalized evidence before correlation, retrieval or reasoning. Tenant, authentication and safety invariants cannot be disabled in a graph.

Maximum nested call depth is three. Agent defaults: five rounds, ten tool calls. Root aggregate call budget: 100, durable and replay-idempotent. Parents release their worker slot while awaiting children. Leases heartbeat every 30 seconds.

## Nodes

| Node | Responsibility |
| --- | --- |
| Entry | Fixed raw-source or envelope contract |
| Validation / mapping | Schema checks and deterministic ECS mapping |
| Fingerprint | Exact duplicate suppression |
| Correlation | Exact entity/MITRE overlap and grouping |
| Deterministic / semantic KB | Existing tenant retrieval channels |
| LLM call | One structured inference |
| Agent | Bounded model, tools or subagents |
| Playbook call / selector | Explicit subflow or trusted selection plus fallback |
| Tool call | Approved external REST/MCP tool |
| Python tool | Published platform-admin code in the separately provisioned isolated runner |
| Persist analysis | Alert-owned immutable analysis record |
| Notify Jira | Explicit delivery to initiating issue |
| Webhook | Approved connector delivery of chosen output |
| Condition / fork / join / catch | Routing, parallelism and recovery |
| Complete / dead letter | Terminal outcome |

REST/MCP tools have approved JSON schemas, explicit tenant grants and encrypted
write-only credentials. These nodes do not provide a shell, inline script,
subprocess or model-generated database-query interface. See the
[example provider and node definition](../examples/workflow-providers/README.md).
Platform-authored Python tools are a separate explicit capability executed by the
[isolated runner](python-tools.md), never inline in the API or pipeline process.

The **Playbook router** has three modes:

- **Static only** (`static`): use the exact alert-type mapping, otherwise the fallback.
- **Static then LLM selector** (`model`): a static match wins; otherwise ask the configured model.
- **LLM selector only** (`model_only`): ignore static mappings and ask the model directly.

Choose LLM candidates by name using the searchable multi-select in the router's
settings. No individual playbook nodes or canvas connections are needed. The
library can contain hundreds of playbooks; each routing model call is bounded to
20 selected candidates. Only enabled, published playbooks are offered as new LLM
candidates. Existing unavailable selections remain visible and removable.

The candidate multi-select configures the **pool**, not a list of subflows to
execute. The default **Maximum selected playbooks** (`max_selected`) is one.
For model selection, increase it to allow multiple distinct playbooks in one
invocation. Multi-selection uses evidence-only playbooks and waits for their
results before the parent continues. A static match or fallback still invokes
one playbook. For an explicit parallel layout, use playbook-call nodes on paired
fork/join branches. See the [Jira multi-playbook example](../examples/jira-workflow/README.md).

TierX validates the model's candidate codes and confidence against the configured
threshold (default 0.70). Low-confidence, failed or invalid model selection invokes
the required fallback **playbook**, not the outer workflow. This is selection
fallback, not recovery from errors inside a selected playbook. Inactive mappings,
candidates and model profiles are not compiled as dependencies for modes that do
not use them. Existing `static` and `model` configurations retain their behavior.
Saving drops inactive settings; switching modes later requires configuring those
settings again. An empty candidate list skips model/profile resolution and uses
the static match when permitted, otherwise the fallback (`NO_MODEL_CANDIDATES`).
Specialist templates do not pretend to install integrations.

## Fixed ingestion URL

There is no tenant default. Each granted workflow has its own stable URL:

```text
POST /api/v2/workflows/{code}/tenants/{tenant_id}/ingest
Authorization: Bearer <copy-once entry credential>
Idempotency-Key: <caller delivery ID>
```

Generate/rotate entry credentials in the studio; only their hashes are retained. Reusing an idempotency key with different input returns 409. A raw entry supplies source system, alert type and original timestamp extraction path. An envelope entry accepts `{source_system,alert_type,timestamp,raw_payload}`. Original timestamps require a timezone. Callers cannot override the workflow revision. A 202 response returns alert ID, run ID and execution URL immediately.

## Correlation and analysis

`group: null` selects the tenant's shared pool; named groups isolate workflows. Only alerts that execute correlation participate. Unmatched participating alerts get solo clusters; exact matches may join open clusters. No automatic cluster merge or movement from closed clusters occurs.

Matching uses exact case-sensitive ECS field/value pairs or MITRE equality. Default candidate and grouping windows are 24 hours. Stable cluster selection prefers largest membership, earliest creation, then cluster ID. There is no undefined overlap score or hidden debounce/analysis scheduling.

LLM input defaults to the initiating alert; optional `input_scope: correlated` adds a bounded durable member snapshot. Upstream tool/agent results and retrieved evidence are included as untrusted context. Persist Analysis writes `alert.alert_analysis` plus immutable history, never another member's result or analyst verdict. Cluster pages show individual alert results. Historical cluster summaries remain readable.

## Jira and explicit outputs

Each Forge installation is configured with one fixed workflow URL:

```text
https://your-instance.example/api/v2/workflows/{code}/tenants/{tenant_id}/jira
```

The platform administrator explicitly grants the Jira site connection access to the workflow. A Jira administrator enters this URL, connection ID and copy-once secret, approves egress, then tests/saves. Changing the URL/connection invalidates pending jobs. Secrets remain encrypted in Forge. Changed permissions can require reinstalling/upgrading the app.

Jira supplies one raw source JSON object. Entry configuration supplies routing; issue identity remains separate trusted provenance. Cloud ID/site URL must match the authenticated connection. Acknowledgements/errors describe transport/processing. Completing analysis does **not** implicitly post a final comment. Each Notify Jira node creates its own idempotent delivery, posted and acknowledged by Forge. Without it, stored analysis is available for polling; an explicit webhook can deliver elsewhere.

Human-response waiting, implicit learning, automatic benign-rule approval and automatic false-positive closure are not implemented. Alert feedback through the dashboard or `/api/v2/tenants/{tenant}/alerts/{alert}/feedback` is recorded evidence, not an automatic verdict or training update.

## Execution inspection

Execution inspection lives under **Debug**, not the workflow-definition editor.
Platform-admin run links use `/dashboard/admin/debug/runs/{tenantId}/{runId}`;
tenant-authorized links use `/dashboard/{tenantId}/debug/runs/{runId}`. Old
`workflows/runs` bookmarks redirect to the corresponding Debug route. Workflows
remains the definition-management area; its execution-history links open Debug.

The execution view shows the pinned root flow revision and checksum separately from the application release. Every graph node appears, including not-reached nodes and capability-only tool definitions. Executed nodes expose sanitized input/output snapshots, checks, decisions, routes, attempts, timestamps, active execution time and wall elapsed time. The alert Debug page resolves workflow executions automatically.

The default read-only execution map contains the complete recorded hierarchy:
workflow → calling node → playbook/agent subflow → its nodes → recorded model,
REST/MCP and Python calls. Subflows are expanded initially and remain inside their
actual caller, not links that replace the parent pipeline. Open any node in an
overlay inspector, switch to the numbered hierarchical outline, collapse/expand
subflows, or use the true full-screen map. Forks/joins remain parallel branches;
the outline is dependency order, not an invented serial timeline. A nested-run
permalink also resolves to the complete root execution.

Only recorded child runs are expanded; uninvoked router candidates are not
fabricated as executions. Calls without caller metadata are shown separately.
Failed reads, cycles, missing pinned graphs and display limits produce an explicit
incomplete-map warning. Reads are tenant-authorized, abortable, bounded to six at
a time and 100 runs/eight nesting levels. Inspectors distinguish run release from
recorded node execution release. Attempt counts do not imply that separate payloads
for every historical retry were retained. Safe copied summaries cover the loaded
hierarchy and its completeness, pinned version and per-node execution metadata.

Full prompts, raw alerts, evidence text and credentials are excluded from debug/run-list responses. Snapshots above 32 KiB are omitted with checksum and size metadata, not silently truncated. Authorized alert detail retains its separate original source record. Model profiles expose an explicit context-token limit (default 2,048) for Ollama; size it against the tested model and available memory.

Use the dependency-free [Workflow Sandbox](../examples/workflow-sandbox/README.md) to send synthetic alerts and watch the last five runs without blocking ingestion. It starts with `npm install` and `npm run dev` and keeps credentials only in page memory.

Tenant-authorized users may inspect runs and analysis history. Only platform admins cancel root runs and descendants. Cancellation cannot recall already dispatched external operations.

If cancellation races an analysis-history write, the uncommitted history item is
retained for audit with `persistence_state=DISCARDED` and a `discard_reason`.
It is not the alert's current analysis, is excluded from normal analysis history,
and cannot be selected as a feedback target. Debug uses bounded, sanitized snapshots
for node inputs, outputs and propagated error input; internal ancestry and evidence
reference fields are not returned.

## Rollout

Workflows are the only execution system. The standard pipeline service runs the
workflow scheduler through `python main.py` and exposes no public port. No mode
flag or optional worker profile is required. Backend readiness requires a fresh
workflow-worker heartbeat, even before any definitions have been imported.
Tenant reconciliation is bounded to ten seconds per tenant and isolated from
other tenants. A live worker with tenant errors reports an amber degraded state;
a missing or stale worker fails readiness. Frontend startup depends on backend
readiness, so a stopped pipeline prevents a healthy installation startup.

Publish explicitly configured subflows and workflows, grant tenants, and generate
fixed entry credentials before submitting alerts. There is no built-in default
workflow. Legacy ingestion and legacy flow mutations return `410 Gone`;
historical read interfaces remain available. Existing experimental graph-format
1 runs are not scheduled by the current worker. Upgrade operators must drain or
archive old Kafka and durable queues before switching releases. No database wipe,
implicit default-binding migration, or historical backfill occurs automatically.
Old Kafka topics and experimental cluster continuation requests are not drained
automatically. Modern graphs persist alert-owned analysis and do not use those
continuations. Remove the obsolete optional worker profiles from launch commands;
the standard pipeline service is the sole scheduler.

Rollback requires deliberate draining/cancellation and deployment of a previous
release, not changing an execution-mode flag. Preserve databases, volumes and
encryption keys. Use immutable semantic releases; never build an unpinned branch
on a server.

## Jira and REST triggers; multi-playbook routing

The [Jira multi-playbook workflow example](../examples/jira-workflow/README.md)
shows both the explicit entry configuration and bounded dynamic selection.
Entry trigger settings constrain the authenticated ingress transport; omitted
settings preserve existing published workflow behavior. Multi-selection is
opt-in, can select up to four distinct candidates, and keeps publishing,
notification and alert-state writes in the parent workflow. The router uses
stable child identities and waits for every selected result before continuing.

## Debug execution index

The Debug landing page lists recorded root workflow executions, not historical
processing-event traces. Select a tenant (or All tenants for platform admins),
search by alert/run/workflow, filter by status or time, and open a row to inspect
the complete nested execution. The default time range includes all retained
executions. Child runs appear inside their root, not as duplicate list rows.

Read-only summary endpoints are `GET /api/v1/admin/debug/executions` (platform
admins) and `GET /api/v2/tenants/{tenant_id}/debug/executions` (tenant-authorized).
They support `q`, `state`, `since_hours`, `release_version`, `skip` and `limit`
(maximum 100); the admin endpoint also accepts `tenant_id`. Responses contain
`items`, `total`, `skip` and `limit`. Summaries exclude execution payloads,
graphs, resource bundles and outputs. An unavailable active tenant database
returns an error rather than a misleading empty or partial global index.

Pre-workflow processing traces remain separate read-only history at
`/dashboard/admin/debug/history`; their tracing flag does not gate workflow Debug.
