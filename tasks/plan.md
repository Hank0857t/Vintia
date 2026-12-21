# Implementation Plan: Hito 3 — endurecimiento y despliegue

## Overview
Cerrar las decisiones pendientes del informe Goldfish (C-11, C-13, C-15, C-16), agregar pruebas
de flujo completo, configurar CI y documentar/scriptear el despliegue en VPS.

## Architecture Decisions
- C-11: triggers SQL `BEFORE UPDATE OR DELETE` en `ActivityLog`, `InventoryMovement` y
  `CashMovement`. Los tests de integración deshabilitan los triggers solo durante la limpieza de
  fixtures (rol dueño) y hay una prueba que verifica el rechazo.
- C-13: MVP sin PIN ni geolocalización. Asistencias sin turno se cierran de respaldo al final del
  día de negocio + tolerancia en `PENDING_REVIEW`. Nuevo permiso `asistencia.qr_pantalla` para el
  QR rotativo del local.
- C-15: reserva blanda derivada = stock − Σ pedidos `POR_CONFIRMAR`/`PENDIENTE` por producto/local.
  Los pedidos activos vencen tras `PENDING_ORDER_TTL_MINUTES` (env, 30 por defecto) y se anulan con
  motivo automático, liberando reserva.
- C-16: se permiten nuevos pedidos, anulaciones y movimientos en cuentas con pagos mientras el
  nuevo total de la cuenta no quede por debajo de lo ya pagado (validado bajo lock).
- E2E/CI/despliegue: prueba API con `node:test` del flujo completo; workflow GitHub Actions con
  PostgreSQL de servicio; runbook y plantillas systemd/Caddy/backup para VPS.

## Task List

### Phase 1: Datos y reglas críticas
- [x] T1 Migración `20261221000004_db_immutability` con triggers y rollback documentado.
- [x] T2 Helper de limpieza de tests (`immutable-cleanup.ts`) y adaptación de limpiezas; prueba
  de rechazo UPDATE/DELETE en las tres tablas.
- [x] T3 C-13: cierre de respaldo sin turno, permiso `asistencia.qr_pantalla`, UI de asistencia y
  seed/permisos; pruebas.
- [x] T4 C-15: helper de reserva, aplicación en creación de pedido personal/QR/solicitud de apertura
  y carta pública; vencimiento automático con scheduler; pruebas concurrentes.
- [x] T5 C-16: validación total ≥ pagado en anulación y movimiento de ítems; pruebas.

### Checkpoint: Fase 1
- [x] `pnpm check:fast`, build API y suite de integración en verde.

### Phase 2: E2E y operación
- [x] T6 Prueba e2e API del flujo completo (abrir mesa → pedir QR → confirmar → aceptar →
  entregar → cobrar → cerrar caja) y script `test` actualizado.
- [x] T7 Workflow CI (`.github/workflows/ci.yml`) con PostgreSQL, migraciones, seed, checks,
  builds y pruebas.
- [x] T8 Runbook y plantillas de despliegue VPS (`deploy/`): systemd, Caddy/Nginx, backup/restore,
  rollback y `.env.example` de producción.

### Phase 3: Documentación y cierre
- [x] T9 ADRs (Hito 3), `docs/permisos.md`, `docs/estado-proyecto.md`, `AGENTS.md`, `README.md`,
  `CONSTRAINTS.md` (línea base de pruebas) y `tasks/todo.md`.
- [x] T10 `code-review-and-quality` + verificación final completa.

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| Triggers bloquean limpieza de tests | Tests fallan | Helper que pausa triggers solo en cleanup de tests |
| Vencimiento anula pedidos legítimos largos | Pérdida de pedido | TTL configurable por env y motivo visible en auditoría |
| Carrera reserva vs aceptación/creación | Sobreventa | Lock de stock por producto en orden ascendente |
| CI sin secretos reales | Tests fallan | `.env` de CI con secretos de prueba y claves VAPID vacías |
