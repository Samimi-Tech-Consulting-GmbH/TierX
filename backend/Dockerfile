FROM python:3.15-slim@sha256:b70a7fb3e60ceaf202ec9643be7d05cfddd334840ec58c54cda64242d743e41d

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
