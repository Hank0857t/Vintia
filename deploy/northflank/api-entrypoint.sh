#!/bin/sh
# Arranque de la API en Northflank:
# 1) aplica migraciones pendientes (idempotente),
# 2) opcionalmente ejecuta el seed (RUN_SEED=true, util en el primer despliegue),
# 3) inicia NestJS.
set -eu

cd /app/apps/api

echo "[vintia] Aplicando migraciones de Prisma..."
node ./node_modules/prisma/build/index.js migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[vintia] Ejecutando seed inicial (idempotente)..."
  node ./node_modules/tsx/dist/cli.mjs prisma/seed.ts
fi

echo "[vintia] Iniciando API en el puerto ${PORT:-3000}..."
exec node dist/main.js
