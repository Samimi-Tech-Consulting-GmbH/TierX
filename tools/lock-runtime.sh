#!/bin/sh
# Run from the repository root with uv 0.10.2. Pass --upgrade for a new resolution.
set -eu
for service in backend pipeline ingestion-proxy kb_semantic python_runner; do
  (
    cd "$service"
    version=3.11
    input=requirements.txt
    if [ "$service" = python_runner ]; then
      version=3.12
      input=../kb_shared/pyproject.toml
    fi
    uv pip compile --no-header --no-annotate --no-build --generate-hashes \
      --python-version "$version" --python-platform linux --no-emit-package tierx-kb \
      "$input" -o requirements.lock -q "$@"
  )
done
