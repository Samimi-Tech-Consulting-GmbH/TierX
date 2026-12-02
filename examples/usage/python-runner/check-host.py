#!/usr/bin/env python3
"""Read-only Linux account/sub-ID/delegation checks for the fixed example UID."""

import argparse
import grp
from pathlib import Path
import platform
import pwd
import stat


def check_ranges(text, user):
    rows = []
    for line in text.splitlines():
        if not line.strip():
            continue
        name, start, count = line.split(":")
        start, count = int(start), int(count)
        if start < 1 or count < 1:
            raise ValueError("Invalid subordinate ID allocation")
        rows.append((name, start, start + count))
    owned = [(start, end) for name, start, end in rows if name == user]
    if not any(end - start >= 65536 for start, end in owned):
        raise ValueError(
            "Dedicated account needs a non-overlapping subordinate range of at least 65536 IDs"
        )
    for start, end in owned:
        if any(
            name != user and first < end and start < last for name, first, last in rows
        ):
            raise ValueError(
                "Dedicated subordinate IDs overlap another account; stop and resolve allocation"
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--runtime",
        action="store_true",
        help="Also check the started daemon socket/delegation",
    )
    args = parser.parse_args()
    if (
        platform.system() != "Linux"
        or not Path("/sys/fs/cgroup/cgroup.controllers").exists()
    ):
        raise ValueError("A Linux host with unified cgroup v2 is required")
    user = pwd.getpwnam("tierx-python")
    if (
        user.pw_uid != 2101
        or user.pw_gid != 2101
        or user.pw_dir != "/home/tierx-python"
    ):
        raise ValueError(
            "The example requires a dedicated tierx-python UID/GID 2101; do not take over another account"
        )
    memberships = {
        group.gr_name
        for group in grp.getgrall()
        if "tierx-python" in group.gr_mem or group.gr_gid == user.pw_gid
    }
    if memberships & {"docker", "sudo", "wheel"}:
        raise ValueError("The dedicated account must not belong to Docker/admin groups")
    for file in ("/etc/subuid", "/etc/subgid"):
        check_ranges(Path(file).read_text(), "tierx-python")
    if args.runtime:
        socket = Path("/run/user/2101/docker.sock").stat()
        if not stat.S_ISSOCK(socket.st_mode) or socket.st_uid != 2101:
            raise ValueError(
                "Dedicated rootless socket is missing or has an unexpected owner"
            )
        controllers = (
            Path(
                "/sys/fs/cgroup/user.slice/user-2101.slice/user@2101.service/cgroup.controllers"
            )
            .read_text()
            .split()
        )
        if not {"cpu", "memory", "pids"} <= set(controllers):
            raise ValueError(
                "CPU/memory/PID controllers are not delegated to the dedicated user"
            )
    print(
        "PASS: dedicated account, non-overlapping subordinate IDs and host prerequisites"
        + ("; runtime socket/delegation present" if args.runtime else "")
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError) as error:
        raise SystemExit(str(error)) from None
