"""Explicit native/JSON-emulated protocols; no provider/model fallbacks."""

import json
import ipaddress
import socket
from urllib.parse import urlsplit, urlunsplit
import httpx
from jsonschema import Draft202012Validator


class ModelError(ValueError):
    pass


OFFICIAL_ENDPOINTS = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
}
PROVIDERS = frozenset({"ollama", "openai_compatible", "vllm", *OFFICIAL_ENDPOINTS})


def endpoint_identity(profile):
    return profile["provider"], profile["base_url"].rstrip("/")


def validate_endpoint(profile):
    provider, url = endpoint_identity(profile)
    if provider not in PROVIDERS:
        raise ModelError("MODEL_PROVIDER_UNSUPPORTED")
    try:
        parts = urlsplit(url)
        if (
            parts.scheme not in {"https", "http"}
            or not parts.hostname
            or parts.username is not None
            or parts.password is not None
            or parts.query
            or parts.fragment
            or any(c.isspace() for c in url)
            or "\\" in url
            or parts.port == 0
        ):
            raise ValueError
    except ValueError:
        raise ModelError("MODEL_ENDPOINT_INVALID") from None
    if provider in OFFICIAL_ENDPOINTS and url != OFFICIAL_ENDPOINTS[provider]:
        raise ModelError("MODEL_ENDPOINT_INVALID")
    if provider == "ollama" and parts.path:
        raise ModelError("MODEL_ENDPOINT_INVALID")
    if provider == "vllm" and (
        not parts.path.endswith("/v1")
        or any(segment in {".", ".."} for segment in parts.path.split("/"))
        or "%" in parts.path
    ):
        raise ModelError("MODEL_ENDPOINT_INVALID")
    return parts


def require_approval(profile, current):
    if endpoint_identity(profile) != endpoint_identity(current):
        raise ModelError("MODEL_DESTINATION_CHANGED")
    if urlsplit(profile["base_url"]).scheme == "https" and not (
        profile.get("allow_external_data") and current.get("allow_external_data")
    ):
        raise ModelError("MODEL_EXTERNAL_DATA_NOT_APPROVED")


def private_vllm_endpoint(parts):
    """Resolve and pin HTTP connections to an approved private address."""
    try:
        addresses = socket.getaddrinfo(
            parts.hostname, parts.port or 80, type=socket.SOCK_STREAM
        )
        ips = sorted({ipaddress.ip_address(row[4][0]) for row in addresses}, key=str)
    except (OSError, ValueError):
        raise ModelError("MODEL_ENDPOINT_UNAVAILABLE") from None
    networks = tuple(
        map(
            ipaddress.ip_network,
            ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"),
        )
    )
    if not ips or any(
        not (ip.is_loopback or any(ip in net for net in networks)) for ip in ips
    ):
        raise ModelError("MODEL_ENDPOINT_NOT_PRIVATE")
    host = f"[{ips[0]}]" if ips[0].version == 6 else str(ips[0])
    return urlunsplit(("http", f"{host}:{parts.port or 80}", parts.path, "", ""))


def anthropic_messages(messages):
    system, turns = [], []
    for msg in messages:
        role = msg["role"]
        if role == "system":
            system.append(msg["content"])
            continue
        if role == "tool":
            role = "user"
            blocks = [
                {
                    "type": "tool_result",
                    "tool_use_id": msg["tool_call_id"],
                    "content": msg["content"],
                }
            ]
        else:
            blocks = (
                [{"type": "text", "text": msg["content"]}] if msg.get("content") else []
            )
            if role == "assistant":
                blocks.extend(
                    {
                        "type": "tool_use",
                        "id": call["id"],
                        "name": call["function"]["name"],
                        "input": json.loads(call["function"]["arguments"]),
                    }
                    for call in msg.get("tool_calls", [])
                )
        if blocks:
            if turns and turns[-1]["role"] == role:
                turns[-1]["content"].extend(blocks)
            else:
                turns.append({"role": role, "content": blocks})
    return "\n\n".join(system), turns


def anthropic_schema(schema):
    """Project unsupported wire constraints; TierX still validates the original."""
    bounds = {
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "multipleOf",
        "minLength",
        "maxLength",
        "minItems",
        "maxItems",
    }
    result = {}
    for key, value in schema.items():
        if key in bounds:
            continue
        if key in {"properties", "$defs", "definitions"}:
            value = {name: anthropic_schema(child) for name, child in value.items()}
        elif key in {"items", "additionalProperties"} and isinstance(value, dict):
            value = anthropic_schema(value)
        elif key in {"anyOf", "oneOf", "allOf", "prefixItems"}:
            value = [anthropic_schema(child) for child in value]
        result[key] = value
    return result


EMULATION_ENVELOPE = {
    "type": "object",
    "properties": {"payload": {"type": "string"}},
    "required": ["payload"],
    "additionalProperties": False,
}
EMULATION_INSTRUCTION = (
    "Encode the protocol object as a JSON string in the single payload field."
)


def decode_emulation(profile, value):
    if profile.get("provider") not in OFFICIAL_ENDPOINTS:
        return value
    try:
        decoded = json.loads(value["payload"])
        if not isinstance(decoded, dict):
            raise TypeError
        return decoded
    except (ValueError, KeyError, TypeError):
        raise ModelError("MODEL_TOOL_PROTOCOL_INVALID") from None


def validate_output(value, schema):
    Draft202012Validator.check_schema(schema)
    if not Draft202012Validator(schema).is_valid(value):
        raise ModelError("MODEL_OUTPUT_INVALID")
    return value


async def infer(profile, messages, *, api_key=None, schema=None, tools=None):
    provider = profile["provider"]
    parts = validate_endpoint(profile)
    if provider in {*OFFICIAL_ENDPOINTS, "vllm"}:
        require_approval(profile, profile)
    if provider in OFFICIAL_ENDPOINTS and not api_key:
        raise ModelError("MODEL_CREDENTIAL_REQUIRED")
    base = profile["base_url"].rstrip("/")
    payload = {"model": profile["model"], "messages": messages, "stream": False}
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    if provider == "ollama":
        payload["options"] = {
            "temperature": profile.get("temperature", 0),
            "num_predict": profile.get("max_tokens", 2048),
            "num_ctx": profile.get("context_tokens", 2048),
            "num_batch": 32,
        }
        if schema:
            payload["format"] = schema
        if tools:
            payload["tools"] = tools
        path = "/api/chat" if tools else "/api/generate"
        if not tools:
            payload.pop("messages")
            payload["prompt"] = "\n\n".join(
                f"{m['role'].upper()}:\n{m.get('content', '')}" for m in messages
            )
    elif provider == "anthropic":
        path = "/messages"
        headers = {"x-api-key": api_key, "anthropic-version": "2026-10-21"}
        try:
            system, turns = anthropic_messages(messages)
        except (ValueError, KeyError, TypeError):
            raise ModelError("MODEL_TOOL_HISTORY_INVALID") from None
        payload.update(messages=turns, max_tokens=profile.get("max_tokens", 2048))
        if system:
            payload["system"] = system
        if schema:
            payload["output_config"] = {
                "format": {"type": "json_schema", "schema": anthropic_schema(schema)}
            }
        if tools:
            payload["tools"] = [
                {
                    "name": tool["function"]["name"],
                    "description": tool["function"].get("description", ""),
                    "input_schema": tool["function"]["parameters"],
                }
                for tool in tools
            ]
    else:
        path = "/chat/completions"
        if provider == "openai":
            payload["max_completion_tokens"] = profile.get("max_tokens", 2048)
            payload["store"] = False
        else:
            payload.update(
                temperature=profile.get("temperature", 0),
                max_tokens=profile.get("max_tokens", 2048),
            )
        if schema:
            payload["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": "tierx_output",
                    "strict": True,
                    "schema": schema,
                },
            }
        if tools:
            payload["tools"] = tools
    try:
        if provider == "vllm" and parts.scheme == "http":
            import asyncio

            base = await asyncio.to_thread(private_vllm_endpoint, parts)
            headers["Host"] = parts.netloc
        async with httpx.AsyncClient(
            timeout=profile.get("timeout_seconds", 120),
            follow_redirects=False,
            trust_env=False,
        ) as client:
            async with client.stream(
                "POST",
                base + path,
                json=payload,
                headers=headers,
            ) as response:
                if response.status_code != 200:
                    raise ModelError(
                        {
                            400: "MODEL_REQUEST_UNSUPPORTED",
                            401: "MODEL_AUTH_FAILED",
                            403: "MODEL_AUTH_FAILED",
                            404: "MODEL_ENDPOINT_OR_MODEL_NOT_FOUND",
                            422: "MODEL_REQUEST_UNSUPPORTED",
                            429: "MODEL_RATE_LIMITED",
                        }.get(response.status_code, "MODEL_HTTP_FAILURE")
                    )
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 512 * 1024:
                        raise ModelError("MODEL_RESPONSE_TOO_LARGE")
        data = json.loads(raw)
        if provider == "ollama":
            if data.get("done_reason") == "length":
                raise ModelError("MODEL_OUTPUT_TRUNCATED")
            message = (
                data["message"]
                if tools
                else {"role": "assistant", "content": data["response"]}
            )
        elif provider == "anthropic":
            if data.get("stop_reason") == "refusal":
                raise ModelError("MODEL_REFUSED")
            if data.get("stop_reason") == "max_tokens":
                raise ModelError("MODEL_OUTPUT_TRUNCATED")
            blocks = data["content"]
            message = {
                "role": "assistant",
                "content": "".join(b["text"] for b in blocks if b["type"] == "text"),
            }
            if any(b["type"] == "tool_use" for b in blocks):
                message["tool_calls"] = [
                    {
                        "type": "function",
                        "id": b["id"],
                        "function": {
                            "name": b["name"],
                            "arguments": json.dumps(b["input"]),
                        },
                    }
                    for b in blocks
                    if b["type"] == "tool_use"
                ]
        else:
            choice = data["choices"][0]
            message = choice["message"]
            if (
                message.get("refusal")
                or choice.get("finish_reason") == "content_filter"
            ):
                raise ModelError("MODEL_REFUSED")
            if choice.get("finish_reason") == "length":
                raise ModelError("MODEL_OUTPUT_TRUNCATED")
        # Persist only the internal transcript fields needed for deterministic replay.
        message = {
            k: message[k] for k in ("role", "content", "tool_calls") if k in message
        }
        if not tools and message.get("tool_calls"):
            raise ModelError("MODEL_UNEXPECTED_TOOL_CALL")
        if tools and message.get("tool_calls"):
            calls = []
            for call in message["tool_calls"]:
                function = call["function"]
                args = function["arguments"]
                if provider in {*OFFICIAL_ENDPOINTS, "vllm"} and not call.get("id"):
                    raise ModelError("MODEL_TOOL_CALL_INVALID")
                calls.append(
                    {
                        "name": function["name"],
                        "arguments": (
                            json.loads(args) if isinstance(args, str) else args
                        ),
                        "id": call.get("id"),
                    }
                )
            return {"kind": "tool_calls", "calls": calls, "message": message}
        value = json.loads(message["content"])
        if schema:
            validate_output(value, schema)
        return {"kind": "final", "result": value, "message": message}
    except ModelError:
        raise
    except (TimeoutError, httpx.TimeoutException):
        raise ModelError("MODEL_TIMEOUT") from None
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
        raise ModelError("MODEL_REQUEST_OR_OUTPUT_FAILURE") from None
