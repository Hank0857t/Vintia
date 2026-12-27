# ADR-029: Cuentas parciales por cantidad y mesa abierta hasta el cierre

## Status

Accepted

## Date

2026-12-26

## Context

Dos reglas del negocio faltaban:

1. Al dividir una cuenta, el personal necesita pasar a otra persona una **cantidad parcial** de un
   producto (por ejemplo, 2 de 4 cervezas). `mover-items` solo movía líneas completas y la división
   creaba una cuenta vacía en dos pasos.
2. Al pagar todas las cuentas, la mesa pasaba a `POR_COBRAR` y la sesión seguía abierta pero ya no
   permitía registrar pedidos ni recibir pedidos QR en cuenta compartida; el personal debía cerrar
   y volver a abrir. El negocio quiere que la mesa siga **abierta y disponible para nuevos pedidos**
   hasta que el personal la cierre, sumándolos a la cuenta actual o a una nueva.

## Decision

### Líneas parciales

- Se agrega `OrderItem.splitFromId` (autorreferencia opcional, `ON DELETE SET NULL`) e índice
  (`20261226000003_order_item_split`) para trazar una línea hija creada al mover una cantidad
  parcial.
- `POST /api/cuentas/:id/dividir` acepta `{ label?, items?: [{ orderItemId, quantity }] }`: crea la
  cuenta nueva y, si recibe ítems, los mueve en la misma transacción.
- `POST /api/cuentas/mover-items` recibe `{ fromCheckId, toCheckId, items: [{ orderItemId,
  quantity }] }`. Mover la cantidad completa de una línea cambia su `checkId`; una cantidad menor
  reduce la línea de origen (recalculando base, IGV y total con su snapshot) y crea una hija en el
  destino con `splitFromId`, mismo snapshot fiscal, notas, estado, marcas de tiempo y
  `stockDeductedAt`. No se generan movimientos de stock nuevos: el traslado es entre cuentas de la
  misma sesión.
- Se rechaza cantidad mayor a la línea (`400`), ítems anulados (`409`), ítems de otra cuenta y un
  total de origen inferior a lo ya pagado (`409`, ADR-020). La auditoría `check.items_moved` guarda
  las cantidades y los IDs creados; `check.split` guarda los ítems iniciales.
- En el panel, «Dividir cuenta» permite elegir productos y cantidades (deja vacío el formulario
  para crear una cuenta vacía) y «Mover ítems» permite editar la cantidad a mover de cada línea.

### Mesa abierta tras el pago y cuentas nuevas

- `pagar` ya no cambia la mesa a `POR_COBRAR`: la mesa sigue `OCUPADA` (con indicador «Todo
  pagado») hasta `POST /api/sesiones/:id/cerrar`. El estado `POR_COBRAR` permanece en el enum solo
  por compatibilidad con datos existentes.
- `POST /api/sesiones/:id/pedidos` acepta `createNewCheck: true` para crear una cuenta nueva en la
  misma sesión. Si no se envía `checkId` ni `createNewCheck`: con una cuenta abierta el pedido va a
  ella; sin cuentas abiertas se crea automáticamente una nueva (`Cuenta N`); con varias abiertas se
  exige `checkId`.
- En la app del cliente, un pedido o `unirse` en `SHARED` sin cuentas abiertas crea una cuenta
  nueva automáticamente; en `SPLIT` ya se creaba una cuenta por invitado cuando la anterior estaba
  pagada.
- El selector de cuenta destino del panel ofrece las cuentas abiertas y «＋ Nueva cuenta».

## Consequences

- Las líneas de un pedido pueden dividirse en varias filas; los totales por cuenta, ventas,
  reportes por producto y stock se mantienen porque las cantidades y snapshots se conservan.
- Al anular una línea hija con `stockDeductedAt` se genera una reversa por su cantidad; la línea
  origen conserva su reversa por la cantidad restante.
- La mesa permanece con sesión activa hasta que el personal la cierre; las cuentas pagadas no se
  reabren, los pedidos nuevos van a una cuenta nueva o a una abierta. Cerrar la mesa sigue anulando
  cuentas abiertas sin consumos.
- Requiere la migración `20261226000003_order_item_split`; el contrato de `mover-items` cambia de
  `orderItemIds` a `items` (los clientes deben actualizarse).
