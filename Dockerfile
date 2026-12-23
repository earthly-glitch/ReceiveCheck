FROM node:24-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 API_INTERNAL=http://api:4000
RUN apt-get update && apt-get install --no-install-recommends -y openssl ca-certificates && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@10.34.10
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter api exec prisma generate && pnpm --filter web build && chown -R node:node /app/apps/web/.next
USER node
