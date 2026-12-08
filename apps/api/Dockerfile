# API THEMIS (NestJS). Contexto de build: raiz do repositório.
FROM node:22-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @themis/api...
COPY apps/api apps/api
RUN pnpm --filter @themis/api exec prisma generate && pnpm --filter @themis/api build

FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && corepack enable
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
WORKDIR /app/apps/api
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
EXPOSE 4000
# Aplica migrações com o papel dono (DATABASE_OWNER_URL) e sobe a API com o papel da aplicação (DATABASE_URL).
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]
