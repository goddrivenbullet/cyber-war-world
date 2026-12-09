# One small zero-dependency image; each service runs a different entrypoint.
FROM node:22-alpine
WORKDIR /app
ENV NODE_NO_WARNINGS=1
COPY package.json ./
COPY shared ./shared
COPY engine ./engine
COPY ai ./ai
COPY viewer ./viewer
COPY tools/batch.js ./tools/batch.js
COPY tools/beta.js ./tools/beta.js
COPY scenarios/ ./scenarios/
COPY data/zeta_zeros.json data/phase_lab_wheel_map.json data/zero_wheel_layout.js data/EVENT-SCHEMA.md data/sample-range-events.jsonl ./data/
RUN mkdir -p /data/replays /data/beta && chown node /data/beta
USER node
