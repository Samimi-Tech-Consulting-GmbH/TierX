FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY kb_shared /kb_shared
COPY kb_semantic/requirements.lock .
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements.lock
RUN pip install --no-cache-dir --no-deps /kb_shared && pip check
# Download public tokenizer at image build time, never tenant data at runtime.
RUN mkdir /models && python -c "import urllib.request; urllib.request.urlretrieve('https://huggingface.co/ibm-granite/granite-embedding-278m-multilingual/resolve/a9cb5338491faf32b73dd17b714a31821c021bbf/tokenizer.json', '/models/tokenizer.json')"
# Exercise the same tokenizer API as the engine before publishing the image.
RUN python -c "from tokenizers import Tokenizer; t = Tokenizer.from_file('/models/tokenizer.json'); t.no_truncation(); assert len(t.encode('Synthetic smoke test ' * 500).ids) > 500"
COPY kb_semantic .
ENV MEM0_TELEMETRY=false HF_HUB_OFFLINE=1 MEM0_DIR=/data/mem0
RUN mkdir /data && useradd --uid 10001 --no-create-home tierx && chown -R tierx /data
USER tierx
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/health', timeout=3)"
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8010", "--no-access-log"]
