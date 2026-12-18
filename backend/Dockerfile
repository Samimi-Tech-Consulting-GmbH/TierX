FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS runtime

WORKDIR /app
ARG APP_RELEASE_SHA=development
ARG APP_RELEASE_VERSION=development
ENV APP_RELEASE_SHA=${APP_RELEASE_SHA} APP_RELEASE_VERSION=${APP_RELEASE_VERSION}

# Install curl for healthcheck
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

COPY kb_shared /kb_shared
COPY backend/requirements.lock .
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements.lock
RUN pip install --no-cache-dir --no-deps /kb_shared && pip check

COPY backend .

EXPOSE 8000

# Start API application (Worker runs in the same container for now)
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

# Local development image (compose.override.yaml). Keep it before the last
# stage: a build without --target must produce the runtime image.
FROM runtime AS development
RUN grep -v '^-r ' requirements-test.txt | pip install --no-cache-dir -r /dev/stdin && pip check

FROM runtime
