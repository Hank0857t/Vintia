# syntax=docker/dockerfile:1
# Imagen de la API de Vintia (NestJS + Prisma) para Northflank.
# Contexto de build: raíz del repositorio.

FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# Prisma generate valida que exista DATABASE_URL; no se conecta a la base en build.
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

# Prisma detecta el target de su query engine segun la version de OpenSSL
# instalada. Sin `openssl` en el builder asumia debian-openssl-1.1.x mientras
# el runner (que si lo instala) pedia debian-openssl-3.0.x y el seed fallaba.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY . .

RUN pnpm install --frozen-lockfile \
 && pnpm --filter @vintia/shared build \
 && pnpm --filter @vintia/api prisma:generate \
 && pnpm --filter @vintia/api build


FROM node:22-bookworm-slim AS runner

ENV NODE_ENV=production
ENV PORT=3000

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Se copia el monorepo con node_modules y dist ya compilados: incluye Prisma CLI
# y tsx (necesarios para migraciones y seed del arranque).
COPY --from=builder --chown=node:node /app /app

WORKDIR /app/apps/api

# Los archivos subidos (logos, fotos, XML/PDF) se guardan en ./storage.
RUN mkdir -p storage/branding storage/products storage/avatars storage/billing \
 && chown -R node:node /app/apps/api/storage

COPY --chown=node:node deploy/northflank/api-entrypoint.sh /usr/local/bin/vintia-api-entrypoint
COPY --chown=node:node deploy/northflank/db-grant.mjs /usr/local/bin/vintia-db-grant.mjs
RUN chmod 755 /usr/local/bin/vintia-api-entrypoint

USER node

EXPOSE 3000

ENTRYPOINT ["vintia-api-entrypoint"]
