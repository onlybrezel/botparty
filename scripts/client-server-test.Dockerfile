FROM python:3.13-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY requirements.txt /tmp/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip pip install --require-hashes -r /tmp/requirements.txt
# A camera that is always there: replaces the camera input with a test picture.
RUN printf '%s\n' '#!/usr/bin/env python3' 'import os, sys' 'args = sys.argv[1:]' \
    'if "v4l2" in args and "-i" in args:' \
    '    first, last = args.index("v4l2") - 1, args.index("-i") + 2' \
    '    args[first:last] = ["-re", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=15"]' \
    'os.execv("/usr/bin/ffmpeg", ["ffmpeg", *args])' > /usr/local/bin/ffmpeg \
    && chmod 755 /usr/local/bin/ffmpeg
ENV PYTHONPATH=/client PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000
