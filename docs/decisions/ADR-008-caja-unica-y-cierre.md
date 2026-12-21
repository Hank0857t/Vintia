# ADR-008: Caja única abierta por local, movimientos inmutables y cierre que cuadra

## Status

Accepted

## Date

2026-12-20

## Context

La caja de Vintia registra apertura y cierre, ingresos y egresos, y los cobros de cuentas. El
prompt exige que no se puedan registrar ventas, cobros ni movimientos con la caja cerrada, que
para abrir caja el usuario tenga asistencia abierta, que cada entrada o salida de dinero sea un
movimiento inmutable, y que el cierre cuadre: monto inicial + ingresos − egresos = monto esperado,
comparado con el monto contado, registrando la diferencia y quién cerró. El MVP tiene un local,
pero el modelo ya es multi-local.

## Decision

- **Una caja abierta por local:** `CashRegister` tiene `branchId`, estado `ABIERTA`/`CERRADA`,
  `initialAmount`, `openedById/At`, `closedById/At`, `expectedAmount`, `countedAmount`,
  `difference` y `closingNote`. La apertura toma un lock asesor por local
  (`lockCashBranch`) y rechaza con `409` si ya existe una caja `ABIERTA`; no se añadió un índice
  único parcial en base de datos en esta fase (la API es el único escritor actual). Queda como
  posible migración futura un índice único parcial `WHERE status = 'ABIERTA'`.
- **Apertura con asistencia:** `POST /api/caja/apertura` exige que el actor tenga una
  `Attendance` con `status = OPEN` en su local; si no, responde `409` con un mensaje que indica
  marcar primero la entrada.
- **Movimientos inmutables:** `CashMovement` guarda `branchId`, `cashRegisterId`,
  `type` (`INGRESO`/`EGRESO`), `amount`, `concept`, `reason`, `createdById/At` y, si es un cobro,
  la relación con `Payment`. Solo se insertan; no se editan ni eliminan. Los ingresos y egresos
  manuales exigen monto positivo, concepto y motivo.
- **Cobros de cuentas:** `ChecksService.pay` bloquea la fila de la cuenta y luego la caja abierta
  del local (`FOR UPDATE`), crea `CashMovement` `INGRESO` + `Payment` (`method`, `amount`,
  `reference`) y actualiza la cuenta en la misma transacción. Sin caja abierta responde `409`.
  Un pago puede ser parcial (el saldo queda en la cuenta) o completo (pasa a `PAGADA`). No se
  puede cobrar mientras queden ítems no entregados/anulados.
- **Cierre:** `POST /api/caja/cierre` bloquea la caja abierta y calcula el **efectivo esperado**
  `expectedAmount = initialAmount + ingresos manuales + cobros EFECTIVO − egresos`. Los cobros con
  `TARJETA`, `YAPE_PLIN` u `OTRO` no alteran el efectivo físico y se reportan por separado en
  `byPaymentMethod` (se clasifican por la relación `CashMovement.payment → Payment.method`, sin
  duplicar el dato). `difference = countedAmount − expectedAmount` (positiva = sobrante, negativa
  = faltante). Guarda `closedById/At`, montos y nota, y escribe `cash.register.closed` con
  esperado, contado, diferencia, `income` total, `manualIncome`, `cashIncome` y
  `byPaymentMethod`. La caja cerrada ya no acepta movimientos ni cierres (`409`).
- **Bloqueo con caja cerrada:** con la caja cerrada no se aceptan movimientos de caja, pedidos
  (`POST /api/sesiones/:id/pedidos`), aceptaciones de pedidos (`POST /api/pedidos/:id/aceptar`,
  porque descontar stock y crear `VENTA` es una venta) ni cobros. Creación y aceptación bloquean
  la fila de la caja abierta (`FOR UPDATE`) después de la cuenta, en el mismo orden que el cobro,
  para serializarse con el cierre. Abrir una sesión de mesa sí se permite (no es una venta).
- **Respuestas:** `GET /api/caja/actual` devuelve `{ open, register, movements }` con totales
  calculados (`income` total, `expense`, `expectedNow` = efectivo esperado, `manualIncome`,
  `cashIncome`, `byPaymentMethod`); `GET /api/caja/movimientos` pagina el historial del local con
  filtros por caja y tipo.
- El cierre de caja **no** bloquea que existan mesas abiertas en esta fase; es una decisión a
  revisar con el negocio antes de la Fase 5/8 (ver consecuencias).

## Alternatives Considered

### Permitir varias cajas abiertas por local

- Pros: varios cajeros simultáneos con fondos separados.
- Cons: el prompt y el MVP asumen un local con una caja; habría que decidir atribución de
  cobros/movimientos, cierre por turno y UI de selección de caja.
- Rechazado para el MVP: una caja abierta por local; el modelo ya tiene `branchId` y la relación
  `Payment.cashRegisterId` permitiría evolucionar.

### Calcular el esperado sumando `Payment` por separado de `CashMovement`

- Pros: separación entre cobros y movimientos manuales.
- Cons: dos fuentes de verdad para el dinero; un ingreso manual o un ajuste podría quedar fuera
  del cierre.
- Rechazado: todo cobro genera su `CashMovement` `INGRESO` en la misma transacción y el cierre
  suma únicamente movimientos.

### Permitir egresos o pedidos con la caja cerrada y regularizar después

- Pros: operación no se detiene si nadie abrió caja.
- Cons: viola la regla de negocio crítica del prompt y descuadra el historial.
- Rechazado: `409` con mensaje que pide abrir caja.

### Editar el movimiento de caja para corregir un error de monto

- Pros: sencillo.
- Cons: rompe la inmutabilidad y la auditoría del cierre.
- Rechazado: se corrige con un movimiento de ingreso/egreso adicional con motivo.

## Consequences

- Si una caja queda abierta por olvido, bloquea nuevas aperturas hasta que se cierre; el cierre
  calcula el efectivo esperado con los movimientos manuales y los cobros en `EFECTIVO`, y reporta
  los demás medios por separado (un cobro con tarjeta no genera un faltante falso).
- Las pruebas de integración cubren apertura sin asistencia, caja única, movimientos, cierre con
  diferencia, bloqueo con caja cerrada (incluida la aceptación de pedidos), cobro parcial/total y
  cierre final con cobros mixtos (`EFECTIVO` + `TARJETA`).
- La garantía de caja única depende del lock en la API; añadir el índice único parcial en una
  migración futura daría una red de seguridad en base de datos.
- El cierre con mesas abiertas o cuentas pendientes no se bloquea hoy; si el negocio lo requiere,
  se agrega una validación en `CashService.close` y una prueba.
