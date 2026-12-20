# BookToVideo Cloud-First Studio Container (Google Cloud Run)
# Includes Node.js 22 + FFmpeg + Poppler (pdftoppm) + Korean fonts (Noto CJK)
# so OCR, Nano Banana photoreal, Veo 3.1, Gemini TTS, and FFmpeg video rendering
# all execute 100% in the cloud with zero local 8GB RAM PC load.

FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    poppler-utils \
    fonts-noto-cjk \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy application runtime files (no external npm deps required)
COPY books.json ./
COPY web ./web
COPY scripts ./scripts
COPY 02_ocr_text ./02_ocr_text
COPY 03_scripts ./03_scripts

# Create writable media working dirs for Cloud Run ephemeral / GCS sync
RUN mkdir -p \
    /app/01_raw_photos \
    /app/04_assets/photoreal \
    /app/04_assets/clips \
    /app/05_export_for_edit \
    /app/06_voice_and_bgm \
    /app/07_subtitles \
    /app/08_final_video \
  && chown -R node:node /app

USER node
EXPOSE 8080

CMD ["node", "web/server.mjs"]
