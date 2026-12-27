# syntax=docker/dockerfile:1
# Imagen web de Vintia para Northflank: Caddy sirve el panel y la carta en dos
# puertos (cada uno con su propio dominio HTTPS en Northflank) y reenvía
# /api y /socket.io a la API interna.
# Contexto de build: raíz del repositorio.

FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

WORKDIR /app

COPY . .

RUN pnpm install --frozen-lockfile \
 && pnpm --filter @vintia/shared build \
 && pnpm --filter @vintia/admin build \
 && pnpm --filter @vintia/customer build


FROM caddy:2-alpine AS runner

COPY --from=builder /app/apps/admin/dist /srv/admin
COPY --from=builder /app/apps/customer/dist /srv/customer
COPY deploy/northflank/Caddyfile /etc/caddy/Caddyfile

EXPOSE 8080 8081
