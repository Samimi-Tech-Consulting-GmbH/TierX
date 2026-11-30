"""Offline tests for the copyable runner preparation and smoke examples."""

import hashlib
import io
import importlib.util
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]
RUNNER = ROOT / "examples/usage/python-runner"


def module(name, file):
    specification = importlib.util.spec_from_file_location(name, RUNNER / file)
    result = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(result)
    return result


prepare = module("runner_prepare", "prepare.py")
host = module("runner_host", "check-host.py")
sender = module("runner_sender", "send-example.py")


class RunnerExampleTests(unittest.TestCase):
    def test_preparation_preloads_separate_runtime_and_retains_private_token(self):
        broker = prepare.PREFIX + "-python-broker@sha256:" + "a" * 64
        job = prepare.PREFIX + "-python-job@sha256:" + "b" * 64
        calls = []

        def docker(*args):
            calls.append(args)
            if args == ("docker", "context", "show"):
                return "default"
            if args[:3] == ("docker", "context", "inspect"):
                return "unix:///var/run/docker.sock"
            if args[:2] == ("docker", "info"):
                return json.dumps(
                    {
                        "ID": "application",
                        "OSType": "linux",
                        "SecurityOptions": ["name=seccomp,profile=builtin"],
                    }
                )
            if args[:2] == ("ip", "-j"):
                return json.dumps(
                    [
                        {
                            "ifname": "eth0",
                            "addr_info": [{"local": "192.0.2.2", "prefixlen": 24}],
                        }
                    ]
                )
            if args[:3] == ("docker", "network", "ls"):
                return "bridge-id"
            if args[:3] == ("docker", "network", "inspect"):
                return json.dumps(
                    [
                        {
                            "Labels": None,
                            "IPAM": {"Config": [{"Subnet": "172.18.0.0/16"}]},
                        }
                    ]
                )
            if args[:2] == ("docker", "pull"):
                return "pulled"
            if args[:3] == ("docker", "image", "inspect"):
                return json.dumps(
                    [
                        {
                            "Architecture": "amd64",
                            "Config": {
                                "Labels": {
                                    "org.opencontainers.image.source": prepare.SOURCE,
                                    "org.opencontainers.image.revision": "c" * 40,
                                    "org.opencontainers.image.version": "1.2.3",
                                }
                            },
                        }
                    ]
                )
            if args[:2] == ("docker", "run"):
                runtime_args = args[args.index(broker) + 2 :]
                if runtime_args[0] == "info":
                    return json.dumps(
                        {
                            "ID": "dedicated",
                            "CgroupVersion": "2",
                            "CgroupDriver": "systemd",
                            "SecurityOptions": [
                                "name=rootless",
                                "name=seccomp,profile=builtin",
                            ],
                        }
                    )
                if runtime_args[0] == "pull":
                    self.assertEqual(runtime_args[1], job)
                    return "pulled"
                if runtime_args[0] == "run":
                    self.assertIn("--pids-limit=64", runtime_args)
                    self.assertIn("--memory-swap=256m", runtime_args)
                    return "limits enforced"
            raise AssertionError("Unexpected preparation command")

        original_stat, original_exists = Path.stat, Path.exists

        def filesystem_stat(path, *args, **kwargs):
            if str(path) == "/var/lib/tierx-python-broker":
                return SimpleNamespace(
                    st_uid=2101, st_gid=2101, st_mode=stat.S_IFDIR | 0o700
                )
            return original_stat(path, *args, **kwargs)

        def filesystem_exists(path):
            if str(path).endswith("user@2101.service/cgroup.controllers"):
                return True
            return original_exists(path)

        with tempfile.TemporaryDirectory() as directory:
            app, output = (
                Path(directory) / ".env",
                Path(directory) / ".env.python-runner",
            )
            app.write_text("TIERX_RELEASE=1.2.3\n")
            app.chmod(0o600)
            args = [
                "prepare.py",
                "--release-sha",
                "c" * 40,
                "--broker-image",
                broker,
                "--job-image",
                job,
                "--app-env",
                str(app),
                "--output",
                str(output),
                "--apply",
            ]
            captured = io.StringIO()
            with (
                patch.object(prepare.platform, "system", return_value="Linux"),
                patch.object(prepare.platform, "machine", return_value="x86_64"),
                patch.object(prepare, "command", side_effect=docker),
                patch.object(sys, "argv", args),
                patch.object(Path, "stat", filesystem_stat),
                patch.object(Path, "exists", filesystem_exists),
                redirect_stdout(captured),
            ):
                with patch.object(sys, "argv", args[:-1]):
                    prepare.main()
                self.assertFalse(output.exists())
                self.assertFalse(
                    any(
                        call[:2] in {("docker", "run"), ("docker", "pull")}
                        for call in calls
                    )
                )
                prepare.main()
                first = output.read_bytes()
                token = prepare.read_env(output)["TIERX_PYTHON_BROKER_TOKEN"]
                prepare.main()
                self.assertEqual(output.read_bytes(), first)
            self.assertNotIn(token, captured.getvalue())
            self.assertNotIn(token, repr(calls))
            self.assertIn('"env_changed": false', captured.getvalue())
            self.assertEqual(app.read_text(), "TIERX_RELEASE=1.2.3\n")
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)

    def test_preparation_never_overwrites_application_env(self):
        args = [
            "prepare.py",
            "--release-sha",
            "a" * 40,
            "--broker-image",
            prepare.PREFIX + "-python-broker@sha256:" + "b" * 64,
            "--job-image",
            prepare.PREFIX + "-python-job@sha256:" + "c" * 64,
            "--app-env",
            "same.env",
            "--output",
            "same.env",
        ]
        with (
            patch.object(sys, "argv", args),
            self.assertRaisesRegex(ValueError, "must not overwrite"),
        ):
            prepare.main()

    def test_only_approved_repository_digests_are_accepted(self):
        image = prepare.PREFIX + "-python-job@sha256:" + "a" * 64
        self.assertEqual(prepare.image_reference(image, "python-job"), image)
        for value in (
            image.replace("python-job", "python-broker"),
            image.replace("@sha256:", ":"),
            "sha256:" + "a" * 64,
            "example.invalid/job@sha256:" + "a" * 64,
            prepare.PREFIX + "-python-job:latest",
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                prepare.image_reference(value, "python-job")

    def test_image_labels_and_architecture_must_match_release(self):
        row = {
            "Architecture": "amd64",
            "Config": {
                "Labels": {
                    "org.opencontainers.image.source": prepare.SOURCE,
                    "org.opencontainers.image.revision": "a" * 40,
                    "org.opencontainers.image.version": "1.2.3",
                }
            },
        }
        with patch.object(prepare, "command", return_value=json.dumps([row])):
            prepare.verify_image("approved", "a" * 40, "1.2.3")
            with self.assertRaises(ValueError):
                prepare.verify_image("approved", "b" * 40, "1.2.3")
        row["Architecture"] = "arm64"
        with (
            patch.object(prepare, "command", return_value=json.dumps([row])),
            self.assertRaises(ValueError),
        ):
            prepare.verify_image("approved", "a" * 40, "1.2.3")

    def test_environment_is_private_atomic_and_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / ".env.python-runner"
            values = {
                "TIERX_PYTHON_BROKER_TOKEN": "synthetic-" + "a" * 48,
                "TIERX_PYTHON_DENIED_NETWORKS": '["192.0.2.1/32"]',
            }
            self.assertTrue(prepare.write_env(path, values))
            identity = path.stat().st_ino
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(prepare.read_env(path), values)
            self.assertFalse(prepare.write_env(path, values))
            self.assertEqual(path.stat().st_ino, identity)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                prepare.read_env(path)
            alias = Path(directory) / "alias"
            alias.symlink_to(path)
            with self.assertRaises(ValueError):
                prepare.read_env(alias)
            path.chmod(0o600)
            path.write_text("TIERX_PYTHON_BROKER_TOKEN='\n")
            with self.assertRaisesRegex(ValueError, "Unclosed quote"):
                prepare.read_env(path)

    def test_denylist_covers_host_docker_transport_and_extra_infrastructure(self):
        addresses = [
            {
                "ifname": "eth0",
                "addr_info": [
                    {"local": "192.0.2.2", "prefixlen": 24},
                    {"local": "2001:db8::2", "prefixlen": 64},
                ],
            }
        ]
        networks = [{"IPAM": {"Config": [{"Subnet": "172.18.0.0/16"}]}}]
        result = prepare.infrastructure_policy(
            addresses, networks, "172.30.254.0/24", "tierx", ["10.50.0.0/16"]
        )
        self.assertEqual(
            set(result),
            {
                "192.0.2.2/32",
                "2001:db8::2/128",
                "172.18.0.0/16",
                "172.30.254.0/24",
                "10.50.0.0/16",
            },
        )
        for transport in (
            "192.0.2.0/24",
            "0.0.0.0/0",
            "2001:db8::/64",
            "172.18.0.0/24",
        ):
            with self.subTest(transport=transport), self.assertRaises(ValueError):
                prepare.infrastructure_policy(
                    addresses, networks, transport, "tierx", []
                )
        with self.assertRaises(ValueError):
            prepare.infrastructure_policy([], [], "172.30.254.0/24", "tierx", [])
        with self.assertRaises(ValueError):
            prepare.infrastructure_policy(
                addresses, networks, "172.30.254.0/24", "tierx", ["::/0"]
            )

    def test_transport_overlap_with_host_or_foreign_project_fails(self):
        addresses = [
            {"ifname": "vpn0", "addr_info": [{"local": "172.30.0.1", "prefixlen": 16}]}
        ]
        with self.assertRaises(ValueError):
            prepare.infrastructure_policy(addresses, [], "172.30.254.0/24", "tierx", [])
        network = {
            "Id": "a" * 64,
            "Labels": {
                "com.docker.compose.project": "tierx",
                "com.docker.compose.network": "python-runner",
            },
            "IPAM": {"Config": [{"Subnet": "172.30.254.0/24"}]},
        }
        addresses = [
            {
                "ifname": "br-" + "a" * 12,
                "addr_info": [{"local": "172.30.254.1", "prefixlen": 24}],
            }
        ]
        prepare.infrastructure_policy(
            addresses, [network], "172.30.254.0/24", "tierx", []
        )
        with self.assertRaises(ValueError):
            prepare.infrastructure_policy(
                addresses, [network], "172.30.254.0/24", "another", []
            )

    def test_subordinate_ids_require_sufficient_nonoverlapping_ranges(self):
        host.check_ranges(
            "other:100000:65536\ntierx-python:200000:65536\n", "tierx-python"
        )
        for text in (
            "other:100000:65536",
            "tierx-python:200000:10",
            "other:220000:65536\ntierx-python:200000:65536",
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                host.check_ranges(text, "tierx-python")

    def test_sender_only_accepts_fixed_https_or_loopback_workflow_urls(self):
        path = "/api/v2/workflows/example/tenants/synthetic/ingest"
        for origin in (
            "https://tierx.example",
            "http://localhost:8080",
            "http://127.0.0.1:8080",
            "http://[::1]:8080",
        ):
            self.assertEqual(sender.target(origin + path), origin + path)
        for value in (
            "http://tierx.example" + path,
            "https://user:secret@tierx.example" + path,
            "https://tierx.example" + path + "?token=private",
            "https://tierx.example" + path + "#fragment",
            "https://tierx.example/api/v1/alerts/ingest",
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                sender.target(value)
        with self.assertRaises(HTTPError):
            sender.NoRedirects().redirect_request(
                type("Request", (), {"full_url": "https://tierx.example"})(),
                None,
                302,
                "redirect",
                {},
                "https://elsewhere.example",
            )

    def test_fixture_is_immutable_and_only_declared_fields_are_refreshed(self):
        path = RUNNER / "example-alert.json"
        before = hashlib.sha256(path.read_bytes()).hexdigest()
        original = json.loads(path.read_text())
        first, second = sender.payload(), sender.payload()
        self.assertNotEqual(first["event_id"], second["event_id"])
        self.assertEqual(
            {key for key in original if original[key] != first[key]},
            {"time", "event_id"},
        )
        self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), before)

    def test_synthetic_workflow_and_tool_match_runtime_contract(self):
        sys.path.insert(0, str(ROOT / "kb_shared"))
        try:
            from tierx_workflows.definitions import validate_definition
            from tierx_workflows.python_tools import (
                validate_definition as validate_tool,
            )

            graph = validate_definition(
                "workflow", json.loads((RUNNER / "example-workflow.json").read_text())
            )
            self.assertEqual(
                graph["nodes"][2]["config"]["python_tool_code"],
                "example-isolation-probe",
            )
            validate_tool(
                {
                    "code": "example-isolation-probe",
                    "name": "Synthetic probe",
                    "description": "Synthetic only",
                    "source": (RUNNER / "example-tool.py").read_text(),
                    "tenant_ids": ["synthetic"],
                    "enabled": True,
                    "output_mode": "json",
                    "output_schema": {"type": "object"},
                    "timeout_seconds": 10,
                    "destinations": [],
                }
            )
            self.assertFalse(
                any(
                    node["type"] in {"llm", "agent", "notify_jira"}
                    for node in graph["nodes"]
                )
            )
        finally:
            sys.path.pop(0)


if __name__ == "__main__":
    unittest.main()
