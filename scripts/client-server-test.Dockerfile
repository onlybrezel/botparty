FROM python:3.13-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY requirements.txt /tmp/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip pip install --require-hashes -r /tmp/requirements.txt
ENV PYTHONPATH=/client PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000
