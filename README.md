# TierX

[![License: AGPL v3 only](https://img.shields.io/badge/License-AGPL--3.0--only-blue.svg)](LICENSE)

TierX is a self-hosted, open-source platform that takes in security alerts,
suppresses duplicates, groups related alerts, and runs an investigation
playbook with an LLM on each alert, storing a structured result with its
reasoning.

<!-- Screenshot / GIF placeholder.
     Add the recording as docs/images/tierx-demo.gif and replace this comment
     with a Markdown image that points to it. Suggested alt text:
     "An alert moving from ingestion to a stored analysis in TierX".
-->

## The problem

A SOC receives more alerts than its analysts can investigate. Many of them are
repeats of the same event or different views of one incident, and each one
still needs the same first steps: gather context, read the evidence, write down
an assessment. TierX automates those first steps on infrastructure you operate,
so alert data and model calls stay where you decide they go.

## How it works

TierX has no fixed pipeline. A platform administrator draws each workflow on a
canvas in the **Workflow Studio** (built on React Flow), picks nodes from a
palette, connects them and publishes the result. The nodes are predefined; how
they are combined is up to you. Nothing runs until a workflow is published and
granted to a tenant.

The diagram shows one typical triage workflow, not the only possible one:

```mermaid
flowchart LR
    A["Alert entry<br/>REST or Jira"] --> B["Validate<br/>and Normalize"]
    B --> C["Deduplicate<br/>fingerprint"]
    C --> D["Correlate & cluster<br/>grouping"]
    D --> E["Playbook router<br/>LLM, tools, knowledge base"]
    E --> F["Save analysis<br/>result and reasoning"]
    C -. duplicate .-> X["Run ends:<br/>DUPLICATED_ALERT"]
    B -. invalid .-> Y["Dead letter"]
```

What happens in this example:

- **Alert entry.** A system posts one JSON alert to a fixed, authenticated URL that
  belongs to one workflow and one tenant. The Jira Forge app can submit an
  alert from a Jira issue instead.
- **Validate and Normalize.** Required fields are checked and source fields
  are mapped to ECS-style names such as `host.name` and `source.ip`.
- **Deduplicate.** A fingerprint is computed over configured normalized
  fields. A second alert with the same fingerprint inside the window (24 hours
  by default) is not analyzed again; its run ends with `DUPLICATED_ALERT` and
  stays visible.
- **Correlate & cluster.** Alerts that share an exact entity value (for example host,
  user or IP) or a MITRE technique ID within the lookback window (24 hours by
  default) are placed in the same cluster. There is no similarity scoring.
- **Playbook router.** A playbook is itself a graph, built in the same editor and
  called from the workflow. It is chosen by alert type, or by a model from a
  list of candidates, with a required fallback.
- **Save analysis.** The result is validated against the node's JSON schema
  and stored on the alert with an immutable history. By default it contains a
  headline, a narrative, kill-chain stages, a confidence (`HIGH`, `MEDIUM`,
  `LOW`) and recommended actions. A playbook can define its own output schema,
  for example with a `verdict` field; the alert view shows that field when it
  is present.

### The building blocks

The palette groups its nodes like this, under the names shown in the editor:

| Group | Nodes |
| --- | --- |
| Receive & prepare | Alert entry, Validate, Normalize, Deduplicate, Create alert, Set variables |
| Gather context | Deterministic knowledge, Semantic knowledge, Knowledge enrichment, Tool call (REST/MCP), Python tool, Registered action, Playbook subflow, Playbook router, Resolve playbook, Search alerts, Search correlations |
| Investigate | Correlate & cluster, Analyze (one LLM call), Agent, Specialist agent |
| Control flow | Condition, Parallel branches, Join branches, Catch & fallback |
| Finish | Save analysis, Save cluster analysis, Notify Jira, Add Jira comment, Webhook output, Output, Dead letter |

You can leave steps out, reorder them, run branches in parallel, route on a
field value, or call several playbooks from one workflow. Workflows,
playbooks and agents share the same node kit, and each node also has an
advanced JSON view. Templates give you a starting point that you copy and
change.

A few rules always apply: graphs are acyclic, parallel branches need their
matching join, steps that reason over an alert need it to be normalized
first, playbooks nest at most three levels deep, and tenant, authentication
and safety checks cannot be removed from a graph. A published revision is immutable; running alerts
keep the revision they started with.

The model result never closes an alert on its own. An analyst records the
final decision (`TRUE_POSITIVE`, `FALSE_POSITIVE`, `BENIGN` or `INCONCLUSIVE`)
with a rationale. Every run can be inspected node by node under **Debug**,
including the pinned workflow revision and each model and tool call.

Details: [Workflows, playbooks, agents and tools](docs/workflows.md) and
[Starting workflows](docs/workflow-triggers.md).

## Quickstart

This starts the full stack from a source checkout. A one-command demo that
also loads sample alerts is planned (see [Roadmap](#roadmap)); today the first
workflow is configured by hand in the UI.

**Requirements:** Docker with Compose v5.2.0 or newer, 8 GiB or more of memory
for Docker, and free disk for the image builds and the model download. The
default model runs on CPU, where one analysis can take several minutes.

### 1. Start the stack

```bash
git clone https://github.com/Samimi-Tech-Consulting-GmbH/TierX.git
cd TierX
make setup
make health
```

`make setup` copies `.env.example` to `.env` if there is none, builds the
images, starts every service and pulls the model named in `OLLAMA_MODEL`
(`phi3:latest`). The first run takes a while. All ports bind to `127.0.0.1`.

The stack uses fixed container names (`tierx_backend`, `tierx_mongodb`, …) and
ports `3000`, `8000`, `8001`, `9092`, `11434` and `27017`. Stop any other TierX
source stack on the same machine first.

### 2. Sign in

Open <http://localhost:3000> and sign in with `PLATFORM_ADMIN_EMAIL` and
`PLATFORM_ADMIN_PASSWORD` from your `.env`. The values in `.env.example` are
for local use only.

### 3. Configure the first workflow

No tenant, model profile, playbook or workflow is created for you.

1. **Tenant.** Create a tenant, add `SPLUNK` to its allowed source systems and
   set it to active.
2. **Model profile.** Under **Settings → Model profiles**, create a profile
   with the code `local-analysis`, provider Ollama, endpoint
   `http://ollama:11434` and model `phi3:latest`. Grant it to the tenant, save,
   then run **Test saved profile**.
3. **Playbook.** Under **Playbooks**, create a copy of the template *Generic
   evidence-based triage*, grant it to the tenant and publish it.
4. **Workflow.** Under **Workflows**, create a copy of the template *Raw alert
   → playbook → stored analysis*, grant it to the tenant and publish it. Its
   entry expects a Splunk-shaped result object.
5. **Entry credential.** In the workflow's **Ingestion** tab, generate the
   entry credential. The token is shown once. Note the ingestion path.

### 4. Send an alert

```bash
curl -X POST "http://localhost:8000/api/v2/workflows/<workflow-code>/tenants/<tenant-id>/ingest" \
  -H "Authorization: Bearer <entry-token>" \
  -H "Idempotency-Key: example-0001" \
  -H "Content-Type: application/json" \
  -d '{"result": {"host": "ws-example-01", "src": "192.0.2.10", "user": "j.doe", "severity": "4", "_time": "2026-01-15T10:00:00Z"}}'
```

A `202` response returns the alert ID and run ID. Open the tenant's
**Alerts** page to see the alert and, once the model has finished, its
analysis. Send the same body again with a new `Idempotency-Key` to see the
duplicate being stopped; change `_time` and keep the host to see two alerts
grouped into one cluster.

Use only synthetic data here: documentation IP ranges such as `192.0.2.0/24`
and names under `example.com`.

The [Alert Simulator](examples/workflow-sandbox/README.md) is a small local
tool (Node.js 20+) that sends synthetic alerts, duplicate pairs and batches to
a workflow URL and watches the runs.

## Integrations

TierX does not ship connectors for specific SIEM or EDR products. It
integrates through these interfaces:

| Direction | What exists today |
| --- | --- |
| Alerts in | Authenticated REST endpoint per workflow and tenant: `POST /api/v2/workflows/{code}/tenants/{tenant_id}/ingest`. Any system that can send JSON over HTTP can use it; the workflow's entry and mapping nodes define the expected shape. |
| Alerts in | [Jira Forge app](integrations/jira-forge/README.md): **Send to TierX** on a Jira Cloud issue submits the alert JSON found in the issue. |
| Triggers | REST, Jira, manual runs from the Alerts and Clusters pages, and cron schedules. See [Starting workflows](docs/workflow-triggers.md). |
| Context during a run | REST and MCP tools with approved JSON schemas and per-tenant grants ([example provider](examples/workflow-providers/README.md)); a tenant knowledge base with deterministic and optional semantic retrieval ([docs](docs/knowledge-base.md)); platform-authored [Python tools](docs/python-tools.md) in a separately provisioned isolated runner (Linux only). |
| Results out | A **Notify Jira** node comments on the originating issue; a **Webhook** node delivers a chosen output through an approved connector. Results are also available through the API and the UI. |

## LLM backend

Models are configured as **model profiles** (Settings → Model profiles) and
chosen per workflow step. A profile is granted to tenants and must pass
**Test saved profile** before a workflow can use it.

| Provider | Endpoint | Credentials |
| --- | --- | --- |
| Ollama | Ollama origin without a path, such as `http://ollama:11434` | none |
| vLLM | Serving URL ending in `/v1` | API key if the server requires one |
| OpenAI-compatible | API base path of your server, commonly ending in `/v1` | API key if the server requires one |
| OpenAI | Fixed official endpoint | API key |
| Anthropic | Fixed official endpoint | API key |

### Use an external endpoint instead of the local Ollama container

You do not have to load a model on the machine that runs TierX. Create the
model profile against a server you already operate:

- **External Ollama.** Set the endpoint to that server's origin, for example
  `http://ollama.internal.example:11434`, and the model to the exact name
  installed there. TierX never pulls or replaces a model on an external server.
- **OpenAI-compatible server.** Choose the provider *OpenAI-compatible*, set
  the endpoint to the API base path, for example
  `https://llm.internal.example/v1`, enter the model ID the server advertises,
  and add an API key if it needs one. The server must support structured
  output with a JSON schema; a profile that does not pass the test cannot be
  used.

Rules the code enforces:

- The endpoint must be reachable from the TierX containers. `localhost` in a
  profile means the container itself. For a server on the Docker host, use
  `http://host.docker.internal:<port>`; on Linux that name needs an explicit
  host-gateway mapping.
- Plain HTTP is accepted only for hosts that resolve to private or loopback
  addresses. Any HTTPS endpoint requires the profile's explicit external-data
  approval, because normalized alert fields and evidence are sent there.
- Storing an API key requires `WEBHOOK_SECRET_ENCRYPTION_KEY` (see
  [Configuration](#configuration)). Keys are encrypted and write-only.
- There is no automatic fallback to another provider or model.

The source stack still starts its own `ollama` container and pulls
`OLLAMA_MODEL`, even when your profiles point elsewhere. To run without a
local Ollama container, use the released-image topology
[`compose.external-ollama.yaml`](examples/usage/compose.external-ollama.yaml),
described in [`examples/usage/README.md`](examples/usage/README.md).

More detail: [Choose models per step](docs/workflows.md#choose-models-per-step).

## Configuration

The source stack reads `.env`; [`.env.example`](.env.example) holds local
development defaults and comments for every variable. Canonical `TIERX_*` names
take precedence over the unprefixed ones
([`docs/tierx-compatibility.md`](docs/tierx-compatibility.md)).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLATFORM_ADMIN_EMAIL` | `local-admin@example.com` | Administrator created on first startup |
| `PLATFORM_ADMIN_PASSWORD` | local-only sample | Administrator password, 15 characters minimum, 72 UTF-8 bytes maximum |
| `JWT_SECRET_KEY` | local-only sample | JWT signing key |
| `MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD` | `root`, local-only sample | MongoDB root account |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` | empty | 32 random bytes as base64url. Needed to store model-profile API keys and connector credentials, for authenticator (MFA) enrollment, and for playbook webhooks |
| `OLLAMA_MODEL` | `phi3:latest` | Model pulled by the `init` container |
| `OLLAMA_MODEL_DIGEST` | pinned `phi3` digest | Installation preflight and analysis reject a model whose digest differs |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | API base URL used by the browser |
| `CORS_ORIGINS` | `http://localhost:3000` | Origins allowed to call the API |
| `PYTHON_ENV` | `development` | Set a non-development value outside local use. The backend then refuses to start if `JWT_SECRET_KEY`, `PLATFORM_ADMIN_PASSWORD`, the MongoDB password or `WEBHOOK_SECRET_ENCRYPTION_KEY` still holds a sample value from `.env.example`, or if `JWT_SECRET_KEY` is shorter than 32 bytes |

Generate the encryption key with:

```bash
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
```

The sample values are for local development only. Test and production
deployments must supply their own generated secrets. The application has no
built-in JWT or administrator credential fallback; startup fails when required
values are missing. Product settings such as the public URL and the default
Ollama origin are managed in the UI or by environment; see
[Installation and platform configuration](docs/installation-and-settings.md).

## Other ways to run TierX

### From released images

For evaluation and customer-operated deployments. Requires Docker Engine and
Compose v2.20+. Published images target Linux x86-64; on ARM hosts use amd64
emulation or build the images locally. Node 20+ is needed only for the
optional setup helper.

```sh
cp -R examples/usage /path/to/tierx-install
cd /path/to/tierx-install
node setup.mjs --release vX.Y.Z
docker compose -f compose.all-in-one.yaml up -d
```

The helper writes `.env` with generated secrets and pins the release. A fresh
deployment starts uninstalled: open `http://localhost:8080/installation`, copy
the one-time setup token from the backend logs and complete the wizard. The
all-in-one variant wants at least 4 CPU cores, 12 GiB RAM and 30 GiB of free
disk. Environment-only installation, the external-Ollama topology, model
digest pinning, HTTPS, backups and upgrades are covered in
[`examples/usage/README.md`](examples/usage/README.md) and
[`docs/installation-and-settings.md`](docs/installation-and-settings.md).

### Development commands

```bash
make up        # Start the local development stack
make down      # Stop the stack
make logs      # Follow logs from all services
make status    # Show container status
make test      # Run backend, ingestion-proxy and pipeline tests, and the frontend lint
make lint      # Compile-check the backend and lint the frontend
make up-prod   # Start with production-style overrides (local trials only)
make clean CONFIRM=destroy   # Remove the stack's volumes, including all data
```

`make up` uses `compose.yaml` with `compose.override.yaml`: published ports,
live source mounts and auto-reload. Local endpoints:

- Frontend: `http://localhost:3000`
- Backend health check: `http://localhost:8000/api/v1/health`
- Ollama API: `http://localhost:11434`
- MongoDB: `localhost:27017`

`make up-prod` is not a production-ready network configuration; customer
installations should use the released images. It sets `PYTHON_ENV=production`,
so replace the sample secrets in `.env` first or the backend will not start.

### Repository layout

```text
backend/           FastAPI service: auth, admin and tenant APIs, workflow ingestion
frontend/          Next.js UI: dashboard, Workflow Studio, Debug, installer
pipeline/          Workflow scheduler and node runtime
kb_shared/         Shared workflow and knowledge-base packages
kb_semantic/       Optional semantic knowledge-base indexing service
python_runner/     Broker and job image for isolated Python tools
ingestion-proxy/   Retained transport service; its legacy endpoints return 410
integrations/      Jira Forge app
init/              One-off job that pulls the Ollama model
examples/          Released-image setup, Alert Simulator, example providers and workflows
docs/              Feature and contract documentation
tools/             Development and release tooling
```

### Troubleshooting

- An API answers `503 INSTALLATION_REQUIRED`: the deployment is not installed
  yet. Finish first-run setup or supply a complete environment bootstrap.
- `make setup` is slow on first start: the images are building or Ollama is
  downloading the model.
- Containers stay unhealthy: inspect `make logs`. The frontend waits for the
  backend, and the backend's readiness needs a running `pipeline` service.
- A port is already in use: stop the conflicting process or change the
  mapping in `compose.override.yaml`.

## Project status

TierX is under active development; the latest tagged release is `v0.2.33`.
Interfaces and data models can still change between releases.

What the code does today:

- Workflow Studio with workflows, nested playbooks and agents, immutable
  published revisions and per-tenant grants
- Multi-tenant alert ingestion over REST and from Jira Cloud
- Field mapping, fingerprint dedup and exact-match correlation into clusters
- LLM analysis with schema-validated output on Ollama, vLLM, OpenAI-compatible
  servers, OpenAI and Anthropic
- Agents with bounded rounds and tool calls; REST, MCP and isolated Python tools
- Tenant knowledge base with deterministic and optional semantic retrieval
- Run inspection, analysis history, analyst decisions and feedback
- Account security with TOTP authenticator enrollment and login rate limits

Known limits:

- No workflow, playbook, tenant or model profile is installed by default.
- No product-specific SIEM or EDR connectors.
- Released images are built for Linux x86-64 only.
- Waiting for a human response, learning from analyst feedback, automatic
  benign-rule approval and automatic false-positive closure are not
  implemented.
- Automated response actions (containment, remediation) are out of scope.

### Roadmap

Planned, not available yet:

- **Planned:** a one-command demo (`make demo`) that starts an isolated stack,
  creates a tenant, model profile, playbook and workflow, and loads synthetic
  sample alerts.
- **Planned:** synthetic sample alerts under `examples/alerts/`, including
  duplicates and related alerts.

## License and contact

TierX is free software licensed under **GNU AGPL version 3 only**; see
[`LICENSE`](LICENSE). Network users can open the in-application Source Code
page to reach the exact source tag of the deployed build. Build details are in
[`SOURCE.md`](SOURCE.md); third-party licenses are listed in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Copyright © 2026 SAMIMI Tech Consulting GmbH.

- Questions and bug reports:
  [GitHub issues](https://github.com/Samimi-Tech-Consulting-GmbH/TierX/issues)
- Contributions: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Account access help:
  [Password and authenticator recovery](frontend/public/account-recovery.md)
