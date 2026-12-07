# Font subsetting toolchain (ADR 0034, #176 security C11). Built and run
# only by build-fonts.ts, by hand: never in the app build, CI or the reader
# image. The container gets no network, a read-only root file system, no
# capabilities and a non-root user (see build-fonts.ts).
#
# python:3.13-slim, pinned by digest. Bump deliberately:
#   docker buildx imagetools inspect python:3.13-slim
FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
  PIP_NO_CACHE_DIR=1 \
  PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt /tmp/requirements.txt
RUN pip install --require-hashes --only-binary=:all: --no-deps -r /tmp/requirements.txt \
  && rm /tmp/requirements.txt
USER 65534:65534
WORKDIR /tmp
