# Fiados posteriores Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consultar DNI/RUC con Apisperu, avisar deudas por vencer/vencidas con bloqueo opcional, permitir devoluciones parciales de fiados con reembolso en caja y repartir una cuenta fiada en subcuentas por comensal.

**Architecture:** Se extiende el módulo `fiados` (NestJS + Prisma) con un adaptador de consulta de identidad con caché, un servicio/scheduler de recordatorios por outbox, un endpoint transaccional de devoluciones (inspirado en `TakeawayService.returnItems`) y otro de reparto que crea `Check` hijos con `parentCheckId` y una `CustomerDebt` por hijo. El panel consume los nuevos campos y endpoints en `/fiados`, `/configuracion` y el detalle de mesa.

**Tech Stack:** NestJS 11, Prisma 6/PostgreSQL, Zod compartido (`@vintia/shared`), React + TanStack Query (panel), `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-27-fiados-posteriores-design.md`

## Global Constraints

- TypeScript estricto sin `any` en producción (`apps/*/src`, `packages/*/src`).
- Dinero con `Prisma.Decimal` (`common/money.ts`); API expone montos como texto `"118.00"`.
- Escrituras del personal con `@Idempotent()` y `Idempotency-Key`; permisos con `@RequirePermissions`/`@RequireAnyPermissions`.
- `ActivityLog` transaccional en la misma `$transaction` que el cambio; sin editar `Payment`, `CashMovement`, `InventoryMovement` ni `ActivityLog`.
- Días de negocio con `America/Lima` (`localDateOnly` de `attendance/time.utils.ts`).
- No añadir dependencias; no debilitar pruebas; migración aditiva aplicada con `pnpm db:deploy` + `pnpm prisma:generate`.
- Tras cambiar `@vintia/shared`: `pnpm --filter @vintia/shared build`.

## Review Focus

- Abono durante/o después de una devolución fiada: `paidAmount` bruto + `refundedAmount` debe cuadrar con `PaymentRefund` y no permitir pagar deudas `ANULADA` ni sobrepasar el saldo neto.
- Devolución con pago previo antes de fiar: nunca devolver más que `CustomerDebt.totalAmount` vigente ni crear egreso por la parte pagada antes de fiar.
- Reparto concurrente o con pagos previos: transacción atómica que no deje ítems duplicados/huérfanos ni mesas abiertas sin cuentas.
- Proveedor Apisperu con token inválido/caído/no encontrado: nunca filtrar el token ni guardar PII extra en auditoría; fallback manual funcional.
- Recordatorios repetidos por múltiples instancias o deudas ya pagadas: claim atómico por deuda/fase y saldo neto > 0.

---

### Task 1: Esquema Prisma, migración y contratos compartidos

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261227000005_fiados_posteriores/migration.sql`
- Modify: `packages/shared/src/enums.ts`
- Modify: `packages/shared/src/schemas.ts`
- Modify: `.env.example`, `deploy/vintia.env.example`

**Interfaces:**
- Produces: `DebtReminderKind` (`PROXIMA` | `VENCIDA`); `LocalSettings.debtReminderDaysBefore/debtOverdueGraceDays/blockNewDebtsWhenOverdue`; `CustomerDebt.refundedAmount/lastReminderAt/lastReminderKind`; `Check.parentCheckId`; `lookupDocumentSchema`/`LookupDocumentInput`; `returnCustomerDebtSchema`/`ReturnCustomerDebtInput`; `fiadoSplitSchema`/`FiadoSplitInput`; `listCustomerDebtsQuerySchema.due`.

- [ ] **Step 1: Migración y schema**

En `schema.prisma`: enum `DebtReminderKind`; campos en `LocalSettings`, `CustomerDebt` y relación `Check.parentCheck`/`childChecks` (`@relation("CheckReparto")`, índice `@@index([parentCheckId])`). Migration SQL equivalente:

```sql
CREATE TYPE "DebtReminderKind" AS ENUM ('PROXIMA', 'VENCIDA');
ALTER TABLE "LocalSettings"
  ADD COLUMN "debtReminderDaysBefore" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "debtOverdueGraceDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "blockNewDebtsWhenOverdue" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CustomerDebt"
  ADD COLUMN "refundedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "lastReminderAt" TIMESTAMP(3),
  ADD COLUMN "lastReminderKind" "DebtReminderKind";
ALTER TABLE "Check" ADD COLUMN "parentCheckId" INTEGER;
ALTER TABLE "Check" ADD CONSTRAINT "Check_parentCheckId_fkey"
  FOREIGN KEY ("parentCheckId") REFERENCES "Check"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Check_parentCheckId_idx" ON "Check"("parentCheckId");
```

- [ ] **Step 2: Enums/esquemas compartidos**

`DebtReminderKind` en `enums.ts`. En `schemas.ts`:
- `lookupDocumentSchema`: `{ documentType: z.enum([DocumentType.DNI, DocumentType.RUC]), documentNumber: customerDocumentNumberSchema }` + `superRefine(refineCustomerDocument)`; export `LookupDocumentInput`.
- `returnCustomerDebtSchema = returnTakeawaySaleSchema` (export `ReturnCustomerDebtInput`).
- `fiadoSplitSchema`: `entries` 1..20 de `{ customerId? | newCustomer?, guestId?, dueDate?, notes?, items: [{ orderItemId, quantity }] }` con XOR cliente y al menos un ítem único por entrada; export `FiadoSplitInput`.
- `listCustomerDebtsQuerySchema`: `due: z.enum(['por_vencer', 'vencida']).optional()`.
- `updateLocalSettingsSchema`: `debtReminderDaysBefore` y `debtOverdueGraceDays` enteros 0..30 opcionales; `blockNewDebtsWhenOverdue` booleano opcional.

- [ ] **Step 3: Aplicar y compilar**

Run: `pnpm db:deploy`, `pnpm prisma:generate`, `pnpm --filter @vintia/shared build`, `pnpm typecheck`.
Expected: migración aplicada y typecheck OK (tras adaptar el resto en tareas siguientes).

- [ ] **Step 4: Commit**

```bash
git add apps/api/prisma packages/shared .env.example deploy/vintia.env.example
git commit -m "feat(fiados): esquema y contratos base de fiados posteriores"
```

### Task 2: Consulta DNI/RUC con Apisperu y caché

**Files:**
- Create: `apps/api/src/fiados/apisperu-identity-lookup.ts`
- Create: `apps/api/src/fiados/document-lookup-cache.ts`
- Modify: `apps/api/src/common/redis/redis.service.ts` (añadir `set(key, value, ttlMs)`)
- Modify: `apps/api/src/fiados/fiados.service.ts`, `fiados.controller.ts`, `fiados.module.ts`
- Test: `apps/api/test/infra.test.ts` (`ApisperuIdentityLookup`, `DocumentLookupCache`), `apps/api/test/business.test.ts` (endpoint 400/403/503)

**Interfaces:**
- Produces: `IDENTITY_LOOKUP` token, `IdentityLookupProvider { lookup(type: 'DNI'|'RUC', number: string): Promise<IdentityLookupResult> }`, `ApisperuIdentityLookup(config: Pick<ConfigService, 'get'>)`; `DocumentLookupCache` (`get(key)`, `set(key, value)` con TTL 24 h, memoria + Redis); `FiadosService.lookupDocument(input, actor, meta)`; `POST /api/clientes/consultar-documento` (`@RequireAnyPermissions(fiados.clientes.gestionar, fiados.autorizar)`, `@Idempotent()`, HTTP 200).

- [ ] **Step 1: Tests del proveedor y caché**

En `test/infra.test.ts`: servidor `node:http` local que responda DNI/RUC/404/500 y verifique `token`; `ApisperuIdentityLookup` con `new ConfigService({ APISPERU_TOKEN, APISPERU_BASE_URL })` devuelve nombre+address en RUC, lanza `NotFoundException` en 404/`success:false` y `ServiceUnavailableException` en 500 o sin token. `DocumentLookupCache` guarda/lee por clave y devuelve `null` para otra.
Run: `pnpm --filter @vintia/api test` (los tests nuevos deben fallar antes de implementar; para correr solo un archivo usar `dotenv -e ../../.env -- tsx --test --test-concurrency=1 test/infra.test.ts`).

- [ ] **Step 2: Implementar proveedor y caché**

`ApisperuIdentityLookup`: lee `APISPERU_TOKEN`/`APISPERU_BASE_URL` (default `https://dniruc.apisperu.com/api/v1`), `fetch` con `AbortSignal.timeout(8000)`, parsea DNI (`nombres apellidoPaterno apellidoMaterno`) y RUC (`razonSocial`, `direccion`, `nombreComercial`, `estado`, `condicion`), traduce `404` o `{ success: false }` con mensaje de no encontrado a `NotFoundException`, resto a `ServiceUnavailableException` con mensaje accionable (sin token). `RedisService.set` con `SET key value PX ttl`.

- [ ] **Step 3: Endpoint y auditoría**

`FiadosService.lookupDocument`: valida documento, consulta caché por `branchId+tipo+número` (clave Redis con hash SHA-256), llama al proveedor en miss y cachea 24 h; devuelve `{ documentType, documentNumber, name, address, commercialName, status, condition, cached }`; registra `ActivityLog` `customer.document.lookup` con documento enmascarado (`45****01`) y `cached` (sin respuesta completa). Controlador con validación Zod y `@HttpCode(200)`. Registrar `DocumentLookupCache` y `{ provide: IDENTITY_LOOKUP, useFactory: (config) => new ApisperuIdentityLookup(config), inject: [ConfigService] }` en `FiadosModule`.

- [ ] **Step 4: Tests de endpoint en `business.test.ts`**

`POST /clientes/consultar-documento`: DNI inválido `400`; usuario sin permiso `403`; con token no configurado `503` (si `process.env.APISPERU_TOKEN` está vacío) y no guarda cliente. Run: `pnpm --filter @vintia/api test` (suite en verde).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src apps/api/test
git commit -m "feat(fiados): consulta DNI/RUC con Apisperu y cache"
```

### Task 3: Configuración y vencimiento de deudas (avisos, filtros, bloqueo)

**Files:**
- Modify: `apps/api/src/configuration/configuration.service.ts`
- Modify: `apps/api/src/common/events/domain-events.ts`
- Modify: `apps/api/src/notifications/notifications.service.ts`
- Create: `apps/api/src/fiados/debt-reminders.service.ts`
- Create: `apps/api/src/fiados/debt-reminders.scheduler.ts`
- Modify: `apps/api/src/fiados/fiados.service.ts`, `fiados.module.ts`
- Test: `apps/api/test/business.test.ts`

**Interfaces:**
- Produces: `LocalSettingsResponse.debtReminderDaysBefore/debtOverdueGraceDays/blockNewDebtsWhenOverdue`; `CustomerDebtResponse.refundedAmount/urgency/daysUntilDue/items`; `CustomerDebtUrgency = 'POR_VENCER' | 'VENCIDA'`; `DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER` + `CustomerDebtReminderEvent`; `DebtRemindersService.sendDueReminders(now?: Date): Promise<{ proxima: number; vencida: number }>`; `DebtRemindersScheduler` (`@Cron(CronExpression.EVERY_HOUR)`, lock Redis `vintia:cron:debt-reminders:<hour>`); `GET /api/fiados?due=por_vencer|vencida`.

- [ ] **Step 1: Configuración**

`LocalSettingsResponse` y `toResponse`/`updateLocal` con los 3 campos nuevos (schema ya en Task 1).

- [ ] **Step 2: Fórmulas de deuda y filtros**

En `FiadosService`: `debtBalance = max(0, total - paid + refunded)`, actualizar `toCustomerDebtResponse` (incluye `refundedAmount`, `balance`, `urgency`, `daysUntilDue`, `items` del check), `toCustomerResponse`, `lockCustomerForDebt` y `payDebt` (`ANULADA` rechaza, saldo con `refundedAmount`). `debtTimingForBranch(db, branchId)` lee settings (defaults 3/0/false) y `localDateOnly(new Date(), 'America/Lima')`; `urgency`: `VENCIDA` si `dueDate < hoy`; `POR_VENCER` si `hoy <= dueDate <= hoy + debtReminderDaysBefore`; solo deudas `PENDIENTE`/`PARCIAL` con saldo > 0. `listDebts` aplica `due` con `AND` sobre `status in [PENDIENTE, PARCIAL]` y `dueDate`. `attachDebtToCheck` bloquea con `409` si `blockNewDebtsWhenOverdue` y el cliente tiene deuda vencida con saldo neto > 0.

- [ ] **Step 3: Recordatorios y notificación**

`DebtRemindersService.sendDueReminders(now)`: por cada `LocalSettings`, calcula `hoy`, ventana y corte con gracia; candidatos `PROXIMA` (`lastReminderKind: null`, `dueDate` en ventana) y `VENCIDA` (`lastReminderKind: { not: 'VENCIDA' }`, `dueDate < hoy - gracia`); por deuda con saldo > 0 hace claim atómico (`updateMany` condicional), registra `ActivityLog` `customer.debt.reminder` (actor `SYSTEM`, `Sistema`) y encola `CUSTOMER_DEBT_REMINDER` con `outbox.enqueueInTx` en la misma transacción. `NotificationService.handleDebtReminder`: `resolveByPermission(branchId, PERMISSIONS.fiados.ver)`, título/body según `kind` y `dispatch` con `url: '/fiados'`. `DebtRemindersScheduler` con lock Redis como `OrdersScheduler`.

- [ ] **Step 4: Tests de integración**

En `business.test.ts`: `PATCH/GET /configuracion/local` devuelve y guarda los 3 campos (validación 31 → 400). Crear deudas fiadas con `dueDate` pasada/en ventana; con bloqueo `true` un nuevo fiado del cliente responde `409` y no descuenta stock; con `false` permite. Instanciar `new DebtRemindersService(prisma as unknown as PrismaService, outbox, activity)` y ejecutar `sendDueReminders(new Date('2027-01-15T15:00:00.000Z'))` con deudas `dueDate` `2027-01-16` (PROXIMA) y `2027-01-10` (VENCIDA): una fila `OutboxEvent` `customer.debt.reminder` por deuda, audición `customer.debt.reminder`, segunda ejecución no duplica. `GET /fiados?due=vencida` y `due=por_vencer` filtran y exponen `urgency`/`daysUntilDue`. Run: `pnpm --filter @vintia/api test`.

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(fiados): vencimiento, avisos y bloqueo configurable"
```

### Task 4: Devolución parcial de ventas fiadas con reembolso

**Files:**
- Modify: `apps/api/src/fiados/fiados.service.ts`, `fiados.controller.ts`
- Modify: `apps/api/src/notifications/notifications.service.ts` (si aplica doc)
- Test: `apps/api/test/business.test.ts`

**Interfaces:**
- Produces: `POST /api/fiados/:id/devoluciones` (`fiados.cobrar`, `@Idempotent()`, HTTP 200) → `CustomerDebtResponse`; `FiadosService.returnDebt(debtId, input: ReturnCustomerDebtInput, actor, meta)`.

- [ ] **Step 1: Implementar `returnDebt`**

Lock `CustomerDebt` → `Check` → productos (`lockStockProducts`) → caja solo si hay excedente (`lockOpenCashRegister`). Validar ítems únicos/no anulados/cantidad ≤ línea, `Check.status === 'PAGADA'`, `importeDevuelto <= debt.totalAmount` (`409` si excede). Calcular por línea `newLineTotal/newIgv/newTaxable` proporcional (mismo cálculo que `TakeawayService.returnItems`) y `ANULADO` al quedar en 0; devolver stock (`StockLevel` increment + `InventoryMovement` `REVERSA`). `nuevoTotal = debt.totalAmount - devuelto`; `excedente = max(0, (paidAmount - refundedAmount) - nuevoTotal)`; si `excedente > 0` repartir FIFO inverso sobre `CustomerDebtPayment` (desc por id) descontando `PaymentRefund` existentes por `paymentId`, creando por tramo `PaymentRefund` + `CashMovement` `EGRESO` con el medio del abono; `refundedAmount += excedente`; estado según fórmulas del spec. Actualizar `Check.total` (suma de líneas restantes), `Check.refundedAmount += importeDevuelto` y `ANULADA` si no quedan ítems activos. Auditar `customer.debt.returned`. Devolver deuda fresca mapeada.

- [ ] **Step 2: Endpoint**

`@Post(':id/devoluciones') @HttpCode(200) @RequirePermissions(PERMISSIONS.fiados.cobrar) @Idempotent()` con `ZodValidationPipe(returnCustomerDebtSchema)`.

- [ ] **Step 3: Tests de integración**

En `business.test.ts`: venta fiada mostrador 5×20=100, abonos 40 EFECTIVO y 35 YAPE (PARCIAL); devolver 3 (60) → total 40, paid 75, refunded 35, balance 0, status PAGADA; `PaymentRefund` 35 contra el Payment YAPE + `CashMovement` `EGRESO`; stock +3; ítem qty 2; replay con mismo `Idempotency-Key` no duplica. Cerrada la caja, devolver con excedente → `409`, stock/deuda intactos; reabrir caja y devolver 2 restantes (40) → reembolso EFECTIVO 40, deuda/venta ANULADA, balance 0; `GET /caja/actual` concilia por medio. Devolución mayor al saldo fiado → `409`. Auditoría `customer.debt.returned`. Run: `pnpm --filter @vintia/api test`.

- [ ] **Step 4: Commit**

```bash
git add apps/api
git commit -m "feat(fiados): devolucion parcial de fiados con reembolso en caja"
```

### Task 5: Reparto de cuenta fiada por comensal (subcuentas)

**Files:**
- Modify: `apps/api/src/fiados/fiados.service.ts`, `fiados.controller.ts`
- Modify: `apps/api/src/tables/table.types.ts` (`checkInclude` con `refundedAmount` y cálculo de balance)
- Test: `apps/api/test/business.test.ts`

**Interfaces:**
- Produces: `SplitFiadoResponse { parent: CheckResponse; checks: CheckResponse[] }`; `FiadosService.fiarSplitCheck(checkId, input: FiadoSplitInput, actor, meta)`; `POST /api/cuentas/:id/fiar-repartido` (`fiados.autorizar`, `@Idempotent()`, HTTP 200); `attachDebtToCheck` acepta `source: 'reparto'`.

- [ ] **Step 1: Implementar `fiarSplitCheck`**

Transacción: `lockSessionRow` → `lockCheckRow`; validar sesión abierta, check `ABIERTA`, sin pagos previos, sin ítems bloqueantes, ítems activos; validar reparto exacto (cada ítem activo cubierto por cantidades iguales a `item.quantity`, sin duplicados internos, `guestId` de la sesión); caja abierta requerida. Por entrada: resolver cliente (`resolveFiadoCustomer`), crear `Check` hijo con `parentCheckId`, `guestId`, mover ítems completos (`update checkId`) o dividir parcialmente (proporcional a cantidad con remanente exacto en la última participación; prohibido parcial con descuento de producto; copiar snapshot incluyendo `splitFromId`), calcular total hijo, marcarlo `PAGADA`/`closedAt`; `attachDebtToCheck` con `source: 'reparto'`, `amount = total hijo`, vencimiento/notas de la entrada; etiquetar hijo con nombre del cliente. Padre: `total 0`, `PAGADA`, `closedAt`; si no quedan checks `ABIERTA` en la sesión, cerrar sesión y liberar mesa (`LIBRE`/`INACTIVA`) + auditoría `table.session.closed` + outbox `TABLE_SESSION_CLOSED`. Auditoría `check.fiado_split` en el padre y `customer.debt.created` por cada deuda. Devolver padre + hijos con `checkInclude`.

- [ ] **Step 2: Endpoint**

`@Post(':id/fiar-repartido') @HttpCode(200) @RequirePermissions(PERMISSIONS.fiados.autorizar) @Idempotent()` en `CuentasFiadoController`.

- [ ] **Step 3: Tests de integración**

En `business.test.ts`: mesa con sesión SHARED y pedidos entregados (producto A 2×20, producto B 1×20 = 60); reparto inválido (faltan cantidades) → `400` sin cambios; con límite de crédito insuficiente en una entrada → `409` y rollback (stock/deudas/cuenta intactos); subir límite y reintentar con cliente existente + cliente nuevo → `200`: padre `PAGADA` total 0, 2 hijos `PAGADA` con `parentCheckId` y deudas 40/20, sesión cerrada y mesa `LIBRE`, ítem A dividido en 2 líneas, B movido, sin `Payment`, auditoría `check.fiado_split` y 2 `customer.debt.created`; abonar deuda 1 no afecta deuda 2. Caso con pago previo en la cuenta → `409`. Run: `pnpm --filter @vintia/api test`.

- [ ] **Step 4: Commit**

```bash
git add apps/api
git commit -m "feat(fiados): reparto de cuenta fiada por comensal"
```

### Task 6: Panel admin (configuración, consulta documento, devoluciones y reparto)

**Files:**
- Modify: `apps/admin/src/lib/types.ts`
- Modify: `apps/admin/src/pages/ConfigPage.tsx`
- Modify: `apps/admin/src/pages/FiadosPage.tsx`
- Modify: `apps/admin/src/pages/TableDetailPage.tsx`
- Create: `apps/admin/src/components/SplitFiadoDialog.tsx`

**Interfaces:**
- Consumes: endpoints y campos de Tareas 2–5; `newIdempotencyKey`, `api`, `errorMessage`, `Combobox`, `Dialog`, `Badge`, `Field`, `Input`, `Select`, `QuantityInput`.

- [ ] **Step 1: Tipos y configuración**

`LocalSettingsResponse` con los 3 campos; `CustomerDebtResponse` con `refundedAmount`, `urgency`, `daysUntilDue`, `items`; `DocumentLookupResponse`. En `ConfigPage.tsx`: campos en `ConfigForm`/`toForm`/validación (enteros 0–30), payload PATCH y tarjeta "Fiados" con 2 inputs + `SettingRow` para `blockNewDebtsWhenOverdue`.

- [ ] **Step 2: `/fiados` — filtro de vencimiento, devoluciones y consulta de documento**

Filtro `due` (`Todos`/`Por vencer`/`Vencidas`) en query y select; badge/texto de vencimiento (`Vencida`, `Vence hoy`, `Vence en N días`); mostrar `refundedAmount` si > 0. Botón **Devolver productos** (si `fiados.cobrar`, deuda no `ANULADA` y hay ítems activos) con diálogo de checkboxes/cantidades/motivo → `POST /fiados/:id/devoluciones`, invalidar `fiados`, `clientes`, `cash`, `products`, `stock`, `dashboard`. En el diálogo de cliente, botón **Consultar DNI/RUC** (solo DNI/RUC) → `POST /clientes/consultar-documento` que rellena nombre/dirección; error visible sin bloquear la carga manual.

- [ ] **Step 3: Reparto por comensal en mesa**

`SplitFiadoDialog`: recibe `check`, `items` activos del check e invitados de la sesión; crea participaciones por invitado (preasignando ítems con `createdByGuestId`) y una participación para ítems sin comensal; permite agregar/quitar participaciones, asignar cantidades por ítem a cada una, elegir cliente existente (`/clientes?page=1&pageSize=100&isActive=true`) o cliente nuevo, vencimiento y nota; valida suma exacta por ítem; envía `POST /cuentas/:id/fiar-repartido`; invalida `mesas`, `fiados`, `clientes`, `orders`. En `TableDetailPage.tsx`: botón **Fiar por comensal** junto a **Fiar** para cuentas `ABIERTA` sin pagos con al menos un ítem activo.

- [ ] **Step 4: Verificar**

Run: `pnpm typecheck`, `pnpm lint`, `pnpm --filter @vintia/admin build`, `pnpm --filter @vintia/customer build`. Expected: sin errores.

- [ ] **Step 5: Commit**

```bash
git add apps/admin
git commit -m "feat(admin): vencimientos, devoluciones, consulta DNI/RUC y reparto de fiados"
```

### Task 7: Documentación y verificación final

**Files:**
- Create: `docs/decisions/ADR-039-fiados-posteriores.md`
- Modify: `docs/permisos.md`, `AGENTS.md`, `README.md`, `docs/estado-proyecto.md`, `docs/pendientes.md`
- Test: suite completa

- [ ] **Step 1: Documentar**

ADR-039 con decisiones confirmadas (Apisperu, avisos+bloqueo, `refundedAmount`/FIFO inverso, subcuentas con `parentCheckId`, sin permisos nuevos). `docs/permisos.md`: endpoints `POST /clientes/consultar-documento`, `POST /fiados/:id/devoluciones`, `POST /cuentas/:id/fiar-repartido`, filtro `due`, config; estado en `estado-proyecto.md`/`AGENTS.md`; quitar pendientes resueltos de `docs/pendientes.md`.

- [ ] **Step 2: Verificación final**

Run: `pnpm --filter @vintia/shared build`; `pnpm check:fast`; `pnpm lint`; `pnpm --filter @vintia/api build`; `pnpm --filter @vintia/admin build`; `pnpm --filter @vintia/customer build`; reiniciar API dev y `pnpm --filter @vintia/api test` (suite completa en verde); probar `GET /api/health`.

- [ ] **Step 3: Commit**

```bash
git add docs README.md AGENTS.md
git commit -m "docs(fiados): ADR-039, permisos y estado del bloque de fiados"
```
