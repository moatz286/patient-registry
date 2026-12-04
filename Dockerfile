# syntax=docker/dockerfile:1.7
FROM node:22-bullseye-slim AS builder
WORKDIR /app
RUN npm install -g npm@latest
RUN npm config set fetch-retries 5 fetch-retry-mintimeout 20000 fetch-retry-maxtimeout 120000
COPY package*.json ./
# Cache mount: an interrupted/retried build resumes from already-downloaded
# packages instead of re-fetching everything, which matters on an unstable
# connection.
RUN --mount=type=cache,target=/root/.npm npm ci --legacy-peer-deps
COPY prisma ./prisma
RUN npx prisma generate
COPY . .
RUN npm run build

FROM node:22-bullseye-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Khartoum time is the platform default (see src/main.ts).
ENV TZ=Africa/Khartoum
RUN groupadd -g 1001 patientregistry && useradd -u 1001 -g patientregistry patientregistry
# npm/npx/corepack aren't needed at runtime (the app and the migration job run
# `node` directly), and npm's bundled deps keep tripping the image scan, so
# drop them from the runtime image entirely.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /root/.npm
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/scripts ./scripts
USER patientregistry
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"
CMD ["node", "dist/src/main.js"]
