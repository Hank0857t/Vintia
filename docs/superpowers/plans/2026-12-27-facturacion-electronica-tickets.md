# Facturación electrónica y tickets internos 58/80 mm — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Emitir boletas/facturas electrónicas con Apisperu desde el cobro o la bandeja por periodo, imprimir tickets internos 58/80 mm con autoimpresión/reimpresión y bloquear anulaciones con comprobante vigente.

**Architecture:** Nuevo módulo `billing` (interfaz `BILLING_PROVIDER` + `ApisperuBillingProvider`, `BillingService`, outbox `billing.document.requested`) integrado en las transacciones de cobro de `ChecksService`/`TakeawayService`; ruta `/comprobantes` con bandeja de ventas cobradas y documentos; ticket HTML compartido en el panel.

**Tech Stack:** NestJS 11, Prisma 6/PostgreSQL, Zod compartido (`@vintia/shared`), React + TanStack Query, `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-27-facturacion-electronica-tickets-design.md`

## Global Constraints

- TypeScript estricto sin `any` en producción; dinero con `Prisma.Decimal` y helpers de `common/money.ts`.
- Escrituras del personal con `@Idempotent()`; permisos con `@RequirePermissions`/chequeo `can()` para el permiso condicional de facturación.
- `ActivityLog` y outbox (`OutboxService.enqueueInTx`) dentro de la misma transacción que el cambio.
- No debilitar pruebas; no añadir dependencias; migración aditiva con `pnpm db:deploy` + `pnpm prisma:generate`.
- Fechas de negocio en `America/Lima` (`localDateOnly`, `resolveDateRange`); snapshots fiscales inmutables en `BillingDocument`/`BillingDocumentItem`.

## Review Focus

- Cobro con `billing` cuando el proveedor no está configurado o faltan datos fiscales: la transacción completa debe revertirse (sin `Payment`/stock) y responder `503`/`409`.
- Dos cobros concurrentes del mismo local/tipo/serie no deben repetir correlativo; un check con documento vigente no se re-factura.
- Timeout tras enviar al proveedor: el reintento debe consultar `/invoice/status` y adoptar CDR aceptado sin duplicar.
- Anulaciones/devoluciones de ventas con comprobante `PENDIENTE`/`EN_PROCESO`/`ACEPTADO`/`RECHAZADO` no descartado deben responder `409`; ventas con devolución parcial previa se facturan por el neto de ítems activos.
- Boleta consumidor final sin DNI y factura sin RUC rechazada; venta fiada impaga excluida de la bandeja y fiada pagada incluida por fecha de último pago.

---

### Task 1: Esquema, migración, permisos y contratos compartidos

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `packages/shared/src/enums.ts`, `packages/shared/src/permissions.ts`, `packages/shared/src/schemas.ts`, `.env.example`, `deploy/vintia.env.example`
- Create: `apps/api/prisma/migrations/20261227000006_billing_electronica/migration.sql`

**Interfaces:** `LocalSettings.ticketPaperWidth/autoPrintTicket`; `BillingDocument.customerDocumentType?/customerDocumentNumber?/issuerTradeName?`; `BillingDocumentItem.quantity Decimal(14,3)/taxAffectation`; `PERMISSIONS.facturacion.ver/emitir`; `billingRequestSchema`, `emitBillingSchema`, `listBillingDocumentsQuerySchema`, `listBillingSalesQuerySchema`; `chargeCheckSchema.billing?`, `createTakeawaySaleSchema.billing?`; `updateLocalSettingsSchema.ticketPaperWidth/autoPrintTicket`.

- [ ] Migración SQL aditiva (enum `TaxAffectation` existente), `prisma generate` + `db:deploy` + build shared.
- [ ] Permisos nuevos en `PERMISSIONS` y `PERMISSION_TREE`; seed demo `Cajero` recibe `facturacion.ver` y `facturacion.emitir`.
- [ ] Esquemas Zod: `billingRequestSchema` (BOLETA admite consumidor final/cliente; FACTURA exige cliente con RUC en `newCustomer` o `customerId`), `emitBillingSchema.entries` 1..20 con `checkId`, queries de documentos/ventas, config de ticket.
- [ ] Variables `.env`: `APISPERU_BILLING_BASE_URL`, `APISPERU_BILLING_TOKEN`, `APISPERU_BILLING_USERNAME`, `APISPERU_BILLING_PASSWORD`.

### Task 2: Proveedor Apisperu Facturación + mapeo de comprobante

**Files:**
- Create: `apps/api/src/billing/billing-provider.ts`, `apps/api/src/billing/apisperu-billing.provider.ts`, `apps/api/src/billing/billing-payload.ts`
- Test: `apps/api/test/infra.test.ts`

**Interfaces:** `BILLING_PROVIDER` token; `BillingProvider { isConfigured(); sendInvoice(payload): Promise<BillingProviderResult>; getInvoiceStatus({tipo,serie,numero,ruc}): Promise<BillingProviderResult | null>; getInvoicePdf(payload): Promise<Buffer> }`; errores `BillingTransientError`; `buildApisperuInvoicePayload(doc)`.

- [ ] Tests de servidor HTTP falso: login + caché de token, token de empresa estático, `POST /invoice/send` aceptado/rechazado/400, `GET /invoice/status`, `POST /invoice/pdf`, timeout/red; mapeo consumidor final (`0/0/Clientes Varios`), DNI/RUC/CE/pasaporte, IGV/exonerado/inafecto/exportación/gratuito, cantidad decimal, leyenda en letras.
- [ ] Implementar `ApisperuBillingProvider` (fetch con `AbortSignal.timeout(20000)`, Bearer, reintento único en 401 para login) y `billing-payload.ts`.
- [ ] Run `pnpm --filter @vintia/api test` (infra) y typecheck.

### Task 3: `BillingService`, outbox, controlador y guardas

**Files:**
- Create: `apps/api/src/billing/billing.service.ts`, `billing.controller.ts`, `billing.module.ts`, `billing-guards.ts`
- Modify: `apps/api/src/app.module.ts`, `common/events/domain-events.ts`, `configuration/configuration.service.ts`, `auth/auth.service.ts`

**Interfaces:** `BillingService.isConfigured()`; `createForCheckInTx(tx, params)` (snapshot+correlativo atómico+auditoría+outbox); `processDocument(id)`; `emitFromSales(input, actor, meta)`; `retry(id, actor, meta)`; `discard(id, actor, meta)`; `listDocuments`, `getDocument`, `listSales`; `getXml`, `getPdf`; `assertNoActiveBillingDocument(db, checkId)`; endpoints `/api/comprobantes*`; `DOMAIN_EVENTS.BILLING_DOCUMENT_REQUESTED`; settings de ticket en `/auth/me`.

- [ ] Implementar servicio y controlador con permisos (`facturacion.ver` / `facturacion.emitir` o chequeo `can()`), endpoints y listener outbox (si `!isConfigured()` no toca el documento).
- [ ] Config local y `/auth/me`: `ticketPaperWidth` (58/80), `autoPrintTicket`.
- [ ] Guardas `assertNoActiveBillingDocument` en `TakeawayService.returnItems/annul` y `FiadosService.returnDebt`.
- [ ] Auditoría: `billing.document.created|accepted|rejected|retried|discarded|pdf_generated`.

### Task 4: Cobro de mesa y Mostrador con comprobante

**Files:**
- Modify: `apps/api/src/tables/checks.service.ts`, `tables/table.types.ts`, `tables/tables.module.ts`, `takeaway/takeaway.service.ts`, `takeaway/takeaway.module.ts`
- Test: `apps/api/test/business.test.ts`

**Interfaces:** `ChargeCheckInput.billing?`; `CreateTakeawaySaleInput.billing?`; `CheckResponse.billing?`; `TakeawaySaleResponse.billing`; `createForCheckInTx` invocado en la misma transacción del pago.

- [ ] `ChecksService.pay`: valida permiso `facturacion.emitir`, solo pago que completa la cuenta, crea documento en la transacción antes de devolver; tras commit intenta `processDocument` y adjunta `billing` a la respuesta.
- [ ] `TakeawayService.create`: igual para ventas pagadas; rechaza `billing` con fiado; la lista y respuestas exponen `billing`.
- [ ] Tests de integración: proveedor no configurado revierte pago/stock (`503`), factura sin RUC `400`, pago parcial con billing `400`, permisos `403`, snapshot/ítems/correlativo, auditoría; flujo completo con proveedor falso in-process (`emitFromSales`, `processDocument` aceptado/rechazado/transitorio, XML/PDF, reintento con status, descarte, bloqueo de anulación/devolución, correlativos concurrentes, bandeja por periodo/producto, fiado impago excluido y pagado incluido).

### Task 5: Panel — tickets 58/80 mm, configuración y `/comprobantes`

**Files:**
- Create: `apps/admin/src/lib/ticket.ts`, `apps/admin/src/components/BillingFields.tsx`, `apps/admin/src/pages/ComprobantesPage.tsx`
- Modify: `apps/admin/src/lib/types.ts`, `pages/ConfigPage.tsx`, `pages/MostradorPage.tsx`, `pages/TableDetailPage.tsx`, `routes.config.tsx`, `lib/nav-sections.ts`, `guides.config.ts` (si aplica)

**Interfaces:** `buildInternalTicketHtml`, `printHtmlDocument`, `printInternalTicket`; `BillingFields` + `EMPTY_BILLING_SELECTION` + `billingSelectionPayload`; `ComprobantesPage` ruta `/comprobantes`.

- [ ] `ticket.ts`: generador HTML 58/80 mm + impresión por iframe; reemplaza ticket local de Mostrador; autoimpresión al cobrar/cerrar/fiar sin comprobante según `autoPrintTicket`; reimpresión en mesa, Mostrador y bandeja.
- [ ] `ConfigPage`: tarjeta **Ticket interno** (58/80, autoimpresión).
- [ ] `BillingFields` en diálogos de cobro de mesa (pago final) y Mostrador (pago, no fiado); muestra estado del comprobante tras cobrar (PDF/XML o aviso).
- [ ] `ComprobantesPage`: pestaña **Ventas para SUNAT** (periodo día/semana/mes, producto, estado, selección múltiple, emitir boletas, factura con RUC, polling de pendientes) y pestaña **Comprobantes** (filtros, detalle, XML/PDF, reintentar/descartar).
- [ ] Navegación/rutas con `facturacion.ver`; `pnpm typecheck`, `pnpm lint`, build admin.

### Task 6: Documentación y verificación final

**Files:** `docs/decisions/ADR-040-facturacion-electronica-y-tickets.md`, `docs/permisos.md`, `README.md`, `AGENTS.md`, `docs/estado-proyecto.md`, `docs/pendientes.md`.

- [ ] Documentar endpoints, permisos, configuración, límites (impresión del navegador, notas de crédito pendientes, una empresa por despliegue).
- [ ] Run: `pnpm check:fast`, `pnpm lint`, builds API/admin/customer, API dev reiniciada, `pnpm --filter @vintia/api test` suite completa; health check.
