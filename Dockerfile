# syntax=docker/dockerfile:1

# ─────────────────────────────────────────────────────────────────────────────
# Marquee — a self-hosted media server (web, phone, TV and Live TV). Plex is optional.
# Multi-stage: build the React app, then run the pure-stdlib Python server +
# ffmpeg. All state lives on the /data volume (config, catalog, artwork, PIN).
# ─────────────────────────────────────────────────────────────────────────────

# ---- 1) build the web app --------------------------------------------------
# Built once on the build machine: the web app is the same files on every CPU type.
FROM --platform=$BUILDPLATFORM node:20-alpine AS web
WORKDIR /web
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY . .
RUN npm run build

# ---- 2) runtime ------------------------------------------------------------
FROM python:3.12-slim

# Set WITH_AI=1 to bake in the on-device AI content-filter engines (auto subtitle
# generation + nudity scene detection). Default 0 keeps the image small & fast to
# build; the content filter still works from embedded/imported subs + manual marks.
ARG WITH_AI=0

# ffmpeg powers the seek-anywhere HLS transcoder; curl is for the healthcheck; nodejs lets
# yt-dlp read YouTube pages (trailers and theme music).
# libgl1/libglib are only needed by the AI vision model (OpenCV); harmless otherwise.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg curl nodejs $( [ "$WITH_AI" = "1" ] && echo "libgl1 libglib2.0-0" ) \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/requirements.txt server/requirements-ai.txt /app/server/
RUN pip install --no-cache-dir -r /app/server/requirements.txt \
    && if [ "$WITH_AI" = "1" ]; then pip install --no-cache-dir -r /app/server/requirements-ai.txt; fi

COPY server/ /app/server/
COPY --from=web /web/dist /app/dist
RUN chmod +x /app/server/docker-entrypoint.sh

ENV MEGAPLEX_DATA=/data \
    MEGAPLEX_PORT=3200 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/data/.cache/huggingface \
    XDG_CACHE_HOME=/data/.cache
VOLUME ["/data"]
EXPOSE 3200

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${MEGAPLEX_PORT}/api/health" || exit 1

# The entrypoint applies any staged in-app update, then launches the server.
CMD ["/app/server/docker-entrypoint.sh"]
