# ADR-039: Fiados posteriores (Apisperu, vencimiento, devoluciones y reparto por comensal)

Fecha: 2026-12-27
Estado: aceptado
Contexto: `docs/superpowers/specs/2026-12-27-fiados-posteriores-design.md`,
plan `docs/superpowers/plans/2026-12-27-fiados-posteriores.md`.

## Decisión

1. **Consulta DNI/RUC con Apisperu.** `POST /api/clientes/consultar-documento`
   (`fiados.clientes.gestionar` o `fiados.autorizar`, idempotente) usa la interfaz
   `IdentityLookupProvider` (`IDENTITY_LOOKUP`) con el adaptador
   `ApisperuIdentityLookup` (`APISPERU_TOKEN`, `APISPERU_BASE_URL`, timeout 8 s sin
   reintentos). Traduce `404`/`ErrorResponse` a `404` y fallos de red/proveedor a `503`
   sin filtrar el token. Cachea 24 h por local (`DocumentLookupCache`, memoria + Redis si
   `REDIS_URL`, clave con SHA-256 del documento) y audita `customer.document.lookup` con
   el documento enmascarado. El panel solo rellena el formulario; el usuario confirma.
2. **Vencimiento con avisos y bloqueo opcional.** `LocalSettings` suma
   `debtReminderDaysBefore` (0-30, default 3), `debtOverdueGraceDays` (0-30, default 0) y
   `blockNewDebtsWhenOverdue` (default false). `CustomerDebt` suma `lastReminderAt` y
   `lastReminderKind` (`PROXIMA`/`VENCIDA`). `DebtRemindersScheduler` (cada hora, lock
   Redis por hora) llama a `DebtRemindersService.sendDueReminders`, que reclama cada
   deuda con `updateMany` condicional, audita `customer.debt.reminder` y encola
   `customer.debt.reminder` en el outbox; `NotificationService` avisa a usuarios en turno
   con `fiados.ver`. `GET /api/fiados?due=por_vencer|vencida` filtra y expone
   `urgency`/`daysUntilDue`. El bloqueo se evalúa bajo lock del cliente al crear deuda
   (`409` si hay deuda vencida con saldo neto > 0) y no aplica gracia (la gracia solo
   retrasa el aviso `VENCIDA`).
3. **Devolución parcial fiada con reembolso del excedente.** `CustomerDebt` suma
   `refundedAmount` (default 0); `paidAmount` sigue bruto. Saldo neto:
   `max(0, totalAmount - paidAmount + refundedAmount)`. `POST /api/fiados/:id/devoluciones`
   (`fiados.cobrar`, idempotente) bloquea deuda -> check -> productos (y caja solo si hay
   excedente), devuelve stock con `REVERSA`, recalcula líneas y `Check.total`, limita la
   devolución al saldo fiado vigente (`409`) y reembolsa el excedente sobre el neto
   abonado en la caja abierta por el mismo medio de los abonos más recientes (FIFO
   inverso), creando por tramo `PaymentRefund` + `CashMovement` `EGRESO`. Sin caja
   abierta y con excedente responde `409` sin cambios. El saldo/estado resultante es
   `ANULADA` si no quedan ítems (o si el importe fiado llega a 0), `PAGADA` si el saldo es
   0, `PARCIAL` si hay neto pagado y `PENDIENTE` si no. Audita `customer.debt.returned`.
4. **Reparto por comensal en subcuentas.** `Check.parentCheckId` enlaza la cuenta
   original con las subcuentas. `POST /api/cuentas/:id/fiar-repartido`
   (`fiados.autorizar`, idempotente) exige cuenta de mesa `ABIERTA`, sesión abierta, sin
   pagos previos y reparto exacto de todos los consumos activos; por cada entrada crea un
   `Check` hijo `PAGADA` con ítems movidos o divididos (prohibido dividir líneas con
   descuento de producto), su `CustomerDebt` (validando límite de crédito por cliente) y
   `guestId` opcional. La cuenta original queda `PAGADA` con total 0; si no quedan cuentas
   `ABIERTA` en la sesión se cierra la sesión, se libera la mesa y se emite
   `table.session.closed` por el outbox. Audita `check.fiado_split` y
   `customer.debt.created`.

## Consecuencias

- Migración aditiva `20261227000005_fiados_posteriores` (enum `DebtReminderKind`, campos
  nuevos e índice `Check_parentCheckId_idx`).
- Sin permisos nuevos: se reutilizan `fiados.*` existentes.
- `CustomerResponse.totalDebt`, el límite de crédito, `GET /api/fiados`, `toCheckResponse`
  y la caja/dashboard usan el saldo neto con `refundedAmount`.
- Las devoluciones fiadas se hacen desde `/fiados`; `POST /mostrador/ventas/:id/devolver`
  sigue rechazando ventas fiadas.
- La caché de documentos requiere Redis para compartirse entre instancias; sin Redis es
  por instancia.
