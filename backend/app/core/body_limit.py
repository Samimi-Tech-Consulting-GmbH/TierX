"""Bound request bodies before any route reads or parses them.

FastAPI parses a JSON or multipart body before the route's own checks run, so
without this middleware an unauthenticated caller decides how much memory and
temporary disk the API spends on a request.
"""
import os
import re

DEFAULT_LIMIT = int(os.getenv("MAX_REQUEST_BODY_BYTES", str(64 * 1024 * 1024)))
PUBLIC_LIMIT = int(os.getenv("MAX_PUBLIC_REQUEST_BODY_BYTES", str(1024 * 1024)))

# Routes reachable without a session. Their documented payloads are far
# smaller than this limit (an alert is capped at 256 KiB).
PUBLIC_PATHS = tuple(
    re.compile(pattern)
    for pattern in (
        r"/api/v1/auth/.*",
        r"/api/v1/installation/.*",
        r"/api/v1/examples/.*",
        r"/api/v2/workflows/[^/]+/tenants/[^/]+/ingest",
    )
)

BODY = b'{"detail":"Request body too large"}'


def limit_for(path: str) -> int:
    if any(pattern.fullmatch(path) for pattern in PUBLIC_PATHS):
        return min(PUBLIC_LIMIT, DEFAULT_LIMIT)
    return DEFAULT_LIMIT


class _TooLarge(Exception):
    pass


class BodyLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = limit_for(scope.get("path", ""))
        declared = dict(scope.get("headers") or ()).get(b"content-length")
        state = {"seen": 0, "exceeded": False, "started": False}

        async def reject():
            state["started"] = True
            await send({
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(BODY)).encode()),
                    (b"connection", b"close"),
                ],
            })
            await send({"type": "http.response.body", "body": BODY})

        try:
            if declared is not None and int(declared) > limit:
                await reject()
                return
        except ValueError:
            pass

        async def limited_receive():
            message = await receive()
            if message["type"] == "http.request":
                state["seen"] += len(message.get("body") or b"")
                if state["seen"] > limit:
                    state["exceeded"] = True
                    raise _TooLarge()
            return message

        async def guarded_send(message):
            # Once the limit is hit, the application's own answer is replaced.
            if state["exceeded"]:
                return
            if message["type"] == "http.response.start":
                state["started"] = True
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except _TooLarge:
            pass
        if state["exceeded"] and not state["started"]:
            await reject()
