#!/bin/sh
# Arranque de la API en Northflank:
# 0) si RESET_DATABASE_SCHEMA=true, borra los objetos que la app posee en el
#    esquema public (tablas, enums, funciones; incluye _prisma_migrations).
#    SOLO para bases nuevas: borra todos los datos. Sirve para recuperarse de
#    una migracion inicial interrumpida que dejo P3009 en _prisma_migrations.
#    No hace DROP SCHEMA porque el usuario de la app no es dueno del schema.
# 1) aplica migraciones pendientes (idempotente),
# 2) opcionalmente ejecuta el seed (RUN_SEED=true, util en el primer despliegue),
# 3) inicia NestJS.
set -eu

cd /app/apps/api

if [ "${RESET_DATABASE_SCHEMA:-false}" = "true" ]; then
  echo "[vintia] RESET_DATABASE_SCHEMA=true: eliminando objetos de la app en el esquema public..."
  cat > /tmp/vintia-reset.sql <<'SQL'
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND pg_catalog.pg_has_role(current_user, c.relowner, 'MEMBER')
  LOOP
    EXECUTE format(
      'DROP %s IF EXISTS public.%I CASCADE',
      CASE r.relkind
        WHEN 'v' THEN 'VIEW'
        WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'S' THEN 'SEQUENCE'
        WHEN 'f' THEN 'FOREIGN TABLE'
        ELSE 'TABLE'
      END,
      r.relname
    );
  END LOOP;

  FOR r IN
    SELECT t.typname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typtype IN ('e', 'd', 'c')
      AND pg_catalog.pg_has_role(current_user, t.typowner, 'MEMBER')
      AND NOT EXISTS (
        SELECT 1 FROM pg_class c WHERE c.reltype = t.oid AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      )
  LOOP
    EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', r.typname);
  END LOOP;

  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND pg_catalog.pg_has_role(current_user, p.proowner, 'MEMBER')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', r.sig);
  END LOOP;
END $$;
SQL
  node ./node_modules/prisma/build/index.js db execute --file /tmp/vintia-reset.sql --schema prisma/schema.prisma
  rm -f /tmp/vintia-reset.sql
fi

# El usuario de POSTGRES_URI no tiene CREATE sobre la base y la migracion
# inicial hace `CREATE SCHEMA IF NOT EXISTS "public"`. Si se entrega
# DATABASE_ADMIN_URL (POSTGRES_URI_ADMIN del addon), se otorga el privilegio
# con la cuenta de administracion. Es idempotente y se puede quitar la
# variable despues del primer arranque (el GRANT queda en la base).
if [ -n "${DATABASE_ADMIN_URL:-}" ]; then
  echo "[vintia] Otorgando CREATE en la base al usuario de la app..."
  node /usr/local/bin/vintia-db-grant.mjs
  node ./node_modules/prisma/build/index.js db execute --url "$DATABASE_ADMIN_URL" --file /tmp/vintia-grant.sql
  rm -f /tmp/vintia-grant.sql
fi

echo "[vintia] Aplicando migraciones de Prisma..."
node ./node_modules/prisma/build/index.js migrate deploy

if [ "${RUN_SEED:-false}" = "true" ]; then
  echo "[vintia] Ejecutando seed inicial (idempotente)..."
  node ./node_modules/tsx/dist/cli.mjs prisma/seed.ts
fi

echo "[vintia] Iniciando API en el puerto ${PORT:-3000}..."
exec node dist/main.js
