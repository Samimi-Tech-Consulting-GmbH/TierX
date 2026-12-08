"""Synthetic isolation probe: no model call or approved network destinations."""

import os
from pathlib import Path
import socket


def run(alert, cluster):
    marker = Path("/tmp/tierx-example-marker")
    fresh_tmp = not marker.exists()
    marker.write_text("this invocation only")
    try:
        Path("/runner/synthetic-write-probe").write_text("must fail")
        read_only_root = False
    except OSError:
        read_only_root = True
    # One fixed direct connection probe; the isolated job must not reach it.
    try:
        connection = socket.create_connection(("1.1.1.1", 443), timeout=0.5)
        connection.close()
        direct_egress_blocked = False
    except OSError:
        direct_egress_blocked = True
    return {
        "headline": "Synthetic Python isolation checks, not a threat verdict",
        "hostname": alert["normalized_payload"].get("host.name"),
        "isolation_checks": {
            "fresh_tmp": fresh_tmp,
            "read_only_root": read_only_root,
            "direct_egress_blocked": direct_egress_blocked,
            "no_runtime_socket": not any(
                Path(value).exists()
                for value in (
                    "/var/run/docker.sock",
                    "/run/python-docker.sock",
                    "/run/user/2101/docker.sock",
                )
            ),
            "clean_environment": not any(
                key in os.environ
                for key in ("MONGO_URL", "JWT_SECRET_KEY", "TIERX_PYTHON_BROKER_TOKEN")
            ),
            "unprivileged": os.getuid() == 65532,
        },
    }
