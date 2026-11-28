# Simu Desk operator console. Build from the repository root:  docker build -f console/Dockerfile -t simu-desk-console .
FROM oven/bun:1-alpine AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3100 CONSOLE_DATABASE_PATH=/data/console.sqlite
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src/web/styles.ts src/web/brand.ts ./src/web/
COPY console ./console
RUN mkdir -p /data && chown -R bun:bun /data
USER bun
VOLUME ["/data"]
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["bun", "console/server.ts"]
