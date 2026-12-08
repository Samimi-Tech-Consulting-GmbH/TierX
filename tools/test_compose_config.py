import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("docker"), "Docker Compose is required")
class ComposeConfigurationTests(unittest.TestCase):
    def runner_stack(self, *files):
        env = {key: value for key, value in os.environ.items() if key in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT")}
        env.update({
            "TIERX_RELEASE": "0.0.0", "TIERX_MONGO_ROOT_USER": "synthetic", "TIERX_MONGO_ROOT_PASSWORD": "synthetic",
            "TIERX_JWT_SECRET_KEY": "synthetic", "TIERX_WEBHOOK_SECRET_ENCRYPTION_KEY": "synthetic",
            "TIERX_PLATFORM_ADMIN_EMAIL": "admin@example.test", "TIERX_PLATFORM_ADMIN_PASSWORD": "synthetic",
            "TIERX_PYTHON_BROKER_IMAGE": "ghcr.io/samimi-tech-consulting-gmbh/tierx-python-broker@sha256:" + "a" * 64,
            "TIERX_PYTHON_IMAGE": "ghcr.io/samimi-tech-consulting-gmbh/tierx-python-job@sha256:" + "b" * 64,
            "TIERX_PYTHON_BROKER_TOKEN": "synthetic-configuration-test-not-a-runtime-secret",
            "TIERX_PYTHON_ROOTLESS_SOCKET": "/run/user/2101/docker.sock",
            "TIERX_PYTHON_CGROUP_PATH": "/sys/fs/cgroup/user.slice/user-2101.slice/user@2101.service",
            "TIERX_PYTHON_STATE_DIR": "/var/lib/tierx-python-broker",
            "TIERX_PYTHON_NETWORK_SUBNET": "172.30.254.0/24",
            "TIERX_PYTHON_DENIED_NETWORKS": '["192.0.2.1/32","172.30.254.0/24"]',
        })
        arguments = ["docker", "compose", "--env-file", "/dev/null"]
        for file in files:
            arguments.extend(["-f", file])
        return json.loads(subprocess.check_output([*arguments, "config", "--format", "json"], cwd=ROOT, env=env, text=True))

    def test_runner_overlays_preserve_topology_and_security(self):
        cases = [
            (("compose.yaml", "compose.python-runner.yaml"), {"default", "python-runner"}),
            (("examples/usage/compose.all-in-one.yaml", "examples/usage/compose.python-runner.yaml"), {"private", "outbound", "python-runner"}),
            (("examples/usage/compose.external-ollama.yaml", "examples/usage/compose.python-runner.yaml"), {"private", "outbound", "python-runner"}),
        ]
        for files, networks in cases:
            with self.subTest(files=files):
                config = self.runner_stack(*files)
                services = config["services"]
                broker = services["python-broker"]
                self.assertEqual(broker["tmpfs"], ["/tmp:rw,noexec,nosuid,size=16m"])
                self.assertFalse(broker.get("ports"))
                self.assertEqual(set(broker["networks"]), {"python-runner"})
                self.assertTrue(broker["read_only"])
                self.assertEqual(broker["cap_drop"], ["ALL"])
                self.assertEqual(broker["security_opt"], ["no-new-privileges:true"])
                self.assertEqual(broker["user"], "2101:2101")
                self.assertEqual(int(broker["mem_limit"]), 268435456)
                self.assertEqual(int(broker["pids_limit"]), 128)
                self.assertEqual(float(broker["cpus"]), 1)
                self.assertEqual(len(broker["volumes"]), 3)
                for volume in broker["volumes"]:
                    self.assertFalse(volume["bind"]["create_host_path"])
                    self.assertNotEqual(volume["source"], "/var/run/docker.sock")
                self.assertTrue(config["networks"]["python-runner"]["internal"])
                self.assertEqual(config["networks"]["python-runner"]["ipam"]["config"][0]["subnet"], "172.30.254.0/24")
                for name in ("backend", "pipeline"):
                    self.assertEqual(set(services[name]["networks"]), networks)
                    self.assertEqual(services[name]["depends_on"]["python-broker"]["condition"], "service_healthy")
                    self.assertEqual(services[name]["environment"]["TIERX_PYTHON_BROKER_URL"], "http://python-broker:8095")
                    self.assertIn("mongodb:27017", services[name]["environment"].get("TIERX_MONGO_URL", services[name]["environment"].get("MONGO_URL", "")))
                members = {name for name, service in services.items() if "python-runner" in service.get("networks", {})}
                self.assertEqual(members, {"backend", "pipeline", "python-broker"})
                for name, service in services.items():
                    if name not in members:
                        self.assertNotIn("TIERX_PYTHON_BROKER_TOKEN", service.get("environment", {}))

    def test_local_provider_access_is_explicit_and_preserves_app_environment(self):
        config = self.runner_stack("examples/usage/compose.all-in-one.yaml", "examples/usage/compose.example-provider-access.yaml")
        for name in ("backend", "pipeline"):
            self.assertEqual(config["services"][name]["environment"]["TIERX_V2_LOCAL_CONNECTOR_ORIGINS"], "http://context-provider:8090")
            self.assertIn("mongodb:27017", config["services"][name]["environment"]["TIERX_MONGO_URL"])
        self.assertNotIn("TIERX_V2_LOCAL_CONNECTOR_ORIGINS", config["services"]["ingestion-proxy"]["environment"])
        env = {**os.environ, "EXAMPLE_PROVIDER_TOKEN": "synthetic-provider-configuration-token", "EXAMPLE_TIERX_NETWORK": "tierx_outbound"}
        provider = json.loads(subprocess.check_output([
            "docker", "compose", "--env-file", "/dev/null", "-f", "examples/workflow-providers/compose.yaml",
            "-f", "examples/workflow-providers/compose.application-network.yaml", "config", "--format", "json",
        ], cwd=ROOT, env=env, text=True))
        self.assertEqual(provider["networks"]["application"]["name"], "tierx_outbound")
        self.assertTrue(provider["networks"]["application"]["external"])
        self.assertEqual(set(provider["services"]["context-provider"]["networks"]), {"application"})

    def render(self, prefix):
        values = {
            "MONGO_ROOT_USER": "test-user", "MONGO_ROOT_PASSWORD": "test-password",
            "JWT_SECRET_KEY": "test-signing-key", "PLATFORM_ADMIN_EMAIL": "admin@example.test",
            "PLATFORM_ADMIN_PASSWORD": "test-admin-password", "LLM_ANALYSIS_ENABLED": "true",
            "KAFKA_BOOTSTRAP_SERVERS": "test-kafka:9092", "APP_RELEASE_VERSION": "0.2.0",
            "APP_RELEASE_SHA": "a" * 40, "OLLAMA_MODEL": "test-model",
            "OLLAMA_URL": "http://configured-ollama:11434",
        }
        env = {key: value for key, value in os.environ.items()
               if key in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT")}
        env.update({prefix + key: value for key, value in values.items()})
        env["TIERX_SOURCE_REPOSITORY"] = "https://github.com/example/tierx"
        env["NEXT_PUBLIC_TIERX_API_URL"] = ""
        output = subprocess.check_output(
            ["docker", "compose", "--env-file", "/dev/null", "-f", "compose.yaml", "config", "--format", "json"],
            cwd=ROOT, env=env, text=True,
        )
        return json.loads(output)["services"]

    def test_supported_environment_families_reach_containers(self):
        for prefix in ("TIERX_", ""):
            with self.subTest(prefix=prefix):
                services = self.render(prefix)
                self.assertEqual(services["mongodb"]["environment"]["MONGO_INITDB_ROOT_USERNAME"], "test-user")
                self.assertEqual(services["backend"]["environment"]["JWT_SECRET_KEY"], "test-signing-key")
                self.assertEqual(services["pipeline"]["environment"]["LLM_ANALYSIS_ENABLED"], "true")
                self.assertEqual(services["init"]["environment"]["OLLAMA_MODEL"], "test-model")
                self.assertEqual(services["kb-semantic"]["environment"]["OLLAMA_URL"], "http://configured-ollama:11434")
                for service in ("qdrant", "kb-semantic"):
                    self.assertEqual(services[service]["logging"]["options"], {"max-size": "10m", "max-file": "3"})
                self.assertEqual(services["ingestion-proxy"]["environment"]["KAFKA_BOOTSTRAP_SERVERS"], "test-kafka:9092")

    def test_frontend_release_values_are_build_arguments(self):
        args = self.render("TIERX_")["frontend"]["build"]["args"]
        self.assertEqual(args["NEXT_PUBLIC_TIERX_API_URL"], "")
        self.assertEqual(args["NEXT_PUBLIC_TIERX_RELEASE_VERSION"], "0.2.0")
        self.assertEqual(args["NEXT_PUBLIC_TIERX_RELEASE_SHA"], "a" * 40)
        self.assertEqual(args["NEXT_PUBLIC_TIERX_SOURCE_REPOSITORY"], "https://github.com/example/tierx")
