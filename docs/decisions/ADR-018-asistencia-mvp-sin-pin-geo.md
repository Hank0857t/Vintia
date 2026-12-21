# ADR-018 — Asistencia MVP sin PIN/geolocalización y cierre de respaldo sin turno

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** C-13

## Context
El brief mencionaba PIN y geolocalización, pero el esquema solo tiene métodos `APP`, `QR`, `MANUAL`
y `AUTO`, sin columnas de PIN ni coordenadas. Además, el cierre automático ignoraba asistencias
sin turno programado (quedaban `OPEN` indefinidamente) y el QR del local exigía
`asistencia.ver_todos`, obligando a una cuenta supervisora para el monitor.

## Decision
- El MVP usa `APP`, `QR` (código rotativo de 6 dígitos) y `MANUAL`. PIN personal y
  geolocalización quedan **fuera del MVP**; `LocalSettings.geofenceRadiusMeters` se conserva sin
  exponer en configuración.
- El cron de cierre automático también cierra asistencias sin turno al final del día de negocio
  (`workDate` en zona del local) + `autoCloseToleranceMinutes`, las deja en `PENDING_REVIEW`,
  `outMethod = AUTO`, cierra descansos abiertos y audita `attendance.auto_closed` con
  `shiftId: null`.
- Se agrega el permiso hoja `asistencia.qr_pantalla` para `GET /api/asistencia/qr`; el panel
  muestra la tarjeta del QR solo si el rol tiene ese permiso. `asistencia.ver_todos` conserva
  la vista en vivo y reportes.

## Consequences
- Los roles que deban mostrar el monitor del QR necesitan el nuevo permiso (el rol Administrador
  lo recibe al ejecutar `pnpm db:seed`).
- No hay migración de esquema para este ADR; `geofenceRadiusMeters` queda como deuda documentada.

## Alternatives Considered
- Agregar PIN/latitud/longitud y geocerca con migración: se pospuso por no estar en el MVP.
- Bloquear la marcación sin turno: se descartó para no impedir cubrir turnos no programados.
