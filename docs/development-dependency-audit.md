# Dependency audit policy

Frontend CI requires zero reported vulnerabilities in both production and full
dependency audits. Network failures, malformed reports, and any reported finding
fail the audit gate. There are no active advisory exceptions.

The former temporary Braces exception was removed after
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)
was withdrawn on October 23, 2026. The current lockfile also updates the affected
runtime and development dependency chains; withdrawal is not a package patch.

Run from `frontend`:

```sh
node --test ../tools/test-npm-audit.mjs
npm audit --omit=dev
node ../tools/check-npm-audit.mjs
```

## November 2026 remediation

- The frontend no longer installs the shadcn generator CLI and its deepmerge/MCP
  dependency chain. Its runtime CSS is retained verbatim from shadcn 4.22.1 under
  `frontend/src/styles`, with the MIT notice and an SBOM entry. Future component
  generation requires a separately audited tool; it is not part of application
  installation.
- The frontend formerly used a minimatch compatibility adapter. It has been
  removed. Older consumers use the published 3.1.5 release and newer ones use
  11.0.11. Installation does not rewrite either distribution.
- Forge uses glob 14.0.3 and minimatch 11.0.4, removing the vulnerable traversal
  and matching versions. Forge's runtime/manifest tests and audit must pass.

These are dependency remediations, not audit suppressions. The full zero-finding
policy above remains unchanged.

## Runtime locks and update procedure

Install tests from each service directory with `pip install -r requirements-test.txt`.
Production images install only hashed wheels from `requirements.lock`, plus
the repository's shared library without resolving additional dependencies.
After editing manifests, run `sh tools/lock-runtime.sh` with uv 0.10.2. Pass
`--upgrade` to refresh transitive pins. Review the generated diff, run
`python3 tools/generate_license_artifacts.py` and commit the artifacts together.
Dependabot proposes weekly manifest changes. The scheduled security workflow
also resolves all five runtime locks with `--upgrade` and reports candidate
changes in its summary. Apply the refresh manually in a reviewed PR. The job
cannot push or publish updates. Base digests pin the starting images, but
distribution security updates are resolved at build time.

Dependency security CI checks npm, audits the runtime locks and test resolutions
with pip-audit, and inventories OS and application findings in the Trivy image
logs. Image findings are reported, not automatically waived or patched; review
them separately from the blocking package checks. No dependency source patches.

## Upgrade checks

- Back up MongoDB and verify a restore before moving to the updated patch within
  the same major version. Do not mount an older major's data directly on 7.0.
- Follow the [Kafka 4.4 upgrade guide](https://kafka.apache.org/44/getting-started/upgrade/).
  Migrate ZooKeeper clusters to KRaft before upgrading to Kafka 4.x.
  Check KRaft mode and metadata version (at least 3.3), the existing cluster ID,
  log paths and persistent mounts. Both Compose variants explicitly use
  `/var/lib/kafka/data`. If an existing broker uses another path, stop the
  upgrade until the old logs and metadata are safely migrated. Stop producers and drain consumers for
  single-node maintenance. Snapshot the data and metadata together. Never
  reformat an existing cluster. Confirm topics, offsets and a synthetic round
  trip before separately finalizing metadata. Restore pre-upgrade snapshots for
  rollback; do not assume older binaries can open upgraded storage.
- CI exercises fresh databases and a synthetic Kafka round trip only. A real
  data migration needs a separate maintenance window and restore rehearsal.
