# Diseño: facturación electrónica (Apisperu), tickets internos 58/80 mm y bandeja SUNAT

Fecha: 2026-12-27
Estado: aprobado por el usuario (listo para plan e implementación)

## Intención y por qué

Vintia ya cobra cuentas de mesa y ventas de Mostrador, pero no emite comprobantes
electrónicos ni imprime tickets internos en mesas. El negocio necesita:

1. Al cerrar/cobrar una cuenta o venta de Mostrador: si el cliente pide **boleta** o
   **factura**, capturar sus datos y emitir el comprobante electrónico por **Apisperu
   Facturación**; si no pide comprobante, imprimir automáticamente un **ticket interno**
   en ticketera térmica de **58/57 mm u 80 mm**.
2. Soportar ambos anchos de ticket, elegir si el ticket sale solo al cerrar/cobrar y poder
   reimprimirlo.
3. Una ruta nueva (**Comprobantes / Enviar a SUNAT**) para ver ventas cobradas por día,
   semana o mes, filtrar por producto y elegir qué ventas se envían a SUNAT, dejando fuera
   los productos preparados que el negocio decida no facturar.

El objetivo es cerrar el circuito fiscal sin romper la inmutabilidad de `Payment`,
`CashMovement`, `InventoryMovement` ni `ActivityLog`, y dejando rastro de cada envío.

## Estado actual relevante

- Existen `DocumentSeries` (seed crea `B001` boletas y `F001` facturas por local),
  `BillingDocument` y `BillingDocumentItem` con snapshot fiscal (base, IGV, total) pero sin
  uso todavía.
- `check.paid` ya se emite por el outbox. `Payment` y `Check` tienen snapshot de totales.
- `OrderItem` guarda snapshot fiscal (`taxAffectation`, `taxRate`, `priceIncludesIgv`,
  `taxableBase`, `igvAmount`, `lineTotal`), cantidad decimal y presentación.
- **Gaps de modelo:** `BillingDocument.customerDocumentType/Number` son obligatorios (no
  representan boleta a consumidor final sin DNI); `BillingDocumentItem.quantity` es `Int`
  (no admite cantidades decimales); `BillingDocumentItem` no guarda `taxAffectation`
  (necesario para el catálogo SUNAT 07); `LocalSettings` no tiene preferencias de ticket.
- El único ticket actual es el HTML de 80 mm impreso con `window.print()` en `/mostrador`.
  Las mesas no imprimen al cobrar; no hay ancho 58 mm ni reimpresión unificada.
- No hay módulo `billing`, proveedor SUNAT/PSE, permisos ni pantallas de comprobantes.
- Proveedor elegido: **Apisperu Facturación**
  (`https://facturacion.apisperu.com/api/v1`, OpenAPI adjunto por el usuario):
  `POST /auth/login` (JWT 24 h), `POST /companies` (empresa con certificado PEM, logo,
  credenciales SOL; devuelve token de empresa sin caducidad), `POST /invoice/send`
  (emite factura/boleta; devuelve `xml`, `hash`, `sunatResponse` con `cdrResponse` y
  `cdrZip`), `GET /invoice/status` (CDR por tipo/serie/número/RUC), `POST /invoice/pdf`
  (PDF), `POST /invoice/xml`, `POST /note/send`, `POST /summary/send`, `POST /voided/send`,
  entre otros.

## Decisiones aprobadas con el usuario

- **El comprobante es por venta (cuenta/check), no por producto.** Una boleta o factura
  incluye todos los ítems de esa venta. Un comprobante consolidado que mezcle varias ventas
  no se usa; cada venta seleccionada genera su propio `B001`/`F001`.
- **Preparados fuera de SUNAT solo cuando no hay comprobante**, o dividiendo la cuenta
  antes de cobrar (`Dividir cuenta` ya existe): una cuenta facturable y una cuenta interna.
- **La ruta por día/semana/mes es una bandeja de ventas cobradas**, con filtro por producto
  para decidir qué ventas se emiten; no se excluye un ítem dentro de una venta ni se
  reemite una venta ya facturada.
- **Proveedor:** Apisperu Facturación (adaptador `BillingProvider` + `ApisperuBillingProvider`,
  configurable por variables de entorno; pruebas con proveedor falso/servidor HTTP local).
- **Impresión:** ticket HTML imprimible desde el panel (iframe oculto + `window.print()`),
  con CSS para 58/57 mm y 80 mm; sin dependencias nuevas. La autoimpresión se controla por
  configuración del local y se dispara al completarse el pago/venta. Límite conocido: el
  navegador puede mostrar su diálogo de impresión salvo que la caja use impresión silenciosa
  (`--kiosk-printing` o configuración equivalente); ESC/POS directo queda para después.

## Objetivos

- Emitir boleta o factura electrónica al cobrar una cuenta de mesa (pago final) o una venta
  de Mostrador, con snapshot inmutable de cliente, emisor, ítems y totales.
- Correlativo atómico por local/tipo/serie; sin comprobantes duplicados ni saltos por
  carreras concurrentes.
- Cola confiable de envío con outbox, reintentos, consulta de estado antes de reenviar
  tras timeout y estados claros (`PENDIENTE`, `EN_PROCESO`, `ACEPTADO`, `RECHAZADO`).
- Guardar XML/PDF y respuesta del proveedor; descargar XML/PDF desde el panel.
- Imprimir ticket interno 58/80 mm automáticamente al cobrar si no se pidió comprobante,
  y permitir reimprimirlo.
- Bandeja por periodo con filtro por producto y emisión en lote de boletas (consumidor
  final o cliente de la venta) y factura individual con RUC.
- Permisos y auditoría completos; pruebas unitarias e integración.

## No objetivos (de esta fase)

- Notas de crédito/débito, comunicación de bajas y resúmenes diarios (se dejan para una
  fase posterior; mientras tanto se bloquean anulaciones/devoluciones de ventas con
  comprobante no anulado).
- Guías de remisión, retenciones, percepciones, detracciones y otros comprobantes.
- Gestión de empresas/certificados desde el panel (la empresa se registra en Apisperu; en
  Vintia solo se configuran token/credenciales por `.env` y datos fiscales del local).
- Impresión ESC/POS directa ni agente local de impresión.
- Multi-local con RUC/empresa distinta en el mismo despliegue: una cuenta Apisperu por
  despliegue; los datos fiscales del emisor se toman de `LocalSettings` del local.

## Enfoques evaluados

### Proveedor de facturación

- **A. Adaptador `BillingProvider` + `ApisperuBillingProvider` (elegido).** Interfaz
  angosta (`sendInvoice`, `getInvoiceStatus`, `getInvoicePdf`) inyectada por token
  `BILLING_PROVIDER`; el adaptador habla con `facturacion.apisperu.com/api/v1`, usa
  `APISPERU_BILLING_TOKEN` (token de empresa sin caducidad) o login
  `APISPERU_BILLING_USERNAME`/`APISPERU_BILLING_PASSWORD` (JWT 24 h cacheado), timeout de
  20 s y mapeo de errores de validación (`400` con `[{ message, field }]`) y de red.
  Permite pruebas con servidor HTTP falso y futuro cambio de proveedor sin tocar el
  servicio de facturación.
- **B. Integración directa a SUNAT (UBL + firma XML + SOAP).** Más trabajo y
  mantenimiento; no se elige.
- **C. Integrar un PSE específico directamente dentro de `BillingService`.** Acopla el
  dominio al proveedor; no se elige.

### Impresión térmica

- **A. HTML imprimible 58/80 mm desde el panel (elegida).** Un generador compartido
  (`apps/admin/src/lib/ticket.ts`) produce el ticket y se imprime con un iframe oculto;
  CSS `@page { size: 58mm auto | 80mm auto; margin: 0 }` y ancho fijo. Funciona con la
  impresora instalada en el sistema operativo y permite elegir ancho/autoimpresión en
  configuración. Límite: diálogo del navegador salvo impresión silenciosa configurada en
  la caja.
- **B. ESC/POS directo (WebUSB/Web Serial o agente local).** Impresión silenciosa y
  control total, pero requiere hardware compatible/permisos o instalar un agente y no es
  verificable en este entorno; queda para después.

## Modelo de datos y migración

Migración aditiva `20261227000006_billing_electronica`:

- `LocalSettings`:
  - `ticketPaperWidth Int @default(80)` (valores válidos 58 u 80).
  - `autoPrintTicket Boolean @default(true)`.
- `BillingDocument`:
  - `customerDocumentType DocumentType?` y `customerDocumentNumber String?` (nullable para
    boleta a consumidor final sin DNI; `customerName` sigue obligatorio y usa
    `"Consumidor final"` cuando no hay cliente).
  - `issuerTradeName String?` (nombre comercial del emisor en el snapshot; `issuerName`
    guarda la razón social).
- `BillingDocumentItem`:
  - `quantity` pasa de `Int` a `Decimal @db.Decimal(14, 3)` (`USING quantity::numeric`).
  - `taxAffectation TaxAffectation @default(GRAVADO)` (snapshot para el catálogo SUNAT 07).
- No se agregan tablas nuevas. `DocumentSeries.nextNumber` sigue siendo el correlativo;
  se reserva con lock de fila (`SELECT ... FOR UPDATE`) dentro de la transacción que crea
  el `BillingDocument`.

Estados de `BillingDocument`: `PENDIENTE` → `EN_PROCESO` → `ACEPTADO` / `RECHAZADO`;
`ANULADO` reservado para notas de crédito futuras. `PENDIENTE` con error de red puede
reintentarse; `RECHAZADO` admite reintento manual; `ACEPTADO` no se modifica ni reenvía.

## Flujos

### 1. Cobro con o sin comprobante

- **Solicitud de comprobante** (opcional en los endpoints de cobro):
  `billing: { documentType: 'BOLETA' | 'FACTURA', customerId?, newCustomer? }`.
  - `BOLETA` sin cliente → consumidor final (sin documento). Con cliente existente o
    `newCustomer` → se guarda snapshot de su documento/nombre; si el documento no existe
    se crea `Customer` reutilizando el patrón de fiados.
  - `FACTURA` exige cliente con `documentType = RUC` (existente o `newCustomer`); si falta,
    `400`/`409` antes de crear el pago.
  - Solo se permite en cobros que completan la cuenta (`POST /api/cuentas/:id/cobrar` con
    pago del saldo restante) o en ventas de Mostrador pagadas (`POST /api/mostrador/ventas`
    con `payment`); en pagos parciales o ventas fiadas se rechaza con `400`.
- **Validaciones previas dentro de la transacción del pago** (antes de crear `Payment`):
  - Proveedor configurado (`BillingService.isConfigured()`), si no `503` con mensaje claro;
    el cobro sin comprobante (ticket interno) sigue funcionando.
  - Datos fiscales del local completos: `taxId` (RUC de 11 dígitos), al menos uno de
    `businessName`/`tradeName`, y `fiscalAddress`; si faltan `409` indicando qué completar
    en Configuración. En el snapshot: `issuerName` = `businessName ?? tradeName` (razón
    social) e `issuerTradeName` = `tradeName ?? businessName` (nombre comercial).
  - El check no debe tener ya un `BillingDocument` en estado distinto de `ANULADO`.
  - Serie activa para el tipo (`DocumentSeries`); si no existe, `409`.
- **Creación atómica** (misma `$transaction` que el pago/venta): `BillingService.createForCheckInTx`:
  1. Bloquea la fila de `DocumentSeries` (`FOR UPDATE`), incrementa `nextNumber`.
  2. Toma snapshot del emisor (`LocalSettings`), cliente (si corresponde), totales e
     ítems del check (`OrderItem` activos: descripción con presentación, unidad del
     producto, cantidad decimal, precio, `taxAffectation`, tasa, base, IGV, total). Los
     totales del comprobante se calculan **sumando los ítems activos** (no se usa
     `Check.total` como fuente): así una venta de Mostrador con devolución parcial previa
     se factura por su neto real. Si una venta quedó totalmente devuelta/anulada (sin
     ítems activos) no es elegible.
  3. Crea `BillingDocument` `PENDIENTE` + `BillingDocumentItem[]`; `issueDate` es la
     fecha/hora real de emisión en `America/Lima` (no se backdatea a la fecha de venta; el
     detalle muestra ambas fechas).
  4. Registra `ActivityLog` `billing.document.created` y encola por el outbox
     `billing.document.requested` (`{ documentId, branchId }`).
  - En la misma transacción se vincula el cliente al `Check` si se capturó.
- **Envío:** tras el commit, el endpoint de cobro intenta `BillingService.processDocument(id)`
  una vez (síncrono, con timeout del proveedor). Si el proveedor responde, la respuesta del
  cobro incluye `billing: { id, documentType, serie, number, status, cdrCode, cdrDescription }`;
  si hay error de red queda `PENDIENTE` y el outbox reintenta con backoff. La banda de
  comprobantes muestra el estado y permite reintentar.
- **Respuesta del cobro:** `CheckResponse` y `TakeawaySaleResponse` agregan
  `billing: BillingDocumentSummary | null`.
- **Cartel/impresión tras cobrar en el panel:** si se pidió comprobante y quedó
  `ACEPTADO`, mostrar serie-número y botón para abrir PDF/XML; si quedó `PENDIENTE` o
  `RECHAZADO`, avisar y permitir reintentar. Si **no** se pidió comprobante y
  `autoPrintTicket = true`, imprimir automáticamente el ticket interno del check/venta
  (sin bloquear el cobro si la impresión falla).

### 2. Ticket interno 58/80 mm y reimpresión

- `LocalSettings.ticketPaperWidth` (58/80) y `autoPrintTicket` se editan en
  `/configuracion` (tarjeta **Ticket interno**) y se exponen en `GET /api/auth/me`
  (`settings.ticketPaperWidth`, `settings.autoPrintTicket`) para que cualquier caja los use.
- El ticket interno muestra: marca del local (logo/texto/color), tipo y número de venta
  (Mostrador/cuenta), fecha/hora, ítems con cantidad decimal, presentación, descuentos,
  total, pagos por medio, vuelto y datos de cliente/deuda si existen; en 58 mm se compacta
  tipografía y se omiten columnas secundarias.
- `printTicketDocument(doc, settings)` en `apps/admin/src/lib/ticket.ts` genera HTML y lo
  imprime con un `<iframe>` oculto (`@page size: <ancho>mm auto`); reemplaza el
  `printTakeawayTicket` actual y se usa en Mostrador, mesas, `/comprobantes` y reimpresión.
- Puntos de autoimpresión (regla única: **todo check que pasa a `PAGADA` y no pidió
  comprobante**), si `autoPrintTicket = true`: cobro final de mesa, venta de Mostrador
  pagada o fiada, cuenta fiada de mesa y cada subcuenta `PAGADA` del reparto por comensal.
  No se autoimprime cuando se pidió boleta/factura; el cobro nunca falla si la impresión
  falla.
- Reimpresión manual: botón **Reimprimir ticket** en cada cuenta `PAGADA` del detalle de
  mesa, en las ventas de Mostrador (ya existe **Imprimir ticket**) y en la bandeja de
  `/comprobantes`.

### 3. Ruta `/comprobantes` (Comprobantes y Envío a SUNAT)

Nueva ruta del panel con permiso `facturacion.ver` (y acciones con `facturacion.emitir`),
dos pestañas:

1. **Ventas para SUNAT** (`GET /api/comprobantes/ventas`):
   - Filtros: periodo **Día / Semana / Mes** (`from`/`to` calculados en `America/Lima`),
     producto (`productId`), estado de comprobante (`sin_comprobante` | `con_comprobante` |
     `todos`), búsqueda y paginación.
   - Lista **ventas cobradas** del rango: checks `PAGADA`, con al menos un `Payment`,
     ítems activos con importe neto > 0, sin deuda fiada abierta (si `customerDebt` existe,
     debe estar `PAGADA`), con sus ítems, pagos, mesa o Mostrador y el `BillingDocument`
     vigente si ya tiene. El periodo filtra por **fecha de cobro** =
     `MAX(Payment.createdAt)` del check (en ventas al contado coincide con el cierre; en
     fiados es la fecha del último abono que dejó la deuda pagada). La fila muestra fecha
     de venta (`Check.closedAt`) y fecha de cobro; el periodo Día/Semana/Mes usa la fecha
     de cobro.
   - Selección múltiple solo de ventas `SIN_COMPROBANTE`; acciones:
     - **Emitir boleta(s)**: una boleta por venta seleccionada; usa el cliente del check si
       existe (documento/nombre) o consumidor final si no; se crean `PENDIENTE`, se encolan
       por outbox y la lista refresca/pollea mientras haya pendientes.
     - **Emitir factura** (una venta): diálogo para elegir cliente existente con RUC o crear
       uno nuevo (RUC, razón social, dirección, correo); si la venta ya tiene cliente RUC se
       propone por defecto.
   - Las ventas con `BillingDocument` vigente no son seleccionables; se muestra su
     serie-número y estado.
2. **Comprobantes** (`GET /api/comprobantes`):
   - Lista con filtros por fecha, tipo, estado, búsqueda; columnas: serie-número, tipo,
     fecha, cliente, total, estado, error/CDR.
   - Detalle (`GET /api/comprobantes/:id`) con ítems, totales, snapshot de cliente/emisor,
     `cdrCode`/`cdrDescription`, `providerResponse` resumido.
   - Acciones: **Descargar XML** (`GET /api/comprobantes/:id/xml`), **Descargar/Imprimir
     PDF** (`GET /api/comprobantes/:id/pdf`, que genera y guarda el PDF vía Apisperu si
     falta), **Reintentar envío** (`POST /api/comprobantes/:id/reintentar`, idempotente) para
     `PENDIENTE`/`RECHAZADO`, **Reimprimir ticket interno**.
   - Aviso visible si la facturación no está configurada (sin token/credenciales).

`POST /api/comprobantes/emitir` (`facturacion.emitir`, `@Idempotent()`):
`{ entries: [{ checkId, documentType, customerId?, newCustomer? }] }` (1–20). Valida todas
las ventas (cobradas, sin comprobante vigente, emisor configurado, cliente RUC para
factura) en una transacción y crea los documentos `PENDIENTE` con correlativos atómicos;
si una falla no crea ninguno (`409`/`400` con detalle). Encola cada uno por outbox; el
listener `@OnEvent(BILLING_DOCUMENT_REQUESTED)` procesa el envío.

### 4. Envío al proveedor, estados y reintentos

`BillingService.processDocument(documentId)`:

1. Reclama atómicamente `PENDIENTE` → `EN_PROCESO` (`updateMany` condicional); si otro
   proceso ya lo tomó, devuelve el estado actual.
2. Si `retryCount > 0` (reintento tras error de red), consulta primero
   `GET /invoice/status` del proveedor; si ya existe CDR aceptado, lo adopta y marca
   `ACEPTADO` sin reenviar.
3. Construye el payload Apisperu desde el snapshot (`BillingDocument` + ítems) y llama
   `POST /invoice/send` con Bearer token (timeout 20 s).
4. Respuesta:
   - `sunatResponse.success = true` y `cdrResponse.accepted !== false` → guarda XML en
     `storage/billing/<id>.xml`, actualiza `status = ACEPTADO`, `xmlUrl`, `cdrCode`,
     `cdrDescription`, `providerResponse` (resumen sin XML duplicado, incluye hash/cdrZip),
     `acceptedAt`, `errorMessage = null`; audita `billing.document.accepted`.
   - `sunatResponse.success = false` o `cdrResponse.accepted = false` o `400` de validación
     → guarda XML si vino y `providerResponse`/`errorMessage`, `status = RECHAZADO`,
     `cdrCode/Description`; audita `billing.document.rejected`. No reintenta solo.
   - Error de red/timeout/5xx → vuelve a `PENDIENTE`, incrementa `retryCount`, guarda
     `errorMessage`, lanza el error para que el outbox reintente con backoff (o el usuario
     reintente manualmente).
5. `POST /api/comprobantes/:id/reintentar`: para `PENDIENTE` o `RECHAZADO`, incrementa
   `retryCount` (si estaba `RECHAZADO` limpia `errorMessage`/CDR y pasa a `PENDIENTE`),
   audita `billing.document.retried` y encola `billing.document.requested`; el listener
   procesa. `ACEPTADO` → `409`.

Idempotencia y duplicados:

- El pago y la creación del `BillingDocument` ocurren en la misma transacción; un replay
  de `Idempotency-Key` devuelve la respuesta guardada sin crear otro documento.
- `BillingDocument` tiene índice único `[branchId, documentType, serie, number]`; la serie
  se incrementa con lock de fila, por lo que dos cobros concurrentes no repiten número.
- Un check con documento vigente no admite otro (`409`).

### 5. Proveedor Apisperu: mapeo y configuración

Variables de entorno (`.env` y `deploy/vintia.env.example`):

- `APISPERU_BILLING_BASE_URL` (default `https://facturacion.apisperu.com/api/v1`).
- `APISPERU_BILLING_TOKEN` (token de empresa sin caducidad; recomendado) **o**
  `APISPERU_BILLING_USERNAME` + `APISPERU_BILLING_PASSWORD` (login `POST /auth/login`,
  JWT cacheado en memoria ~23 h y renovado ante `401`). Sin ninguno → proveedor no
  configurado.
- La empresa (RUC, razón social, dirección, certificado PEM, logo, credenciales SOL) se
  registra en Apisperu; Vintia no guarda certificados ni clave SOL.

Mapeo `BillingDocument` → `POST /invoice/send`:

- `tipoDoc`: `03` (boleta) / `01` (factura); `serie`, `correlativo` (`String(number)`);
  `fechaEmision` ISO con offset `-05:00` en hora Lima; `ublVersion: "2.1"`,
  `tipoOperacion: "0101"`, `tipoMoneda: "PEN"`, `formaPago: { moneda: "PEN", tipo: "Contado" }`.
- `client`: boleta consumidor final → `tipoDoc: "0"`, `numDoc: "0"`, `rznSocial: "Clientes Varios"`;
  DNI → `"1"`, RUC → `"6"`, CE → `"4"`, pasaporte → `"7"`. `address.direccion` del cliente
  si existe.
- `company`: snapshot del emisor (`ruc` = `issuerTaxId`, `razonSocial` = `issuerName`,
  `nombreComercial` = `issuerTradeName ?? issuerName`, `address.direccion` =
  `issuerAddress`).
- Totales del comprobante: gravadas = suma `taxableBase` de líneas `GRAVADO`; exoneradas /
  inafectas / exportación = suma `lineTotal` de líneas `EXONERADO` / `INAFECTO` /
  `EXPORTACION`; gratuitas = suma de `GRATUITO`; `mtoIGV` = suma `igvAmount`;
  `valorVenta` = suma `taxableBase` de líneas gravadas + exoneradas/inafectas/exportación;
  `subTotal` y `mtoImpVenta` = `valorVenta + mtoIGV`; `totalImpuestos = mtoIGV`.
- `details`: por línea, `unidad` (`NIU` por defecto; `KGM` para KG, `LTR` para L,
  `ZZ` para POR), `cantidad` decimal, `codProducto` (SKU o `P<id>`), `descripcion`
  (producto + presentación), `tipAfeIgv` (catálogo 07: `10` gravado, `20` exonerado,
  `30` inafecto, `40` exportación, `20` gratuito), `porcentajeIgv` = tasa, `mtoBaseIgv` =
  `taxableBase`, `igv` = `igvAmount`, `mtoValorVenta` = `taxableBase`, `totalImpuestos` =
  `igvAmount`, `mtoValorUnitario` / `mtoPrecioUnitario` derivados del neto por unidad
  (base/cantidad y total/cantidad), `descuento = 0` (los descuentos ya están aplicados en
  los snapshots).
- `legends`: `[{ code: "1000", value: "SON <importe en letras> SOLES" }]` (catálogo 15).
- Respuesta: `xml` se guarda como archivo; `hash`, `sunatResponse.cdrResponse`,
  `sunatResponse.error` y `cdrZip` se guardan resumidos en `providerResponse`.
- `GET /invoice/status?tipo=03|01&serie=...&numero=...&ruc=...` para reintentos;
  `POST /invoice/pdf` con el mismo payload para PDF bajo demanda.
- Errores: `400` con lista `[{ message, field }]` se traduce a `RECHAZADO` con detalle
  legible; `401` renueva token una vez; red/timeout/`5xx` quedan `PENDIENTE` para reintento.

### 6. Bloqueo de anulaciones/devoluciones con comprobante

Mientras no existan notas de crédito:

- Anular o devolver productos de una venta con `BillingDocument` en estado `PENDIENTE`,
  `EN_PROCESO`, `ACEPTADO` o `RECHAZADO` (no `ANULADO`) responde `409` indicando que primero
  debe resolverse el comprobante electrónico. Aplica a `POST /mostrador/ventas/:id/anular`,
  `POST /mostrador/ventas/:id/devolver` y `POST /fiados/:id/devoluciones`.
- Ventas sin comprobante o con `RECHAZADO` que se decida no reintentar: se bloquea igual
  hasta que exista nota de crédito o se marque `ANULADO` el documento rechazado (el
  endpoint de reintento/descarte puede quedar para esta fase: `POST /comprobantes/:id/descartar`
  solo para `RECHAZADO`, marcando `ANULADO` y auditando; con eso se libera la venta). Para
  esta fase se incluye `descartar` solo en `RECHAZADO` con `facturacion.emitir`.

## Endpoints, permisos y auditoría

**Endpoints nuevos** (todos con `ZodValidationPipe`, `@Idempotent()` en escrituras):

- `POST /api/comprobantes/emitir` — `facturacion.emitir`.
- `GET /api/comprobantes` — `facturacion.ver`.
- `GET /api/comprobantes/ventas` — `facturacion.ver`.
- `GET /api/comprobantes/:id` — `facturacion.ver`.
- `GET /api/comprobantes/:id/xml`, `GET /api/comprobantes/:id/pdf` —
  `facturacion.ver` o `facturacion.emitir`.
- `POST /api/comprobantes/:id/reintentar`, `POST /api/comprobantes/:id/descartar` —
  `facturacion.emitir`.
- Cambios en `POST /api/cuentas/:id/cobrar` y `POST /api/mostrador/ventas`: campo opcional
  `billing` (sin permiso nuevo adicional; la emisión exige `facturacion.emitir`, por lo que
  el endpoint valida ese permiso si se envía `billing`; `@RequireAnyPermissions` no aplica
  a permiso condicional: se verifica con `can(actor, PERMISSIONS.facturacion.emitir)` y `403`
  si falta). Los cobros sin `billing` siguen igual.
- Cambios en `GET/PATCH /api/configuracion/local` y `GET /api/auth/me`: `ticketPaperWidth`
  (58/80) y `autoPrintTicket` (ya con `configuracion.local.editar`).

**Permisos nuevos** (seed actualiza `PERMISSION_TREE` y rol demo `Cajero` recibe ambos):

- `facturacion.ver`: ruta `/comprobantes`, listar/ver/descargar comprobantes y ventas.
- `facturacion.emitir`: emitir boleta/factura desde cobro o bandeja, reintentar y
  descartar rechazados.

**Auditoría** (`ActivityLog`, dentro de la transacción cuando aplica):

- `billing.document.created` (serie, número, tipo, total, checkId, cliente),
  `billing.document.accepted`, `billing.document.rejected`, `billing.document.retried`,
  `billing.document.discarded`, `billing.document.pdf_generated`.

**Eventos de dominio/outbox:**

- `DOMAIN_EVENTS.BILLING_DOCUMENT_REQUESTED = 'billing.document.requested'` con
  `{ documentId, branchId }`. Se encola con `OutboxService.enqueueInTx` en la transacción
  de creación/reintento; un listener en `BillingModule` (`@OnEvent`) procesa el documento.
  Si falla por red, lanza para que el outbox reintente con backoff.

## Panel admin

- `ComprobantesPage` (`/comprobantes`, permiso `facturacion.ver`): pestañas **Ventas para
  SUNAT** y **Comprobantes**; aviso si facturación no está configurada; filtros de periodo
  (día/semana/mes), producto, estado; selección múltiple; diálogo de factura con cliente
  RUC; detalle con descarga XML/PDF y reintento.
- `ConfigPage`: tarjeta **Ticket interno** (ancho 58/80 mm, autoimpresión on/off).
- Diálogos de cobro de `TableDetailPage` (cobro final) y `MostradorPage`: selector de
  comprobante **Ticket interno / Boleta / Factura**; al elegir boleta/factura, campos de
  cliente (existente o nuevo; consumidor final para boleta sin datos; RUC obligatorio para
  factura) y aviso de que el comprobante incluye todos los ítems de la venta.
- Mostrar `billing` en la respuesta de cobro: si aceptado, botones **Ver PDF** / **Ver XML**
  (abren `/api/comprobantes/:id/pdf|xml`); si pendiente/rechazado, mensaje y acceso a
  `/comprobantes`.
- `ticket.ts` compartido + botón **Reimprimir ticket** en detalle de mesa (cuentas
  `PAGADA`), ventas de Mostrador y bandeja de ventas.
- Navegación lateral: sección **Facturación** con `/comprobantes`; guía paso a paso de la
  ruta (actualizar `guides.config.ts`).
- Tipos en `apps/admin/src/lib/types.ts`, `api` con `newIdempotencyKey()` en cada escritura.

## Pruebas previstas

- **Unitarias (`test/infra.test.ts`)**: `ApisperuBillingProvider` contra servidor HTTP
  falso: login con token cacheado/renovación, `POST /invoice/send` exitoso con CDR,
  rechazo SUNAT (`success:false` / `cdrResponse.accepted:false`), validación `400`,
  timeout/red, `GET /invoice/status` para reintento y `POST /invoice/pdf`; mapeo de
  boleta consumidor final, boleta con DNI, factura con RUC, IGV/exonerado/inafecto,
  cantidades decimales y descuentos; `parseCdr`/helpers de importe en letras.
- **Integración (`test/business.test.ts`, extendiendo helpers existentes con un proveedor
  falso in-process o servicio instanciado con `PrismaClient`)**: 
  - Checkout mesa (pago final) y Mostrador con boleta/factura: crea `BillingDocument` +
    ítems snapshot, correlativo atómico concurrente (dos cobros simultáneos no repiten
    número), transacción rollback si falta serie/datos fiscales/RUC en factura, bloqueo con
    proveedor no configurado (`503`) antes de cobrar, replay idempotente.
  - Flujo proveedor falso: `ACEPTADO` guarda XML/PDF y audita; `RECHAZADO` con CDR;
    error de red deja `PENDIENTE` y outbox reintenta; reintento consulta status y no
    duplica; `descartar` solo `RECHAZADO`; descarga XML/PDF.
  - Bandeja `GET /comprobantes/ventas` por día/semana/mes, filtro por producto, ventas
    fiadas abiertas excluidas y fiadas pagadas incluidas, ventas con comprobante no
    seleccionables; `POST /comprobantes/emitir` en lote crea una boleta por venta, factura
    con RUC, rechaza venta ya facturada y venta impaga/anulada.
  - Bloqueo de anular/devolver (Mostrador y devolución fiada) con comprobante
    `PENDIENTE`/`ACEPTADO`/`RECHAZADO` no descartado; permitido sin comprobante o tras
    descartar `RECHAZADO`.
  - Configuración `ticketPaperWidth`/`autoPrintTicket` en `/configuracion/local` y
    `/auth/me`; permisos `facturacion.ver/emitir` (403 sin permiso); auditoría.
- **Panel:** `pnpm typecheck`, `pnpm lint`, build admin; validación visual de tickets
  58/80, selector de comprobante y bandeja en navegador.

## Decisiones tomadas en la revisión (calls del diseño)

- **Ventas con devolución parcial previa:** son elegibles y se facturan por el neto de sus
  ítems activos; las totalmente devueltas/anuladas quedan fuera.
- **Fecha de emisión:** `issueDate`/`fechaEmision` es la fecha/hora real de emisión
  (Lima); no se backdatea. La bandeja filtra por fecha de cobro (`MAX(Payment.createdAt)`),
  no por fecha de venta; la vista muestra ambas.
- **Emisor:** `issuerName` = razón social (`businessName ?? tradeName`) e
  `issuerTradeName` = nombre comercial (`tradeName ?? businessName`), ambos snapshot.
- **Autoimpresión:** uniforme para todo check que pasa a `PAGADA` sin comprobante
  (incluye fiados y subcuentas de reparto); se apaga con `autoPrintTicket`.
- **Impuestos:** se usa lo configurado (`TaxAffectation`, tasa por producto, precio
  incluye IGV); el payload envía valores netos por línea (sin `descuento` separado) para
  que cuadre con el snapshot.
- **Ancho/autoimpresión por local** (no por dispositivo): si dos cajas usan impresoras
  distintas (58 y 80) hará falta preferencia por dispositivo más adelante.
- **Multi-local con RUC distinto:** una sola cuenta Apisperu por despliegue en esta fase.

## Decisiones confirmadas con el usuario

1. **Empresa Apisperu:** confirmado. El alta de la empresa (certificado PEM, SOL, logo) se
   hace una vez fuera de Vintia; aquí solo se configuran `APISPERU_BILLING_TOKEN` (o
   usuario/clave) y los datos fiscales del local en Configuración.
2. **Boleta consumidor final sin DNI:** confirmado. Se modela con
   `customerDocumentType/Number` nullable y se envía a Apisperu como `tipoDoc "0"`,
   `numDoc "0"`, `rznSocial "Clientes Varios"`, sin crear `Customer`.
3. **Notas de crédito:** confirmado. Quedan fuera de esta fase; anulaciones/devoluciones de
   ventas con comprobante vigente responden `409` y solo un comprobante `RECHAZADO` se
   puede descartar para liberar la venta.
