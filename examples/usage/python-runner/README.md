# Dedicated isolated Python runner (Linux only)

This is **optional runner infrastructure**, not a second workflow engine.
The standard pipeline still executes workflows. Add this only when you need
platform-admin-authored Python tools. The base TierX install does not provision
the daemon or silently enable Python execution.

Use a patched **Linux x86-64 host with systemd and cgroup v2**, Docker Engine,
Compose v2.20+, Python 3.11+, and an operator with sudo/Docker-administration
access. Docker Desktop, a rootful execution daemon, or a shared application
Docker socket are not supported runner substitutes. Containers share the host
kernel; this is not a VM-grade sandbox for hostile public code.

The application Docker daemon continues to run normally. A separate account
(`tierx-python`, UID/GID 2101) owns a separate rootless daemon. Only the trusted
broker/preparation CLI can reach that daemon. Untrusted jobs receive neither
Docker socket, application mounts, credentials nor custom images/packages.
Budget up to two 256 MiB/one-CPU live jobs plus a 256 MiB/one-CPU broker and
daemon overhead; draft tests have their own single-worker queue. Leave additional
capacity beyond the base installation's model/database requirements.

These instructions operate on the Docker host, from the copied `examples/usage`
directory. Start and install the base all-in-one or external-Ollama stack first,
so the application networks exist for infrastructure inventory. Keep the same
Compose project name throughout (the default in these examples is `tierx`).

## 1. Provision a dedicated daemon once

Review [Docker's rootless prerequisites](https://docs.docker.com/engine/security/rootless/)
and [cgroup/systemd guidance](https://docs.docker.com/engine/security/rootless/tips/).
The commands below target Debian/Ubuntu with an existing packaged Docker Engine.
They do not replace, stop, or reconfigure the application daemon.

Install the rootless prerequisites from the same trusted package family as your
existing Docker Engine. **Choose one**, not both:

```sh
# Docker CE from Docker's configured official apt repository:
sudo apt-get update
sudo apt-get install uidmap dbus-user-session slirp4netns fuse-overlayfs docker-ce-rootless-extras

# OR, a distribution-provided docker.io installation:
sudo apt-get update
sudo apt-get install uidmap dbus-user-session rootlesskit slirp4netns fuse-overlayfs
```

Verify that `dockerd-rootless.sh` is installed in `/usr/bin` or
`/usr/share/docker.io/contrib`. If packages, kernel features or AppArmor block
startup, stop and follow the
[official troubleshooting guide](https://docs.docker.com/engine/security/rootless/troubleshoot/).
Do not disable AppArmor, seccomp or user-namespace restrictions globally, grant
the runner account access to the application Docker group, or fall back to rootful.

First check that the name, UID and GID are unallocated:

```sh
getent passwd tierx-python
getent passwd 2101
getent group 2101
```

For a **new** account, all three checks should return no entry. If any entry is
already allocated, do not overwrite it: determine ownership or adapt the UID/GID
and all corresponding paths/mappings as a separately reviewed deployment.
If this is a repeat of your own prior setup, keep the existing account/configuration
and run the checks below rather than recreating it.

```sh
sudo groupadd --gid 2101 tierx-python
sudo useradd --uid 2101 --gid 2101 --create-home --shell /usr/sbin/nologin tierx-python
sudo python3 python-runner/check-host.py
```

`useradd` normally allocates subordinate IDs on these distributions. The check
requires at least 65536 non-overlapping IDs in both `/etc/subuid` and `/etc/subgid`.
If allocation is missing or overlaps, stop and assign an unused range under your
host's account-management policy; never copy another account's ranges.

Install the reviewed templates and enable only this new user service:

```sh
sudo install -d -m 0700 -o 2101 -g 2101 \
  /home/tierx-python/.config/systemd/user /home/tierx-python/.config/docker \
  /var/lib/tierx-python-broker
sudo install -m 0600 -o 2101 -g 2101 python-runner/docker.service \
  /home/tierx-python/.config/systemd/user/docker.service
sudo install -m 0600 -o 2101 -g 2101 python-runner/daemon.json \
  /home/tierx-python/.config/docker/daemon.json
sudo install -d -m 0755 /etc/systemd/system/user@2101.service.d
sudo install -m 0644 python-runner/delegate.conf \
  /etc/systemd/system/user@2101.service.d/tierx-python.conf
sudo systemctl daemon-reload
sudo loginctl enable-linger tierx-python
sudo systemctl start user@2101.service
sudo -u tierx-python env XDG_RUNTIME_DIR=/run/user/2101 \
  DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/2101/bus \
  systemctl --user enable --now docker.service
sudo python3 python-runner/check-host.py --runtime
```

On a repeat setup, compare templates before replacing them. If you changed an
existing user's delegation, schedule a restart of **only** `user@2101.service`
and its daemon while no Python calls are running; do not restart other users or
the application daemon. The rootless service must expose only its Unix socket,
never a TCP Docker API. The broker later checks actual enforced resource limits,
not merely the advertised cgroup driver.

## 2. Approve images and prepare the private environment

Use the `python-broker` and `python-job` image **repository digests** from the
same approved TierX release as `.env`'s `TIERX_RELEASE`, plus that release's full
Git commit SHA. Obtain these from the release/image metadata, not a mutable
`latest` tag. For example, Docker can inspect a selected numeric release tag:

```sh
# Replace the placeholders with your approved numeric release and full Git SHA.
docker buildx imagetools inspect ghcr.io/samimi-tech-consulting-gmbh/tierx-python-broker:MAJOR.MINOR.PATCH
docker buildx imagetools inspect ghcr.io/samimi-tech-consulting-gmbh/tierx-python-job:MAJOR.MINOR.PATCH
```

Keep the `ghcr.io/...@sha256:<64 hex>` repository references. A local image ID
from the application daemon is not a portable image identity in the rootless
daemon. The helper checks the source/revision/version labels of the pulled images.
It never accepts a tool author's image choice.

The following helper uses only the **local application Docker context**. Its
default is read-only planning; it does not provision accounts or start Compose.
Review the host/service inventory and include any remote database, orchestration,
VPN or other protected infrastructure that is not represented by local interfaces
and Docker networks. Repeat `--deny-cidr` for each remote address/CIDR.
The generated interface entries are the host's own `/32` and `/128` addresses,
not every attached LAN/VPN subnet or routed prefix. **LAN/VPN peers and remote
service hosts/ranges must be added explicitly**, even when they are reachable
through a host interface. The helper does not discover your infrastructure from DNS.

```sh
python3 python-runner/prepare.py \
  --release-sha FULL_40_CHARACTER_GIT_SHA \
  --broker-image ghcr.io/samimi-tech-consulting-gmbh/tierx-python-broker@sha256:BROKER_DIGEST \
  --job-image ghcr.io/samimi-tech-consulting-gmbh/tierx-python-job@sha256:JOB_DIGEST \
  --network-subnet 172.30.254.0/24
```

Choose an unused RFC1918 transport subnet. The example above is not universally
free; the helper rejects overlap with existing host/VPN/Docker networks. For a
custom project name, also pass `--project-name NAME` and use `docker compose -p NAME`
consistently. If a host/service network changes later, rerun preparation and
recreate the broker before permitting new Python calls.

After reviewing the plan, repeat the same command with `--apply`. It:

- Pulls/verifies the two pinned official images on the application daemon.
- Uses a fixed trusted CLI container (UID 2101, network none, only the separate
  socket mounted) to inspect the rootless daemon and preload the pinned job image.
- Checks rootless/systemd/cgroup-v2/seccomp and actual Python 3.12 memory/CPU/PID
  enforcement with fixed trusted code; it does not run a tool definition.
- Inventories host addresses, Docker subnets, the transport subnet and explicit
  extra CIDRs into the denylist. Previous deny entries are retained on repeats;
  removing a deny entry requires deliberate operator review.
- Generates a strong broker token only when absent and atomically writes
  `.env.python-runner` with mode 0600. Existing token is retained and never printed.

`python-runner.env.example` documents every generated field. Protect both `.env`
and `.env.python-runner`; neither belongs in Git or a support ticket. Preparation
does not rotate application secrets, change tenant grants, publish tools, or
enable semantic/enrichment features. Existing non-example rootless deployments
should integrate equivalent controls through their own reviewed automation.

## 3. Start the broker and connect the application

Use the same base variant as your existing install. Include **both** env files
and the runner overlay for subsequent operations; do not start a second project.
For external Ollama, replace `compose.all-in-one.yaml` in every command below
with `compose.external-ollama.yaml`.

```sh
docker compose --env-file .env --env-file .env.python-runner \
  -f compose.all-in-one.yaml -f compose.python-runner.yaml config --quiet
docker compose --env-file .env --env-file .env.python-runner \
  -f compose.all-in-one.yaml -f compose.python-runner.yaml up -d
docker compose --env-file .env --env-file .env.python-runner \
  -f compose.all-in-one.yaml -f compose.python-runner.yaml ps
```

Backend and pipeline wait for a healthy broker at startup. No broker port is
published; only those services join its internal transport network. Jobs still
use separate per-invocation rootless networks. A missing socket/cgroup/state path
fails instead of creating a misleading host directory.

Verify health without exposing the token:

```sh
docker compose --env-file .env --env-file .env.python-runner \
  -f compose.all-in-one.yaml -f compose.python-runner.yaml exec -T python-broker \
  python -c "import os,urllib.request; urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8095/health',headers={'Authorization':'Bearer '+os.environ['TIERX_PYTHON_BROKER_TOKEN']}),timeout=5); print('runner ready')"
curl --fail http://localhost:8080/api/v1/health
```

Both checks are required: the application health endpoint is not a substitute for
broker health. Alert on a missing/unhealthy broker or sustained private health
503s. Docker's healthcheck does not itself send email/page an operator or restart
an unhealthy container. Do not publish port 8095 to make monitoring easier.

## 4. Run the synthetic workflow example

This copied directory contains `example-tool.py`, `example-workflow.json` and
`example-alert.json` in `python-runner/`. These do not infer a threat verdict and
do not make a model call or approved outbound request.
The fixture has a flat `host` field, so its mapping uses `host` → `host.name`;
it is not a Splunk-shaped `result.host` sample. Keep entry/mapping paths matched
to the actual synthetic payload rather than copying them into another source.

1. Sign in as a platform administrator. Create a **synthetic test tenant** whose
   allowed sources include `TEST`, or use an existing synthetic tenant that already
   grants that source. Do not expand a real tenant's sources to make a test pass.
2. Open the **Python tools** page at `/dashboard/admin/settings/python-tools`.
   Create tool code `example-isolation-probe`,
   paste `example-tool.py`, grant only that test tenant, select JSON output with
   object schema, timeout 10 seconds, and **no destinations**. Save and publish.
   Publication must fail while the runner is unavailable.
3. Open **Workflows**, create a workflow with a unique example code, and import
   the graph in `example-workflow.json` through the advanced graph editor. Grant
   the same test tenant, save, and publish. The graph calls exactly the tool code
   above and persists its result on the initiating alert.
4. Generate this workflow's fixed ingestion URL/credential. Keep the credential
   private. Send `example-alert.json` after updating only its `time` and `event_id`
   fields for the new submission. For the same payload, deliberate idempotency
   testing should use the same supported idempotency key; do not claim that two
   arbitrary POSTs are automatically duplicates.
5. Open the accepted run in **Debug**. Inspect entry → mapping → Python tool →
   save analysis → output, including the Python-call subnode. Confirm success,
   the pinned workflow/tool revisions, runtime digest and code/input/output hashes.
   Both separately submitted runs should report all isolation checks true,
   including a fresh temporary filesystem. Inspect the alert-owned saved result.

Use `python3 python-runner/send-example.py --url FIXED_WORKFLOW_INGESTION_URL`
to validate/plan without sending, then add `--send` to refresh the declared fields
in memory and submit the fixture. It prompts for
the copy-once workflow credential without echoing it and prints only safe run
identifiers. It accepts HTTPS or loopback HTTP, refuses redirects and never modifies
the committed fixture. Run it twice to verify independent invocation state.

This is a smoke check, not full hostile-network acceptance. Before approving
networked tools, separately verify destination allowlists, denied infrastructure,
DNS rebinding/redirect handling, budgets, cross-run isolation, timeout/cancel,
cleanup failure and crash recovery on your actual Linux host. Never use random
Internet addresses as scanning targets or automatically retry an uncertain
side-effecting HTTP call.

## Operations, upgrades and recovery

Keep the overlay/env files in your normal deployment automation. When upgrading,
approve new matching broker/job digests and the Git SHA, rerun preparation, then
use the same Compose command with `pull` and `up -d`. Do not replace the rootless
daemon or remove its resources while calls are active. Completed calls replay;
unfinished calls after a broker crash become uncertain rather than running again.

Broker state lives in `/var/lib/tierx-python-broker`; tenant audit records live
in MongoDB. Back up both along with encrypted credentials. Quiesce writers for a
consistent SQLite/Mongo backup; test recovery in isolation. `docker compose down`
does not delete the bind-mounted broker state. Never delete state or a rootless
daemon data directory as a routine troubleshooting step. Removing the overlay
with `--remove-orphans` stops the broker and can make unfinished calls uncertain.

The root repository's `compose.python-runner.yaml` is for the **source-development**
Compose network names. Do not mix it into these released-image examples; use
the overlay in this directory. Rootless provisioning and the security boundary
are the same, but environment/network integration is topology-specific.
