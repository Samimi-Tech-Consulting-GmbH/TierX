# Moving workflows and playbooks

Platform administrators can use **Import** in the Workflows and Playbooks libraries.
Use the row or card menu to export or duplicate the current publication (or saved draft
when unpublished). Use the editor menu for the saved draft and Versions for a specific
publication. **Edit graph JSON** changes the current graph, not the library.

Export includes nested playbooks, agents, prompts and authored literals. Review the
file before sharing: checksums detect accidental changes, not malicious authorship.
Connections, credentials, tenant grants, run evidence and external tool implementations
are not copied. Select a source tenant when published snapshots differ. Draft export
requires resolvable published dependencies.

Import a file into its matching library. Review the root name and new code, choose
tenant access (none by default), compare dependencies and select compatible local
resources. Connector mappings preserve the registered tool name. Knowledge retrieval
uses the destination tenant's KB. Schema references retain their requested version.
A missing mapping keeps the source identifier; resolve it before publishing.
Review prompts, tool permissions and all destinations even when the codes match.

The result is a new root draft. Earlier publications and existing grants are never
changed. The checklist is child-first: publish newly created dependencies before
their parents. Explicit pins to new dependencies are resolved at parent publication.
When ready, provision ingestion credentials separately. Duplicate copies just the
selected definition, sharing all references and starting without credentials or history.

## API

All operations are POSTs under `/api/v2/admin/workflow-definitions` with platform-admin
authentication. The root kind is `workflow` or `playbook`.

- `/{kind}/{code}/export`: send `{}` for a draft, optionally with `draft_version` as a
  concurrency check, or supply `revision` and optional `tenant_id` for a publication.
  Save the response as `<code>.tierx.json`.
- `/{kind}/{code}/duplicate`: supply the source selector plus new `code`, `name` and
  optional `tenant_ids`. A collision returns 409.
- `/import/preview`: send `package` (prefer the exact JSON file as a string to preserve
  number representations), optional new root `name`, `code`, `tenant_ids`, and
  `mappings` such as `{"profile:source":"profile:local"}`. Inspect the returned
  actions, choices, missing resources and affected nodes. Preview again after editing.
- `/import/commit`: send the identical preview request plus its returned `token`.
  Retry that exact body as the same administrator after interruption to resume staged
  work or retrieve the existing root. On 409 refresh the preview and review changes.

The backend checks abandoned imports on startup and every 15 minutes. After one
hour, it releases uncommitted code reservations and finishes exposing already
validated, ready drafts. It does not publish them. Conflicts release reservations
immediately; once the destination is restored, the same plan can be retried.
An unresolved imported pin blocks publication if its node is missing or retargeted.
Restore the indicated node and reference before publishing.

Package format 1.0 uses graph format 2.0. SHA-256 covers canonical JSON excluding the
outer checksum itself; each definition separately checksums its configuration.
The canonical package limit is 4 MiB, with up to 100 definitions and three nested calls.
The string form is limited to 24 Mi characters before parsing its inner JSON.
Normal publication limits also apply after resolving destination resources.

## Synthetic transfer test

Install both backend and pipeline requirements in a test environment, then from
`backend/` run `python -m pytest tests/test_definition_transfers.py`. The runtime
case uses separate in-memory MongoDB instances and isolated Python worker processes
with simulated inference. It compares node IDs and states via the Debug API.
With `MONGO44_URL` set to an isolated test server, the concurrent commit and crash
recovery cases also run against temporary, randomly named MongoDB databases.
