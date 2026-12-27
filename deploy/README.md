# Despliegue de Vintia en un VPS (runbook)

Arquitectura de referencia: un VPS Ubuntu 22.04/24.04 con **PostgreSQL 16**, **Node.js 20**,
**pnpm 9**, la API NestJS como servicio **systemd** y **Caddy 2** como proxy inverso con HTTPS
automático. El panel (`apps/admin`) y la carta (`apps/customer`) se sirven como archivos estáticos
en subdominios separados.

> HTTPS es obligatorio para Web Push y para que los navegadores acepten la PWA instalada.
> Por defecto la API corre como **una sola instancia** (locks asesores, cache de permisos,
> throttlers, intentos y sockets en memoria). Para escalar a varias instancias detras de un
> balanceador configura `REDIS_URL` (ver seccion 3b): el outbox de eventos ya usa PostgreSQL y
> funciona sin Redis, pero Socket.IO/rate limit/cache/intentos/cron necesitan Redis para
> compartirse.

## 1. Prerrequisitos

```bash
sudo apt update && sudo apt install -y curl git postgresql postgresql-client caddy rsync
# Node.js 20 + corepack (pnpm 9)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo corepack enable && sudo corepack prepare pnpm@9.15.0 --activate
```

Crea el usuario de servicio y las carpetas:

```bash
sudo useradd --system --home /opt/vintia --shell /usr/sbin/nologin vintia
sudo mkdir -p /opt/vintia /var/www/vintia /var/backups/vintia
sudo chown -R vintia:vintia /opt/vintia /var/backups/vintia
```

## 2. Base de datos

```bash
sudo -u postgres psql <<'SQL'
CREATE USER vintia WITH PASSWORD 'CAMBIAR_PASSWORD';
CREATE DATABASE vintia OWNER vintia;
SQL
```

La aplicación y `pnpm db:deploy` deben usar el mismo usuario dueño de las tablas para que la
migración de triggers de inmutabilidad (`20261221000004_db_immutability`) pueda crearse.
Para respaldos también sirve el rol `vintia` o un rol de solo lectura con `pg_dump`.

## 3. Código, entorno y build

```bash
sudo -u vintia git clone <repo> /opt/vintia
cd /opt/vintia
sudo -u vintia pnpm install --frozen-lockfile
sudo cp deploy/vintia.env.example /opt/vintia/.env
sudo chown vintia:vintia /opt/vintia/.env && sudo chmod 600 /opt/vintia/.env
```

Edita `/opt/vintia/.env` (dominios, `DATABASE_URL`, secretos JWT/QR, claves VAPID, usuario inicial).
Genera secretos con:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
npx web-push generate-vapid-keys
```

Luego:

```bash
sudo -u vintia pnpm --filter @vintia/shared build
sudo -u vintia pnpm prisma:generate
sudo -u vintia pnpm db:deploy
sudo -u vintia pnpm db:seed
sudo -u vintia pnpm -r build
sudo mkdir -p apps/api/storage/branding
sudo chown -R vintia:vintia apps/api/storage
sudo rsync -a --delete apps/admin/dist/ /var/www/vintia/admin/
sudo rsync -a --delete apps/customer/dist/ /var/www/vintia/customer/
```

Notas:
- `db:seed` es idempotente; crea el local principal, permisos, rol Administrador y usuario inicial.
- Usa siempre `pnpm db:deploy` (nunca `prisma migrate dev`): el indice funcional
  `Role_name_lower_key` y el indice unico parcial `CashRegister_branchId_open_key` viven solo en SQL.
- Los logos subidos se guardan en `apps/api/storage/branding/`, las fotos de producto en
  `apps/api/storage/products/` y las fotos de perfil en `apps/api/storage/avatars/`; incluye
  `apps/api/storage/` en el respaldo o volumen persistente.


### 3b. Redis opcional (varias instancias)

Con una sola instancia podes dejar `REDIS_URL=` vacio. Para mas de una instancia:

```bash
sudo apt install -y redis-server
sudo systemctl enable --now redis-server
# En /opt/vintia/.env:
REDIS_URL=redis://127.0.0.1:6379/0
```

Redis comparte el rate limit, la invalidacion de la cache de permisos, el adaptador Socket.IO,
los contadores de PIN/QR y los locks de cron. El outbox (`OutboxEvent`) vive en PostgreSQL y usa
`FOR UPDATE SKIP LOCKED`, por lo que ya evita doble despacho entre instancias aunque Redis no
este configurado.

## 4. Servicio systemd

```bash
sudo cp deploy/vintia-api.service /etc/systemd/system/vintia-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now vintia-api
sudo systemctl status vintia-api
curl -fsS http://localhost:3000/api/health
```

Logs: `journalctl -u vintia-api -f`.

## 5. Proxy inverso (Caddy)

Copia `deploy/Caddyfile` a `/etc/caddy/Caddyfile`, reemplaza `panel.ejemplo.com`,
`carta.ejemplo.com` y `api.ejemplo.com` por tus dominios reales (con DNS apuntando al VPS):

```bash
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy emite y renueva los certificados TLS automáticamente. El panel y la carta usan por defecto
`/api` y `/socket.io` en su propio dominio, y Caddy los reenvía a la API local; también queda
disponible `api.ejemplo.com` para llamadas directas. Verifica:
- `https://api.ejemplo.com/api/health` → `200`.
- `https://panel.ejemplo.com/api/health` → `200` (mismo backend por el proxy del panel).
- `https://panel.ejemplo.com` → login del panel.
- `https://carta.ejemplo.com/m/<qrToken>` → carta del cliente.

## 6. Respaldos y restauración

Instala el script y programa el cron diario:

```bash
sudo cp deploy/backup-postgres.sh /opt/vintia/deploy/backup-postgres.sh
sudo chmod +x /opt/vintia/deploy/backup-postgres.sh
echo '15 3 * * * root /opt/vintia/deploy/backup-postgres.sh >> /var/log/vintia-backup.log 2>&1' \
  | sudo tee /etc/cron.d/vintia-backup
```

Restaurar un respaldo (con la API detenida):

```bash
sudo systemctl stop vintia-api
sudo -u vintia bash -c 'set -a; . /opt/vintia/.env; set +a; \
  pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="$DATABASE_URL" /var/backups/vintia/vintia-AAAAMMDD-HHMMSS.dump'
sudo systemctl start vintia-api
```

Prueba una restauración en un entorno de staging al menos una vez al trimestre.

## 7. Actualización de versión

```bash
cd /opt/vintia
sudo -u vintia git fetch --tags && sudo -u vintia git checkout <tag>
sudo -u vintia pnpm install --frozen-lockfile
sudo -u vintia pnpm --filter @vintia/shared build
sudo -u vintia pnpm prisma:generate
# Respaldo previo obligatorio antes de migrar
sudo /opt/vintia/deploy/backup-postgres.sh
sudo -u vintia pnpm db:deploy
sudo -u vintia pnpm -r build
sudo rsync -a --delete apps/admin/dist/ /var/www/vintia/admin/
sudo rsync -a --delete apps/customer/dist/ /var/www/vintia/customer/
sudo systemctl restart vintia-api
curl -fsS https://api.ejemplo.com/api/health
```

## 8. Rollback

1. **Solo código:** vuelve al tag anterior, reconstruye y reinicia (`systemctl restart vintia-api`).
2. **Migraciones:** las migraciones del Hito 3 son aditivas (triggers); no requieren rollback de
   esquema para volver al código anterior. Si hiciera falta desactivar la inmutabilidad en una
   emergencia (mantenimiento), ejecuta el SQL documentado al inicio de
   `apps/api/prisma/migrations/20261221000004_db_immutability/migration.sql` y vuelve a aplicar la
   migración cuando se resuelva el incidente.
3. **Datos:** si una actualización corrompió datos, detén la API, restaura el último respaldo
   (`pg_restore`) y arranca con el código anterior. Documenta el incidente en el historial de
   cambios.

## 9. Checklist de salida a producción

- [ ] `.env` con secretos propios y `chmod 600`; `SEED_ADMIN_PASSWORD` cambiado antes del seed.
- [ ] `TRUST_PROXY=1` y HTTPS activo en los tres dominios.
- [ ] `pnpm check:fast`, `pnpm -r build` y `pnpm --filter @vintia/api test` en verde en CI.
- [ ] Respaldos automáticos verificados y una restauración de prueba realizada.
- [ ] Claves VAPID configuradas y notificación Push probada en un celular real con la PWA instalada.
- [ ] QR de mesas impresos usando `PUBLIC_APP_URL` con el dominio HTTPS definitivo.
- [ ] `storage/branding/` y `storage/products/` incluidos en respaldo/volumen persistente.
