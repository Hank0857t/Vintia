# Despliegue de Vintia en Northflank (Developer Sandbox)

Esta guía despliega Vintia completo en el plan **Sandbox** de Northflank:

- **1 servicio `vintia-api`**: API NestJS (puerto interno 3000) con volumen persistente para
  logos, fotos, avatares y XML/PDF de facturación (`/app/apps/api/storage`).
- **1 servicio `vintia-web`**: Caddy que sirve el panel (`apps/admin`) y la carta
  (`apps/customer`) en dos puertos públicos y reenvía `/api` y `/socket.io` a la API interna.
- **1 addon PostgreSQL 16**: base de datos de Vintia.
- **Secrets group `vintia-env`**: variables de entorno compartidas (incluye `DATABASE_URL`
  enlazado al addon).

> Límites del plan Sandbox: 2 servicios, 2 jobs, 1 addon, hasta **US$ 20/mes** de recursos
> en la nube de Northflank, siempre encendido (no duerme). Northflank indica que el plan
> gratuito es para pruebas/hobby y no para producción; para la tienda real conviene
> actualizar a pago o mover a VPS. El tráfico de salida y los volúmenes descuentan del
> cupo de US$ 20.

## 1. Crear el proyecto y la base de datos

1. En Northflank crea un proyecto (plan **Sandbox**), en la región más cercana a Perú.
2. Crea un **Addon → PostgreSQL**, nombre `vintia-db`, versión **16**, TLS desactivado
   (la API se conecta por la red interna privada; si activas TLS agrega `?sslmode=require`
   a `DATABASE_URL`). Elige el plan de cómputo más pequeño que permita el Sandbox y
   almacenamiento de 1–5 GB.
3. Cuando el addon esté en estado `running`, abre **Connection details** y vincula el
   `POSTGRES_URI` a un secret group llamado `vintia-env` con el alias `DATABASE_URL`.

## 2. Crear los servicios (antes de terminar las variables)

Crea los dos servicios desde el repositorio de GitHub de Vintia (rama `vintia-demo`),
tipo **Dockerfile**, con contexto de build `/` (raíz del repo):

| Servicio | Dockerfile | Puerto(s) | Notas |
|---|---|---|---|
| `vintia-api` | `deploy/northflank/api.Dockerfile` | `3000` interno (no público) | Health check HTTP `GET /api/health` en el puerto 3000 |
| `vintia-web` | `deploy/northflank/web.Dockerfile` | `8080` público nombre `panel`; `8081` público nombre `carta` | Health check HTTP `GET /api/health` en el puerto 8080 |

Al guardar los puertos públicos, Northflank asigna dos dominios `*.code.run`, con esta
forma:

- Panel: `https://panel--vintia-web--<aleatorio>.code.run`
- Carta: `https://carta--vintia-web--<aleatorio>.code.run`

Copia ambos dominios: se usan en las variables de entorno. (Si ya tenías el servicio web
creado con otros nombres de servicio/puertos, solo asegúrate de tener dos puertos públicos y
que `API_UPSTREAM` apunte a la API.)

## 3. Variables de entorno (secret group `vintia-env`)

Agrega estas variables en el secret group y aplícalas a **ambos servicios** (la API las
necesita todas; `vintia-web` puede recibir el mismo grupo aunque solo use `API_UPSTREAM` y
las URLs):

```dotenv
NODE_ENV=production
PORT=3000
TRUST_PROXY=1

# PostgreSQL: se enlaza solo desde el addon con el alias DATABASE_URL
# (POSTGRES_URI -> DATABASE_URL). No lo escribas a mano.

# Dominios generados por Northflank (reemplaza <...> por los reales)
ADMIN_APP_URL=https://panel--vintia-web--<aleatorio>.code.run
CUSTOMER_APP_URL=https://carta--vintia-web--<aleatorio>.code.run
PUBLIC_APP_URL=https://carta--vintia-web--<aleatorio>.code.run
CORS_ORIGINS=https://panel--vintia-web--<aleatorio>.code.run,https://carta--vintia-web--<aleatorio>.code.run

# Secretos: genera cada uno con
# node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
JWT_ACCESS_SECRET=<secreto_largo_aleatorio>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_SECRET=<secreto_largo_aleatorio>
JWT_REFRESH_EXPIRES_IN=3d
JWT_GUEST_SECRET=<secreto_largo_aleatorio>
JWT_GUEST_EXPIRES_IN=6h
ATTENDANCE_QR_SECRET=<secreto_largo_aleatorio>

# Usuario inicial (solo se usa al ejecutar el seed; luego cambia la clave en el panel)
SEED_ADMIN_EMAIL=admin@vintia.local
SEED_ADMIN_PASSWORD=<clave_inicial_minimo_8_caracteres>
SEED_ADMIN_NAME=Administrador

# Web Push (opcional pero recomendado; genera el par con: npx web-push generate-vapid-keys)
VAPID_SUBJECT=mailto:admin@vintia.local
VAPID_PUBLIC_KEY=<clave_publica_vapid>
VAPID_PRIVATE_KEY=<clave_privada_vapid>

# Opcionales
REDIS_URL=
APISPERU_TOKEN=
APISPERU_BASE_URL=https://dniruc.apisperu.com/api/v1
APISPERU_BILLING_BASE_URL=https://facturacion.apisperu.com/api/v1
APISPERU_BILLING_TOKEN=
APISPERU_BILLING_USERNAME=
APISPERU_BILLING_PASSWORD=

# Solo para el primer arranque de la API (crea el local, permisos, admin y rol Cajero).
# Despues de verificar el login, cambialo a false y redepliega la API.
RUN_SEED=true

# Solo en el primer arranque: POSTGRES_URI_ADMIN del addon. El entrypoint usa esta
# cuenta solo para `GRANT CREATE ON DATABASE ... TO <usuario de DATABASE_URL>`, porque
# el usuario normal del addon no puede ejecutar `CREATE SCHEMA IF NOT EXISTS public`
# de la primera migracion. Cuando la API arranque, quita esta variable.
# DATABASE_ADMIN_URL=postgresql://...admin...@primary.vintia-db--...:5432/...


# Solo si tu servicio de API no se llama "vintia-api" (en la practica, en vintia-web)
# API_UPSTREAM=http://vintia-api:3000
```

Notas:
- `TRUST_PROXY=1` hace que el rate limit y la auditoría usen la IP real del cliente a
  través del ingress HTTPS de Northflank.
- `PUBLIC_APP_URL` es la base de los QR de mesas: debe ser el dominio de **carta**
  (`https://carta--...code.run`, sin `/` final). Al regenerar/imprimir QR desde el panel ya
  usan esa URL, así que no dependes del túnel de tu PC.
- Deja `REDIS_URL` vacío: se usa una sola instancia de API (outbox y locks viven en
  PostgreSQL).
- `RUN_SEED=true` ejecuta el seed idempotente en cada arranque de la API. Cámbialo a
  `false` tras el primer despliegue para no recrear el usuario inicial si algún día cambias
  su correo en el panel (las migraciones se siguen aplicando siempre).

## 4. Volumen persistente de la API

En `vintia-api` → **Volumes**, crea un volumen (por ejemplo 1 GB) y móntalo en:

```
/app/apps/api/storage
```

Sin este volumen los logos, fotos de producto/avatares y archivos XML/PDF de facturación
se pierden en cada redeploy o reinicio.

## 5. Planes de cómputo (presupuesto de US$ 20/mes)

Los recursos se descuentan del tope de US$ 20/mes del Sandbox. Una combinación segura:

| Recurso | Plan sugerido | Aprox. mensual |
|---|---|---|
| `vintia-api` | `nf-compute-50` (0.5 vCPU / 1 GB) o `nf-compute-20` si el presupuesto aprieta | US$ 12 (o 5.4) |
| `vintia-web` | `nf-compute-10` (0.1 vCPU / 256 MB) | ~US$ 2.7 |
| `vintia-db` (PostgreSQL) | plan mínimo permitido para addon (idealmente `nf-compute-10`; si no, `nf-compute-20`) | ~US$ 2.7–5.4 |
| Volumen 1 GB | — | ~US$ 0.12 |

No uses `nf-compute-100-2` (1 vCPU / 2 GB, US$ 24/mes): solo ese servicio ya supera el
tope gratuito. Revisa el consumo en **Billing/Usage** del proyecto tras el primer día.
Si el build falla por memoria, sube el **build plan** del servicio solo durante el build.

## 6. Primer despliegue y verificación

1. Despliega primero `vintia-api` (con `RUN_SEED=true`). Espera el estado `running` y el
   health check. En los logs deben verse las migraciones, el seed y
   `Vintia API escuchando...`.
2. Despliega `vintia-web`. Verifica:
   - `https://panel--vintia-web--<aleatorio>.code.run/api/health` → `{"status":"ok",...}`
   - `https://carta--vintia-web--<aleatorio>.code.run/api/health` → igual
   - Panel: `https://panel--...code.run` → pantalla de login.
   - Carta: abre un QR generado desde **Mesas** o entra a
     `https://carta--...code.run/m/<qrToken>`.
3. Inicia sesión en el panel con `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, cambia la
   contraseña y edita la configuración del local (nombre, marca, logo, IGV).
4. Vuelve al secret group y cambia `RUN_SEED=false`; redepliega `vintia-api`.
5. Prueba en un celular real: carta por QR, pedido, aviso en el panel (WebSocket) y
   notificación push (requiere HTTPS y claves VAPID; acepta permisos de notificación en el
   panel).

## 7. Diagnóstico rápido

- **API no pasa el health check**: revisa logs del servicio; casi siempre es
  `DATABASE_URL` mal enlazado (debe venir de `POSTGRES_URI` con alias `DATABASE_URL`) o
  TLS activado en el addon sin `sslmode=require`.
- **Error `P3009` en el primer despliegue** (`La migración 20261219000000_init ... falló`): en
  el addon, el usuario de `POSTGRES_URI` puede crear tablas pero **no tiene `CREATE` sobre la
  base de datos**; la primera migración empieza con `CREATE SCHEMA IF NOT EXISTS "public";` y
  falla con `permiso denegado a la base de datos`, dejando la fila fallida en
  `_prisma_migrations`. Solución:
  1. Agrega `DATABASE_ADMIN_URL` con el valor de `POSTGRES_URI_ADMIN` (Detalles de conexión del
     addon). El entrypoint ejecuta `GRANT CREATE ON DATABASE ... TO <usuario de DATABASE_URL>`
     con esa cuenta de administración (idempotente).
  2. Si la base es **vacía** (recién creada, sin datos de negocio) y ya quedó la fila fallida,
     agrega también `RESET_DATABASE_SCHEMA=true`: el entrypoint borra las tablas, enums y
     funciones que posee el usuario de la app en el esquema `public` (incluida
     `_prisma_migrations`) y vuelve a aplicar las 29 migraciones + seed. No hace `DROP SCHEMA`
     porque el usuario de la app no es dueño del esquema `public`. **No lo uses con datos que
     quieras conservar.**
  3. Cuando la API arranque, quita `DATABASE_ADMIN_URL` y `RESET_DATABASE_SCHEMA` (o ponlo en
     `false`); el `GRANT CREATE` queda guardado en la base y los siguientes arranques migran con
     el usuario normal.
- **502 en `/api` desde el panel**: el nombre interno de la API no coincide con
  `vintia-api`; ajusta `API_UPSTREAM` en `vintia-web`.
- **WebSocket no conecta**: confirma que `/socket.io/*` se reenvía en `Caddyfile` y que
  `CORS_ORIGINS` incluye exactamente los dominios `https://...code.run` (sin `/` final).
- **Fotos/logo/XML desaparecen al redeploy**: falta el volumen en
  `/app/apps/api/storage`.
- **Quieres regenerar la base**: elimina el addon y crea otro (o ejecuta un job manual
  con `prisma migrate reset`); en Sandbox solo hay 1 addon y 1 proyecto, no lo hagas sin
  respaldo.
- **Respaldos**: exporta `pg_dump` usando la conexión externa del addon (o programa un job
  de Northflank con `deploy/backup-postgres.sh` adaptado a `DATABASE_URL`) antes de cambios
  importantes.

## 8. Actualizaciones

Cada push a `vintia-demo` (o a la rama conectada) puede disparar un rebuild automático en
Northflank. Tras desplegar cambios con migraciones nuevas, el arranque de `vintia-api`
aplica `prisma migrate deploy` automáticamente. Los cambios de `apps/admin` o
`apps/customer` requieren redeploy de `vintia-web`.
