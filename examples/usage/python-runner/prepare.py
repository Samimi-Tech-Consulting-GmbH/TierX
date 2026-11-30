#!/usr/bin/env python3
"""Prepare pinned runner images/private env on an operator-managed Linux host.

Default is read-only planning. --apply pulls trusted images, runs fixed preflight
containers and atomically writes .env.python-runner. It never provisions accounts,
starts Compose, changes a daemon, or executes a Python tool definition.
"""

import argparse
import ipaddress
import json
import os
from pathlib import Path
import platform
import re
import secrets
import stat
import subprocess
import tempfile

PREFIX = "ghcr.io/samimi-tech-consulting-gmbh/tierx"
SOURCE = "https://github.com/Samimi-Tech-Consulting-GmbH/TierX"
UID = 2101
RUNNER_KEYS = {
    "TIERX_PYTHON_BROKER_IMAGE",
    "TIERX_PYTHON_IMAGE",
    "TIERX_PYTHON_BROKER_TOKEN",
    "TIERX_PYTHON_ROOTLESS_SOCKET",
    "TIERX_PYTHON_CGROUP_PATH",
    "TIERX_PYTHON_STATE_DIR",
    "TIERX_PYTHON_NETWORK_SUBNET",
    "TIERX_PYTHON_DENIED_NETWORKS",
}


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=300)
    if result.returncode:
        # Never echo raw daemon errors, environment or file contents.
        raise ValueError(
            f"Command failed: {args[0]} {args[1] if len(args) > 1 else ''}; inspect it locally"
        )
    return result.stdout.strip()


def read_env(path):
    if path.is_symlink():
        raise ValueError("Environment file must not be a symlink")
    if not path.exists():
        return {}
    if path.stat().st_mode & 0o077:
        raise ValueError("Restrict environment file permissions to 0600 first")
    result = {}
    for line in path.read_text().splitlines():
        if not line or line.lstrip().startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key):
            raise ValueError("Unsupported environment file syntax")
        if value.startswith("'"):
            if len(value) < 2 or not value.endswith("'"):
                raise ValueError("Unclosed quote in environment file")
            value = value[1:-1]
        elif value.startswith('"'):
            value = json.loads(value)
        result[key] = value
    return result


def image_reference(value, kind):
    if not re.fullmatch(
        re.escape(PREFIX + "-" + kind) + r"@sha256:[0-9a-f]{64}", value
    ):
        raise ValueError(
            f"Use the official {kind} OCI repository digest, not a tag/local image ID"
        )
    return value


def infrastructure_policy(addresses, networks, transport, project, extra):
    transport = ipaddress.ip_network(transport, strict=True)
    private = [
        ipaddress.ip_network(value)
        for value in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    ]
    if (
        transport.version != 4
        or not any(transport.subnet_of(value) for value in private)
        or transport.prefixlen < 16
        or transport.prefixlen > 28
    ):
        raise ValueError(
            "Choose an unused private IPv4 transport subnet, /16 through /28"
        )
    denied = {str(transport)}
    non_loopback = False
    for interface in addresses:
        for address in interface.get("addr_info", []):
            host = ipaddress.ip_address(address["local"])
            denied.add(str(ipaddress.ip_network(f"{host}/{host.max_prefixlen}")))
            if not host.is_loopback and not host.is_link_local:
                non_loopback = True
            attached = ipaddress.ip_network(
                f"{host}/{address['prefixlen']}", strict=False
            )
            if attached.version == transport.version and attached.overlaps(transport):
                # The existing Compose-owned transport is checked below; its
                # bridge address is expected during an idempotent re-run.
                owner = next(
                    (
                        network
                        for network in networks
                        if (network.get("Labels") or {}).get(
                            "com.docker.compose.project"
                        )
                        == project
                        and (network.get("Labels") or {}).get(
                            "com.docker.compose.network"
                        )
                        == "python-runner"
                        and any(
                            row.get("Subnet") == str(transport)
                            for row in (network.get("IPAM") or {}).get("Config") or []
                        )
                    ),
                    None,
                )
                if (
                    not owner
                    or interface.get("ifname") != "br-" + owner.get("Id", "")[:12]
                ):
                    raise ValueError("Transport subnet overlaps a host/VPN interface")
    if not non_loopback:
        raise ValueError("Host address inventory is incomplete")
    for network in networks:
        for row in (network.get("IPAM") or {}).get("Config") or []:
            if not row.get("Subnet"):
                continue
            subnet = ipaddress.ip_network(row["Subnet"])
            if subnet.prefixlen == 0:
                raise ValueError("Refusing an unbounded infrastructure network")
            owned = (network.get("Labels") or {}).get(
                "com.docker.compose.project"
            ) == project and (network.get("Labels") or {}).get(
                "com.docker.compose.network"
            ) == "python-runner"
            if (
                subnet.version == transport.version
                and subnet.overlaps(transport)
                and not (owned and subnet == transport)
            ):
                raise ValueError("Transport subnet overlaps an existing Docker network")
            denied.add(str(subnet))
    for value in extra:
        subnet = ipaddress.ip_network(value, strict=False)
        if subnet.prefixlen == 0:
            raise ValueError("Do not use a default route as an infrastructure CIDR")
        denied.add(str(subnet))
    return sorted(denied)


def verify_image(image, sha, version):
    row = json.loads(command("docker", "image", "inspect", image))[0]
    labels = row.get("Config", {}).get("Labels") or {}
    if (
        labels.get("org.opencontainers.image.source") != SOURCE
        or labels.get("org.opencontainers.image.revision") != sha
        or labels.get("org.opencontainers.image.version") != version
        or row.get("Architecture") != "amd64"
    ):
        raise ValueError(
            "Image source/revision/version/architecture does not match the approved release"
        )


def write_env(path, values):
    path.parent.mkdir(parents=True, exist_ok=True)
    content = "# Generated runner configuration. Contains a private credential; do not commit.\n"
    for key, value in values.items():
        if "\n" in value or "\r" in value or "'" in value:
            raise ValueError("Unsafe multiline/quote in runner configuration")
        content += f"{key}='{value}'\n"
    if path.exists() and path.read_text() == content:
        return False
    descriptor, temporary = tempfile.mkstemp(
        prefix=path.name + ".", suffix=".tmp", dir=path.parent
    )
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "w") as stream:
            stream.write(content)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--release-sha", required=True, help="Approved release's full Git commit SHA"
    )
    parser.add_argument(
        "--broker-image",
        required=True,
        type=lambda value: image_reference(value, "python-broker"),
    )
    parser.add_argument(
        "--job-image",
        required=True,
        type=lambda value: image_reference(value, "python-job"),
    )
    parser.add_argument("--app-env", type=Path, default=Path(".env"))
    parser.add_argument("--output", type=Path, default=Path(".env.python-runner"))
    parser.add_argument("--project-name", default="tierx")
    parser.add_argument(
        "--network-subnet",
        help="Unused broker transport CIDR; defaults to saved value or 172.30.254.0/24",
    )
    parser.add_argument(
        "--deny-cidr",
        action="append",
        default=[],
        help="Additional remote database/service/VPN infrastructure; repeatable",
    )
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.output.resolve() == args.app_env.resolve():
        raise ValueError("Runner output must not overwrite the application environment")
    if platform.system() != "Linux" or platform.machine() not in {"x86_64", "amd64"}:
        raise ValueError(
            "Runner setup requires a Linux x86-64 host, not Docker Desktop"
        )
    if not re.fullmatch(r"[0-9a-f]{40}", args.release_sha):
        raise ValueError("Use the complete approved Git release SHA")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", args.project_name):
        raise ValueError("Invalid Compose project name")
    app_env = read_env(args.app_env)
    version = app_env.get("TIERX_RELEASE", "")
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", version):
        raise ValueError("Run setup.mjs with an approved release first")
    saved = read_env(args.output)
    if set(saved) - RUNNER_KEYS:
        raise ValueError(
            "Runner env contains unexpected keys; review them rather than dropping settings"
        )
    socket = saved.get("TIERX_PYTHON_ROOTLESS_SOCKET", "/run/user/2101/docker.sock")
    cgroup = saved.get(
        "TIERX_PYTHON_CGROUP_PATH",
        "/sys/fs/cgroup/user.slice/user-2101.slice/user@2101.service",
    )
    state = saved.get("TIERX_PYTHON_STATE_DIR", "/var/lib/tierx-python-broker")
    if (
        socket != "/run/user/2101/docker.sock"
        or cgroup != "/sys/fs/cgroup/user.slice/user-2101.slice/user@2101.service"
    ):
        raise ValueError(
            "This example requires the dedicated UID 2101 socket and delegated cgroup"
        )
    if not Path(cgroup, "cgroup.controllers").exists():
        raise ValueError("Provision the dedicated delegated rootless daemon first")
    directory = Path(state)
    if not directory.is_absolute() or directory.is_symlink() or not directory.is_dir():
        raise ValueError("Create an absolute private broker state directory first")
    info = directory.stat()
    if info.st_uid != UID or info.st_gid != UID or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Broker state directory must be UID/GID 2101, mode 0700")
    context = command("docker", "context", "show")
    endpoint = command(
        "docker",
        "context",
        "inspect",
        context,
        "--format",
        "{{.Endpoints.docker.Host}}",
    )
    if os.environ.get("DOCKER_HOST") and not os.environ.get("DOCKER_CONTEXT"):
        endpoint = os.environ["DOCKER_HOST"]
    if not endpoint.startswith("unix:///") or endpoint == "unix://" + socket:
        raise ValueError(
            "Use the local application Docker daemon; remote/rootless contexts are not accepted here"
        )
    app_info = json.loads(command("docker", "info", "--format", "{{json .}}"))
    if app_info.get("OSType") != "linux" or any(
        "rootless" in item for item in app_info.get("SecurityOptions", [])
    ):
        raise ValueError(
            "The application daemon must be separate from the dedicated rootless runtime"
        )
    addresses = json.loads(command("ip", "-j", "addr", "show"))
    identities = command("docker", "network", "ls", "-q").split()
    networks = (
        json.loads(command("docker", "network", "inspect", *identities))
        if identities
        else []
    )
    transport = args.network_subnet or saved.get(
        "TIERX_PYTHON_NETWORK_SUBNET", "172.30.254.0/24"
    )
    prior_denied = json.loads(saved.get("TIERX_PYTHON_DENIED_NETWORKS", "[]"))
    denied = infrastructure_policy(
        addresses,
        networks,
        transport,
        args.project_name,
        [*prior_denied, *args.deny_cidr],
    )
    if not args.apply:
        print(
            json.dumps(
                {
                    "mode": "dry-run",
                    "actions": [
                        "verify/pull approved images",
                        "verify dedicated rootless runtime",
                        "preload job image",
                        "test actual limits",
                        "write private runner env",
                    ],
                    "denied_network_count": len(denied),
                }
            )
        )
        return
    for image in (args.broker_image, args.job_image):
        command("docker", "pull", image)
        verify_image(image, args.release_sha, version)

    def rootless(*arguments):
        return command(
            "docker",
            "run",
            "--rm",
            "--network=none",
            "--user=2101:2101",
            "--read-only",
            "--memory=256m",
            "--cpus=1",
            "--pids-limit=128",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--tmpfs=/tmp:rw,noexec,nosuid,size=16m",
            "-e",
            "DOCKER_HOST=unix:///run/python-docker.sock",
            "-e",
            "HOME=/tmp",
            "--mount",
            f"type=bind,src={socket},dst=/run/python-docker.sock",
            args.broker_image,
            "docker",
            *arguments,
        )

    runtime = json.loads(rootless("info", "--format", "{{json .}}"))
    security = runtime.get("SecurityOptions", [])
    if (
        runtime.get("ID") == app_info.get("ID")
        or runtime.get("CgroupVersion") != "2"
        or runtime.get("CgroupDriver") != "systemd"
        or not any("rootless" in item for item in security)
        or not any("seccomp" in item and "unconfined" not in item for item in security)
    ):
        raise ValueError(
            "Dedicated rootless/systemd/cgroup-v2/seccomp preflight failed"
        )
    rootless("pull", args.job_image)
    probe = "import pathlib,sys; assert sys.version_info[:2]==(3,12); p=pathlib.Path('/sys/fs/cgroup'); assert (p/'memory.max').read_text().strip()=='268435456'; assert (p/'pids.max').read_text().strip()=='64'; assert (p/'cpu.max').read_text().split()[0]!='max'; print('limits enforced')"
    if (
        rootless(
            "run",
            "--rm",
            "--network=none",
            "--read-only",
            "--user=65532:65532",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--memory=256m",
            "--memory-swap=256m",
            "--cpus=1",
            "--pids-limit=64",
            args.job_image,
            "python",
            "-I",
            "-c",
            probe,
        )
        != "limits enforced"
    ):
        raise ValueError("Actual resource enforcement probe failed")
    token = saved.get("TIERX_PYTHON_BROKER_TOKEN") or secrets.token_urlsafe(48)
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,512}", token):
        raise ValueError(
            "Existing token is invalid; review an explicit rotation rather than replacing it silently"
        )
    values = {
        "TIERX_PYTHON_BROKER_IMAGE": args.broker_image,
        "TIERX_PYTHON_IMAGE": args.job_image,
        "TIERX_PYTHON_BROKER_TOKEN": token,
        "TIERX_PYTHON_ROOTLESS_SOCKET": socket,
        "TIERX_PYTHON_CGROUP_PATH": cgroup,
        "TIERX_PYTHON_STATE_DIR": state,
        "TIERX_PYTHON_NETWORK_SUBNET": str(ipaddress.ip_network(transport)),
        "TIERX_PYTHON_DENIED_NETWORKS": json.dumps(denied, separators=(",", ":")),
    }
    changed = write_env(args.output, values)
    print(
        json.dumps(
            {
                "mode": "apply",
                "env_changed": changed,
                "token": "retained"
                if saved.get("TIERX_PYTHON_BROKER_TOKEN")
                else "generated",
                "images": "verified and preloaded",
                "limits": "enforced",
                "next": "start Compose with both env files and the runner overlay",
            }
        )
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error)) from None
