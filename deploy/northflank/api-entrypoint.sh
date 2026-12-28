#!/bin/sh
# Arranque de la API en Northflank:
# 0) si RESET_DATABASE_SCHEMA=true, recrea el esquema public (SOLO bases nuevas:
#    borra todos los datos; sirve para recuperarse de una migracion inicial
#    interrumpida que dejo P3009 en _prisma_migrations),
# 1) aplica migraciones pendientes (idempotente),
# 2) opcionalmente ejecuta el seed (RUN_SEED=true, util en el primer despliegue),
# 3) inicia NestJS.
set -eu

cd /app/apps/api

if [ "${RESET_DATABASE_SCHEMA:-false}" = "true" ]; then
  echo "[vintia] RESET_DATABASE_SCHEMA=true: eliminando y recreando el esquema public..."
  printf 'DROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n' > /tmp/vintia-reset.sql
  node ./node_modules/prisma/build/index.js db execute --file /tmp/vintia-reset.sql --schema prisma/schema.prisma
  rm -f /tmp/vintia-reset.sql
fi

echo "[vintia] Aplicando migraciones de Prisma..."
node ./node_modules/prisma/build/index.js migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[vintia] Ejecutando seed inicial (idempotente)..."
  node ./node_modules/tsx/dist/cli.mjs prisma/seed.ts
fi

echo "[vintia] Iniciando API en el puerto ${PORT:-3000}..."
exec node dist/main.js
