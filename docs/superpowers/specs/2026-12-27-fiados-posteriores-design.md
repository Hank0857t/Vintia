# Diseño: fiados posteriores (Reniec/RUC, vencimiento, devolución parcial y deuda por comensal)

Fecha: 2026-12-27
Estado: aprobado por el usuario (listo para plan e implementación)

## Intención y por qué

El MVP de fiados ya permite crear clientes, fiar cuentas de mesa o ventas de Mostrador,
abonar en caja y anular una venta fiada sin abonos. El negocio necesita cerrar cuatro
huecos operativos:

1. Evitar escribir a mano los datos del cliente cuando se consulta DNI/RUC.
2. Enterarse de las deudas que están por vencer o vencidas.
3. Aceptar devoluciones parciales de ventas fiadas incluso cuando ya hay abonos.
4. Repartir una deuda entre comensales de una cuenta compartida.

El objetivo es que el personal resuelva estos casos desde el panel, con trazabilidad
contable y sin romper la inmutabilidad de `Payment`, `CashMovement`, `InventoryMovement`
y `ActivityLog`.

## Estado actual relevante

- `Customer` ya tiene `documentType`, `documentNumber`, `name`, `address`, `email`,
  `phone`, `creditLimit`, `isActive`.
- `CustomerDebt` (`branchId`, `customerId`, `checkId` único, `totalAmount`, `paidAmount`,
  `status`, `dueDate`, `notes`) y `CustomerDebtPayment` (abono con `Payment` +
  `CashMovement` de ingreso). Estados: `PENDIENTE`, `PARCIAL`, `PAGADA`, `ANULADA`.
- `Check` fiado se marca `PAGADA` y se cierra, y la mesa se libera; no existe `Payment`
  por el saldo fiado. Los abonos crean `Payment` sobre el `Check` original y movimientos
  de caja.
- `Mostrador` puede anular completo un fiado sin abonos y rechaza anular si ya hay abonos.
- Las ventas de Mostrador pagadas tienen devolución parcial por línea
  (`POST /api/mostrador/ventas/:id/devolver`) con `PaymentRefund` y `EGRESO` en caja.
- Hay un `NotificationsScheduler` por minuto y un outbox de eventos de dominio.
- `OrderItem` guarda `createdByGuestId` cuando el pedido vino del QR; los pedidos
  registrados por personal en una cuenta compartida no tienen comensal asignado.
- `LocalSettings` guarda configuración operativa por local, pero no hay parámetros de
  vencimiento de deudas ni de habilitación de consulta de documentos.

## Objetivos

- Consultar DNI/RUC desde el formulario de cliente (Apisperu) sin acoplar la API al
  proveedor y con fallback manual.
- Avisar al personal cuando una deuda esté próxima a vencer o vencida, con filtro visual
  y bloqueo opcional, sin cambiar el saldo ni la caja.
- Permitir devolver productos de una venta fiada parcialmente, ajustando stock, deuda,
  abonos y caja de forma consistente.
- Permitir que una cuenta compartida fiada se reparta entre varios comensales/clientes,
  con deudas individuales cobrables por separado.

## No objetivos

- No incluye facturación electrónica ni comprobantes SUNAT.
- No incluye scoring crediticio ni cobranza judicial.
- No permite modificar deudas cerradas ni abonos ya registrados.
- No se implementa el desglose de consumo por comensal sin subcuentas (opción C/D).

## Decisiones confirmadas con el usuario

### 1. Consulta de DNI/RUC: Apisperu

- **Proveedor Apisperu (OpenAPI 1.0 adjunto por el usuario):**
  - Base URL `https://dniruc.apisperu.com/api/v1`; token de autenticación por query
    `?token=...` (el token se lee de `APISPERU_TOKEN` en el servidor y nunca se expone
    al frontend ni se registra en logs).
  - `GET /dni/{numero}?token=...` devuelve `{ dni, nombres, apellidoPaterno,
    apellidoMaterno, codVerifica }` → nombre completo normalizado
    `nombres apellidoPaterno apellidoMaterno`, sin dirección.
  - `GET /ruc/{numero}?token=...` devuelve `{ ruc, razonSocial, nombreComercial,
    telefonos, estado, condicion, direccion, departamento, provincia, distrito,
    ubigeo, capital }` → `name = razonSocial`, `address = direccion`,
    `commercialName = nombreComercial`, y se muestran `estado`/`condicion` para que el
    usuario confirme; no se guarda automáticamente.
  - La API puede responder `200` con un cuerpo de error `{ success: false, message }`
    (esquema `ErrorResponse` del swagger): se detecta y se traduce a `404`/mensaje
    claro según corresponda, nunca se toma como éxito.
  - Timeout de red de 8 s (`AbortSignal.timeout`), sin reintentos automáticos que
    dupliquen costo; error de red/proveedor `503` con mensaje para reintentar o cargar
    datos a mano.
  - URL base configurable por `APISPERU_BASE_URL` (por defecto la del proveedor) para
    pruebas con un servidor HTTP falso.
- Interfaz `IdentityLookupProvider` + adaptador Apisperu inyectado por token
  `IDENTITY_LOOKUP`; permite cambiar de proveedor sin tocar la UI.
- `POST /api/clientes/consultar-documento` (`{ documentType, documentNumber }`,
  permiso `fiados.clientes.gestionar` o `fiados.autorizar`, `@Idempotent()`),
  valida formato (DNI 8 dígitos, RUC 11), consulta el proveedor y devuelve
  `{ documentType, documentNumber, name, address, commercialName?, status?, condition?,
  cached }`.
- Caché por `branchId + documentType + documentNumber` con TTL 24 h en memoria y en
  Redis si `REDIS_URL` está configurado (clave con hash del documento, no el número
  plano); auditoría `customer.document.lookup` con el documento enmascarado.
- Si `APISPERU_TOKEN` no está configurado o el proveedor falla, responde `503` y la UI
  permite seguir escribiendo los datos a mano. No guarda datos automáticamente: el
  usuario confirma en el formulario antes de crear/actualizar el cliente.

### 2. Vencimiento: avisos configurables + bloqueo opcional

- Nuevos campos en `LocalSettings`: `debtReminderDaysBefore` (entero 0-30, default 3),
  `debtOverdueGraceDays` (entero 0-30, default 0) y `blockNewDebtsWhenOverdue`
  (booleano, default false).
- `CustomerDebt`: `lastReminderAt` (DateTime?), `lastReminderKind` (`PROXIMA` |
  `VENCIDA` nullable) para no repetir el mismo aviso.
- Aviso `PROXIMA` una vez al entrar en la ventana (`hoy <= vencimiento <= hoy +
  debtReminderDaysBefore`); aviso `VENCIDA` una vez al cruzar la fecha con gracia
  (`hoy > vencimiento + debtOverdueGraceDays`). Se emiten por el outbox
  (`customer.debt.reminder`) y `NotificationService` avisa a usuarios de turno con
  permiso `fiados.ver` (WebSocket + Web Push, URL `/fiados`).
- En `GET /api/fiados`: filtro `due=por_vencer|vencida`; cada deuda expone
  `urgency`, `daysUntilDue` y `refundedAmount`. En `/fiados`: filtro y chips visuales.
- Si `blockNewDebtsWhenOverdue = true`, al crear una deuda (mesa, mostrador o reparto)
  se rechaza con `409` mientras el cliente tenga deuda vencida (`dueDate < hoy` y saldo
  neto > 0), dentro de la transacción con lock del cliente. El bloqueo usa deuda
  vencida por fecha (la gracia solo desplaza el aviso `VENCIDA`).

### 3. Devolución parcial fiada: reembolso del excedente en caja

- `POST /api/fiados/:id/devoluciones` (`fiados.cobrar`, `@Idempotent()`), cuerpo
  `{ items: [{ orderItemId, quantity }], reason }` (mismo patrón que Mostrador). Solo
  para deudas ligadas a una venta fiada (`Check` con `customerDebt`), líneas no
  anuladas; bloquea deuda -> check -> productos (y caja solo si hay excedente).
- Por cada línea reduce cantidad/baseQuantity y recalcula `lineTotal`, `taxableBase`,
  `igvAmount`; marca `ANULADO` si queda en cero; registra `InventoryMovement` `REVERSA`
  y devuelve stock.
- La devolución se limita al importe fiado vigente (`CustomerDebt.totalAmount`): si lo
  devuelto excede el saldo fiado se rechaza con `409`. Los pagos previos a fiar se
  gestionan por el flujo de caja/Mostrador.
- `CustomerDebt.paidAmount` se conserva bruto; se agrega `CustomerDebt.refundedAmount`
  para el saldo neto. Fórmulas:
  - `saldoNeto = max(0, totalAmount - paidAmount + refundedAmount)`
  - `excedente = max(0, (paidAmount - refundedAmount) - nuevoTotal)`
  - `nuevoTotal = totalAmount - importeDevuelto`; `refundedAmount += excedente`.
  - Estado: `ANULADA` si la venta queda sin ítems (devolución total); si no,
    `PAGADA` si saldo 0; `PARCIAL` si hay neto pagado > 0; si no `PENDIENTE`.
- El excedente se reembolsa en caja por el mismo medio de los abonos, empezando por el
  abono más reciente (FIFO inverso): por cada `Payment` alcanzado se crea
  `PaymentRefund` + `CashMovement` `EGRESO`. Si hay excedente y no hay caja abierta se
  rechaza con `409` sin devolver stock. Si no hay excedente no se exige caja.
- `Check.total` y `Check.refundedAmount` (acumulado de producto devuelto) se ajustan; si
  todos los ítems quedan anulados, `Check.status = 'ANULADA'`. Auditoría
  `customer.debt.returned` con líneas, importes, reembolsos y caja.
- UI `/fiados`: botón **Devolver productos** en la tarjeta de deuda con diálogo de
  cantidades y motivo; muestra `Devuelto` y estado de vencimiento.

### 4. Deuda por comensal: subcuentas fiadas (opción A)

- `POST /api/cuentas/:id/fiar-repartido` (`fiados.autorizar`, `@Idempotent()`), cuerpo
  `{ entries: [{ customerId | newCustomer, guestId?, dueDate?, notes?, items: [{ orderItemId,
  quantity }] }] }`.
- Requiere cuenta de mesa `ABIERTA`, sesión abierta, sin pagos previos, ítems
  entregados/anulados y reparto atómico que cubra exactamente todas las cantidades de
  todos los ítems activos (sin sobrantes ni faltantes). Cada entrada crea un `Check`
  hijo (`Check.parentCheckId`) con ítems movidos/divididos, cliente, `CustomerDebt`
  propio (vencimiento/notas propias) y límite de crédito validado por cliente; los
  ítems del QR pueden preasignarse a su `guestId`.
- Las líneas con descuento de producto no se pueden dividir parcialmente (se asignan
  completas a un comensal). La cuenta original queda como cabecera `PAGADA` con total 0.
- La sesión/mesa se cierra y libera automáticamente si no quedan otras cuentas
  abiertas en la sesión. Abonos y devoluciones se hacen por cada subcuenta/deuda.
- UI: botón **Fiar por comensal** en la cuenta de mesa y diálogo donde se reparten
  cantidades por comensal/cliente.

## Permisos y auditoría

- Se reutilizan permisos existentes: `fiados.clientes.gestionar` (y `fiados.autorizar`)
  para consulta de documento, `fiados.ver` para avisos, `fiados.cobrar` para
  devoluciones y abonos, `fiados.autorizar` para fiado y reparto. No hay permisos
  nuevos.
- Auditoría transaccional en `ActivityLog`: `customer.document.lookup` (documento
  enmascarado), `customer.debt.reminder`, `customer.debt.returned`, `check.fiado_split`.
- Notificaciones: `DOMAIN_EVENTS.CUSTOMER_DEBT_REMINDER` en outbox y
  `NotificationService`; los avisos de vencimiento no crean movimientos de caja.

## Esquema y migración

Migración aditiva `20261227000005_fiados_posteriores`:
- Enum `DebtReminderKind { PROXIMA VENCIDA }`.
- `LocalSettings`: `debtReminderDaysBefore Int @default(3)`,
  `debtOverdueGraceDays Int @default(0)`, `blockNewDebtsWhenOverdue Boolean @default(false)`.
- `CustomerDebt`: `refundedAmount Decimal @default(0) @db.Decimal(14, 2)`,
  `lastReminderAt DateTime?`, `lastReminderKind DebtReminderKind?`.
- `Check`: `parentCheckId Int?` + relación autorreferenciada e índice.

## Pruebas previstas

- Proveedor Apisperu (fake HTTP): DNI, RUC, no encontrado `404`, error `503`, sin token
  `503`; caché de documento.
- `fiados` vía API: consulta sin proveedor `503`, permisos, avisos únicos
  `PROXIMA`/`VENCIDA` y filtro `due`, bloqueo configurable `409` + configuración;
  devolución parcial con abonos (reembolso FIFO por medio, saldo/estado/stock,
  idempotencia, límite al importe fiado, `409` sin caja si hay excedente, auditoría);
  reparto por comensal (varias deudas, límites por cliente, reparto exacto, mesa
  liberada, abonos independientes, rechazo con pagos previos).
