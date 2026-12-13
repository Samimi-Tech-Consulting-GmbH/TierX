# Installation and platform configuration

MongoDB, Kafka, internal addresses, JWT signing, and integration encryption keys
are always environment-managed. Only product settings live in the platform database.
See [image-based examples](../examples/usage/README.md) for deployment commands.

## Account security

Open the profile badge → Security to change passwords or enroll a local
authenticator. MFA uses six-digit TOTP codes every 30 seconds; synchronize
host and device clocks. Preserve `TIERX_WEBHOOK_SECRET_ENCRYPTION_KEY`
(32 random bytes, base64url) with the database backups. Without this key
enrollment and verification fail closed; password-only accounts still work.
Do not rotate it without migrating encrypted data. See the
[recovery guide](../frontend/public/account-recovery.md) for operator commands.

Five failed passwords in five minutes, 50 failed passwords per IP in 15
minutes or five failed MFA checks per account in 15 minutes trigger HTTP 429
with Retry-After. Repeated failures can temporarily block even the legitimate
account holder. Blocked requests do not extend the window. The image example
uses the Docker DNS name `proxy` as AUTH_EDGE_SERVICE, with Uvicorn forwarding
disabled and nginx overwriting X-Forwarded-For. Use this mode only on a trusted
Docker network. For other proxies using the root Compose file, set
`TIERX_TRUSTED_PROXIES` to the exact
trusted proxy peer addresses (comma-separated), never *; ensure the edge
overwrites untrusted forwarding headers. Otherwise clients share the proxy
IP budget. Configure any upstream edge separately. Security changes are
recorded in the platform database's security_audit collection.

API: a successful POST /api/v1/auth/login returns either the usual token or
a five-minute challenge and step. POST the challenge with code to
/api/v1/auth/verify for mfa, or with new_password to /api/v1/auth/replace
for replace. Verification can itself return a replace step. Sign in again
after replacement. Challenges never authorize protected API requests.

## First installation

Before provisioning an empty database, update legacy bootstrap passwords to
at least 15 characters (maximum 72 UTF-8 bytes) or initialization will fail.
Existing passwords are not revalidated on upgrade. Only operator-issued
temporary passwords force replacement, not normal account creation.

- `TIERX_INSTALLATION_ENABLED` defaults to `true`. Setting it to `false` disables
  setup writes; it does not mark an empty database installed.
- `TIERX_INSTALLATION_TOKEN` optionally supplies an operator token. Otherwise a
  random token is logged once on first startup; only its SHA-256 hash is stored.
  If lost, provide a replacement token and restart backend before completion.
- `TIERX_BOOTSTRAP_CONFIGURED=true` requires administrator email/password,
  public URL, Ollama URL, and model from environment. Invalid/missing values fail
  startup. Supplying both legacy administrator variables also retains existing
  automated-bootstrap behavior.
- Existing platform administrators mark a database installed without changing
  their identity or password. Completed setup cannot be reopened by flags.
- Until completion, normal APIs and ingestion return `503 INSTALLATION_REQUIRED`.
  Health and installation endpoints remain available; processing services wait.

`GET /api/v1/installation/status` returns `installed` and `wizard_available`.
Incomplete enabled installations additionally return non-secret defaults and
locked fields. `POST /api/v1/installation/test` accepts product values and tests
Ollama model availability plus real structured inference. `POST
/api/v1/installation/complete` accepts `{email,password,values}`. Both writes
require `X-TierX-Installation-Token`. Tokens are never query parameters or browser
storage. The password is at least 15 characters and at most 72 UTF-8 bytes.

Completion reserves one durable administrator identity atomically, then creates
the user and completes the installation. Restart recovers interrupted completion
using the reserved identity/hash. Parallel submissions cannot reserve a second
administrator. A successful completion consumes the token.

## Product values

```json
{
  "public_url": "https://tierx.example.com",
  "ollama_url": "http://ollama:11434",
  "ollama_model": "phi3:latest",
  "llm_analysis_enabled": false,
  "correlation_enabled": false,
  "knowledge_base_processing_enabled": false,
  "knowledge_base_retrieval_enabled": false
}
```

Public URLs require HTTPS except localhost HTTP. Ollama may use HTTP or HTTPS.
Both are origins without embedded credentials, paths, queries, or fragments.
Ollama tests reject redirects and require the exact selected model; they never
download or substitute models. Analysis enabling performs a successful inference
preflight and enables correlation in the same update. Correlation cannot be
disabled while analysis remains enabled.

## Authenticated settings

Platform administrators use `/dashboard/admin/settings/platform` and:

- `GET /api/v1/admin/settings/platform`: effective values, locked fields, saved
  revision, service applied revisions/timestamps/errors, environment-managed fields.
- `PUT /api/v1/admin/settings/platform`: `{expected_revision,values}`. A stale
  revision returns `409`; invalid settings/model preflight return `422`.
- `POST /api/v1/admin/settings/platform/test`: validate Ollama without saving.

Canonical `TIERX_*` overrides take precedence. Empty values mean no override.
Override fields are read-only, and saved shadow values remain intact so removing
an override restores the administrator's saved value. Unprefixed settings remain
supported. This is a clean-start release; see the
[identifier contract](tierx-compatibility.md) before deployment.

Settings record revision, UTC update time, and administrator audit identity.
Backend, pipeline, ingestion, and document processor check every five seconds.
Core consumers retain per-message configuration snapshots. Analysis jobs persist
their captured revision/values for retries. Disabling an optional worker drains
active work and stops new claims; durable pending analysis remains queued.
Refresh failures retain the last valid configuration and expose a safe error.
Heartbeat freshness must be checked alongside revision; a stopped service is not
treated as applied merely because its last recorded revision matches.

## Analysis requests for non-active tenants

An analysis request whose tenant is unknown, suspended, or deleted is rejected
with `INVALID_ANALYSIS_REQUEST` in the dead-letter queue. After successful DLQ
publication, its Kafka offset is acknowledged so it cannot block other tenants.
Reactivating a tenant does not automatically resume these rejected requests;
an operator must explicitly resubmit the original analysis request after verifying
that the tenant is active. This is distinct from durable jobs already accepted
into `analysis_runs`, and does not change their existing lifecycle.

The DLQ record retains the tenant and alert identifiers, without copying arbitrary
invalid payloads. Non-active tenants cannot resolve to an active tenant database,
so operators locate these records in the platform database's `dead_letters`
collection by `tenant_id`, `alert_id`, and `error_type=INVALID_ANALYSIS_REQUEST`.
Transient MongoDB or DLQ-publication failures remain retryable; they are not
treated as tenant rejection or acknowledged before durable handling.

No schema migration, TLS provisioning, arbitrary internal wiring editor, or model
download is performed by these APIs. Do not delete installation state to reset
administrators; use normal authenticated user management.
