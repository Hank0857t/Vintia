# ADR-040: Facturación electrónica (Apisperu), ticket interno 58/80 mm y bandeja SUNAT

Fecha: 2026-12-27
Estado: aceptado
Contexto: `docs/superpowers/specs/2026-12-27-facturacion-electronica-tickets-design.md`,
plan `docs/superpowers/plans/2026-12-27-facturacion-electronica-tickets.md`.

## Decisión

1. **Proveedor Apisperu Facturación.** Nuevo módulo `billing` con `BILLING_PROVIDER`
   (`ApisperuBillingProvider`, `https://facturacion.apisperu.com/api/v1`). Usa
   `APISPERU_BILLING_TOKEN` (token de empresa sin caducidad) o
   `APISPERU_BILLING_USERNAME`/`APISPERU_BILLING_PASSWORD` (login JWT 24 h cacheado y
   reintento único en 401), timeout de 20 s, `POST /invoice/send`, `GET /invoice/status`
   para reintentos y `POST /invoice/pdf` bajo demanda. El alta de la empresa (certificado
   PEM, SOL, logo) se hace una vez en Apisperu; Vintia solo guarda los datos fiscales del
   local en `LocalSettings`.
2. **Comprobante por venta.** `POST /api/cuentas/:id/cobrar` (solo pago final) y
   `POST /api/mostrador/ventas` (pago, no fiado) aceptan `billing: { documentType:
   'BOLETA'|'FACTURA', customerId? | newCustomer? }`. La creación del `BillingDocument`
   (`PENDIENTE`) + `BillingDocumentItem` con snapshot fiscal (incluye `taxAffectation` y
   `quantity Decimal(14,3)`), la auditoría `billing.document.created` y el evento outbox
   `billing.document.requested` ocurren en la misma transacción del pago. El correlativo se
   reserva con `SELECT ... FOR UPDATE` sobre `DocumentSeries`. Proveedor no configurado o
   datos fiscales incompletos revierten el cobro (`503`/`409`).
3. **Estados y reintentos.** `PENDIENTE` → `EN_PROCESO` → `ACEPTADO`/`RECHAZADO`;
   `ANULADO` reservado a descarte de un `RECHAZADO`. El XML se guarda en
   `apps/api/storage/billing/<id>.xml`; el PDF se genera bajo demanda con Apisperu y se
   sirve por `GET /api/comprobantes/:id/pdf`; el XML por `/xml`. Si falla la red, el
   documento vuelve a `PENDIENTE` y el outbox reintenta; antes de reenviar tras un
   reintento se consulta `/invoice/status` y se adopta el CDR aceptado sin duplicar.
4. **Boleta consumidor final y factura.** Boleta sin cliente usa snapshot sin documento
   (`customerDocumentType/Number` nullable) y payload Apisperu `tipoDoc "0"`, `numDoc
   "0"`, `rznSocial "Clientes Varios"`. La factura exige cliente con RUC (existente o
   nuevo). Los montos se calculan sumando los ítems activos (netos tras devoluciones
   parciales), no `Check.total`.
5. **Bandeja `/comprobantes`.** Pestaña **Ventas para SUNAT** (`GET
   /api/comprobantes/ventas`): ventas `PAGADA` con al menos un `Payment`, deuda fiada
   `PAGADA` o inexistente, ítems activos con importe > 0; el periodo Día/Semana/Mes filtra
   por fecha de cobro (`MAX(Payment.createdAt)`) y admite filtro por producto y estado.
   `POST /api/comprobantes/emitir` (`facturacion.emitir`, idempotente, hasta 20 ventas)
   crea una boleta por venta (consumidor final o cliente del check) o una factura con
   cliente RUC. Pestaña **Comprobantes** lista, detalla, descarga XML/PDF, reintenta y
   descarta rechazados.
6. **Ticket interno 58/80 mm.** `LocalSettings` suma `ticketPaperWidth` (58|80, default 80)
   y `autoPrintTicket` (default true), expuestos en `/auth/me`. El panel genera un HTML
   compartido (`apps/admin/src/lib/ticket.ts`) con `@page size: <ancho>mm auto` y lo imprime
   con un iframe oculto; autoimprime al pasar un check a `PAGADA` sin comprobante (cobro de
   mesa, Mostrador pagado o fiado, fiar mesa) y permite reimprimir desde mesa, Mostrador y
   la bandeja. Límite conocido: el navegador muestra su diálogo de impresión salvo
   impresión silenciosa configurada en la caja; ESC/POS queda para después.
7. **Notas de crédito fuera de esta fase.** Mientras no existan, anular o devolver una venta
   con comprobante vigente (`PENDIENTE`, `EN_PROCESO`, `ACEPTADO` o `RECHAZADO` no
   descartado) responde `409` (`assertNoActiveBillingDocument` en Mostrador y devolución
   fiada). Un `RECHAZADO` se puede descartar (`POST /api/comprobantes/:id/descartar`) para
   liberar la venta.

## Consecuencias

- Migración aditiva `20261227000006_billing_electronica` (`LocalSettings.ticketPaperWidth`,
  `autoPrintTicket`; `BillingDocument.customerDocumentType/Number` nullable e
  `issuerTradeName`; `BillingDocumentItem.quantity DECIMAL(14,3)` y `taxAffectation`).
- Permisos nuevos `facturacion.ver` y `facturacion.emitir` (seed: 112 nodos, 73 hojas; rol
  demo `Cajero` recibe ambos). La emisión en cobros exige `facturacion.emitir` con chequeo
  `can()`.
- Variables nuevas: `APISPERU_BILLING_BASE_URL`, `APISPERU_BILLING_TOKEN`,
  `APISPERU_BILLING_USERNAME`, `APISPERU_BILLING_PASSWORD`.
- Una cuenta Apisperu (empresa/RUC) por despliegue; multi-local con RUC distinto requerirá
  credenciales por local.
- Archivos XML/PDF en `apps/api/storage/billing/` (ignorado por git).
- Suite de integración **78/78 OK** con proveedor falso in-process y servidor HTTP falso.
