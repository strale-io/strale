# The speech service: ffmpeg, Python and the models, and nothing that is fetched
# at run time. Build from this folder: docker build -t speech apps/speech
#
# Pinned by digest so a rebuild cannot silently pick up a different base. The
# models are pinned by commit and sha256 in models.json, the Python packages by
# hash in requirements.txt (made from requirements.in; the command is on its
# second line).
FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --no-create-home --shell /usr/sbin/nologin speech

WORKDIR /app
COPY models.json fetch_models.py ./
RUN python fetch_models.py /models && chmod -R a+rX /models

COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt

COPY server.py transcribe.py whole.py test_speech.py test_whole.py ./
COPY fixtures/ fixtures/

ENV PYTHONDONTWRITEBYTECODE=1 SPEECH_MODELS=/models SPEECH_THREADS=4

# It starts as root so that each file can be read by a child process running as
# the unprivileged user `speech`, which cannot see the service's secret.
CMD ["python", "server.py"]
