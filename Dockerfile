# Simu Desk — single-container image for the Africa's Talking Marketplace (or any Docker host).
FROM oven/bun:1-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY burn-ui/stt/node-stub ./burn-ui/stt/node-stub
RUN bun install --frozen-lockfile --production

# The Live call page (Burn the Chat): a React app bundled into src/web/assets/burn.
FROM oven/bun:1-alpine AS burn
WORKDIR /app
COPY package.json bun.lock ./
COPY burn-ui/stt/node-stub ./burn-ui/stt/node-stub
RUN bun install --frozen-lockfile
COPY burn-ui ./burn-ui
COPY scripts/burn-build.ts ./scripts/burn-build.ts
RUN bun run burn:build

FROM oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/simu-desk.sqlite
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY --from=burn /app/src/web/assets/burn ./src/web/assets/burn
COPY scripts/brain-test.ts ./scripts/brain-test.ts
RUN mkdir -p /data /app/data && chown -R bun:bun /data /app/data
USER bun
VOLUME ["/data"]
EXPOSE 3000
# Uses bun itself (no wget/curl dependency on the base image).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["bun", "src/server.ts"]
