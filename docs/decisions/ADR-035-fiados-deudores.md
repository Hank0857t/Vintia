# ADR-035: Fiados y deudores (cuentas por cobrar)

## Status

Accepted

## Date

2026-12-27

## Context

El negocio necesita vender a credito (fiado) tanto en cuentas de mesa como en Mostrador,
llevar el control de deudas por cliente y registrar abonos posteriores sin inflar la caja
hasta que el dinero realmente ingresa. Se aprobo el alcance MVP sin consulta externa a
Reniec/RUC ni vencimientos automaticos.

## Decision

- **Clientes:** `Customer` agrega `creditLimit` (opcional, `Decimal(12,2)`; `null` = sin
  limite) e `isActive` (default `true`). Se administran con `GET/POST/PATCH /api/clientes`
  (DNI 8 digitos, RUC 11, CE/PASAPORTE alfanumerico 5-20; documento unico). Los clientes son
  globales como el catalogo, pero la deuda y los saldos mostrados se filtran por el local
  activo (`actor.branchId`).
- **Deuda:** `CustomerDebt` (`branchId`, `customerId`, `checkId` unico, `totalAmount`,
  `paidAmount`, `status`, `dueDate?`, `notes?`, `createdById`) y `CustomerDebtPayment`
  (abono con `cashMovementId`, `paymentId`, monto, metodo y referencia). Estados:
  `PENDIENTE`, `PARCIAL`, `PAGADA`, `ANULADA`.
- **Fiar cuenta de mesa:** `POST /api/cuentas/:id/fiar` (`fiados.autorizar`,
  `@Idempotent()`) valida que la cuenta este abierta, sin items en preparacion y con saldo
  pendiente; registra la deuda por el saldo (despues de pagos parciales previos), marca la
  cuenta `PAGADA` con `customerId`, cierra la cuenta y libera la mesa (puede cerrarse la
  sesion). No crea `Payment` ni `CashMovement`: un fiado no es ingreso de caja. Acepta
  `customerId` o `newCustomer` (`documentType`, `documentNumber`, `name`, `phone`): si el
  documento no existe crea el cliente en la misma transaccion y audita `customer.created`;
  si ya existe reutiliza ese cliente.
- **Fiar en Mostrador:** `POST /api/mostrador/ventas` acepta exactamente `payment` o
  `fiado: { customerId, dueDate?, notes? }`. Con `fiado` exige `fiados.autorizar`, descuenta
  stock y crea la deuda sin `Payment`/`CashMovement`; la respuesta expone `paymentMethod:
  null`, `customer` y `debt`. La venta fiada anulada sin abonos marca la deuda `ANULADA` y
  devuelve stock sin egreso de caja; si ya tiene abonos se rechaza con `409`.
- **Limite de credito:** antes de crear una deuda se bloquea la fila del cliente
  (`SELECT ... FOR UPDATE`) y se suman sus deudas abiertas (`PENDIENTE`/`PARCIAL`) de todos
  los locales; si `deuda + nuevo fiado > creditLimit` responde `409` con el detalle.
- **Abonos:** `POST /api/fiados/:id/pagos` (`fiados.cobrar`, `@Idempotent()`) acepta monto
  opcional (default saldo), metodo, referencia y `cashReceived` solo para efectivo. Exige
  caja abierta, bloquea la deuda, valida no sobrepasar el saldo, crea `CashMovement`
  `INGRESO`, `Payment` contra la cuenta original y `CustomerDebtPayment`; actualiza
  `paidAmount`/estado y audita `customer.debt.payment`. Una deuda pagada/ anulada no admite
  mas abonos.
- **Auditoria:** `customer.created`, `customer.updated`, `customer.debt.created`,
  `check.fiado`, `customer.debt.payment` y `takeaway.sale.annulled` en `ActivityLog`
  transaccional. El detalle de deuda expone `payments`.
- **Permisos:** `fiados.ver`, `fiados.autorizar`, `fiados.cobrar`,
  `fiados.clientes.ver`, `fiados.clientes.gestionar`. El panel agrega la ruta `/fiados`
  con el item de menu **Deudas** (pestanas Deudas y Clientes, abonos con vuelto), el boton
  **Fiar** en cuentas abiertas de mesa (con opcion de crear cliente nuevo si no existe) y la
  opcion Fiar en el cobro de Mostrador.
- Migraciones `20261227000000_customer_debts` y `20261227000001_customer_debt_annulled`.
  Pruebas de integracion en `apps/api/test/business.test.ts` (suite 61/61).

## Consequences

- La venta fiada reconoce el consumo en dashboard/stock al momento de la venta, pero la
  caja solo registra el ingreso cuando se cobran los abonos (con su medio de pago).
- El `Payment` de abonos se enlaza a la cuenta original para mantener `byPaymentMethod` y
  el esperado de caja; el `Payment` original de una venta de Mostrador fiada no existe.
- Pendiente para fase posterior: consulta externa Reniec/RUC, avisos/vencimiento automatico,
  devolucion parcial de una venta fiada con abonos y comprobantes electronicos.
