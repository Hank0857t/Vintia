# Decisiones de arquitectura (ADRs)

Registro de decisiones significativas de Vintia. Cada ADR captura contexto, decisión,
alternativas consideradas y consecuencias. Las decisiones aceptadas no se borran: si cambian, se
crea un ADR nuevo que referencia y reemplaza al anterior.

| ADR | Decisión | Estado | Fecha |
|---|---|---|---|
| [ADR-001](ADR-001-modelo-multilocal-stock-por-local.md) | Modelo multi-local con stock por local desde la Fase 1 | Accepted | 2026-12-20 |
| [ADR-002](ADR-002-decimal-igv-snapshot.md) | Dinero y cantidades con `Decimal`, IGV configurable y snapshot fiscal por ítem | Accepted | 2026-12-20 |
| [ADR-003](ADR-003-pwa-notificaciones-portables.md) | PWA instalable y notificaciones por canales intercambiables (sin APK en el MVP) | Accepted | 2026-12-20 |
| [ADR-004](ADR-004-activitylog-transaccional-inmutable.md) | Historial unificado de solo inserción y movimientos inmutables | Accepted | 2026-12-20 |
| [ADR-005](ADR-005-idempotencia-escrituras.md) | Idempotencia obligatoria en las escrituras del personal | Accepted | 2026-12-20 |
| [ADR-006](ADR-006-sesiones-tokens-valid-after.md) | Sesiones con access JWT corto, refresh rotativo y `tokensValidAfter` | Accepted | 2026-12-20 |
| [ADR-007](ADR-007-pedidos-aceptacion-atomica.md) | Pedidos con aceptación atómica, entrega única y reversas inmutables | Accepted | 2026-12-20 |
| [ADR-008](ADR-008-caja-unica-y-cierre.md) | Caja única abierta por local, movimientos inmutables y cierre que cuadra | Accepted | 2026-12-20 |
| [ADR-009](ADR-009-indice-funcional-role-locks.md) | Índice único funcional de nombre de rol y locks asesores de transacción | Accepted | 2026-12-20 |
| [ADR-010](ADR-010-realtime-y-notificaciones.md) | Tiempo real autenticado, destinatarios de notificaciones y escalamiento | Accepted | 2026-12-21 |
| [ADR-011](ADR-011-confirmacion-qr-e-idempotencia-invitados.md) | Confirmación de pedidos QR (`POR_CONFIRMAR`), sesión de invitado e idempotencia | Accepted | 2026-12-21 |
| [ADR-012](ADR-012-dashboard-historial-agregaciones.md) | Dashboard e historial con agregaciones SQL y definiciones operativas | Accepted | 2026-12-21 |
| [ADR-013](ADR-013-configuracion-local-igv.md) | Configuración del local, settings en `/me` e IGV local por defecto | Accepted | 2026-12-21 |
| [ADR-014](ADR-014-marca-local-qr-directo.md) | Marca del local, logo propio y carta directa por QR de mesa | Accepted | 2026-12-21 |
| [ADR-015](ADR-015-ingreso-qr-sin-pin.md) | Ingreso por QR sin PIN; alias y declaración de edad al confirmar | Accepted | 2026-12-21 |
| [ADR-016](ADR-016-solicitud-apertura-mesa-qr.md) | Solicitud de apertura de mesa desde el QR y cliente en tema claro cálido | Accepted | 2026-12-21 |
| [ADR-017](ADR-017-inmutabilidad-bd-triggers.md) | Inmutabilidad de `ActivityLog` y movimientos con triggers en BD (C-11) | Accepted | 2026-12-21 |
| [ADR-018](ADR-018-asistencia-mvp-sin-pin-geo.md) | Asistencia MVP sin PIN/geo y cierre de respaldo sin turno (C-13) | Accepted | 2026-12-21 |
| [ADR-019](ADR-019-reserva-stock-vencimiento.md) | Reserva blanda de stock y vencimiento de pedidos activos (C-15) | Accepted | 2026-12-21 |
| [ADR-020](ADR-020-pagos-parciales-reglas.md) | Pagos parciales: operar mientras el total cubra lo pagado (C-16) | Accepted | 2026-12-21 |
| [ADR-021](ADR-021-cierre-caja-bloqueo-mesas-abiertas.md) | Bloqueo del cierre de caja con mesas abiertas | Accepted | 2026-12-21 |
| [ADR-022](ADR-022-guias-paso-a-paso.md) | Guías paso a paso por ruta con driver.js y progreso por JWT | Accepted | 2026-12-21 |
| [ADR-041](ADR-041-opciones-producto-y-ruleta.md) | Opciones/adicionales por producto y ruleta promocional por sesión | Accepted | 2026-12-28 |
| [ADR-042](ADR-042-branding-login.md) | Marca configurable en el login (logo, nombre, pestaña) e imagen de portada | Accepted | 2026-12-28 |
| [ADR-043](ADR-043-precio-para-llevar-en-comprobantes.md) | Precio para llevar configurable al emitir comprobantes electrónicos | Accepted | 2026-12-31 |

## Cómo agregar un ADR

1. Usa el siguiente número secuencial (`ADR-010-...md`) en `docs/decisions/`.
2. Copia la estructura: título, `Status`, `Date`, `Context`, `Decision`,
   `Alternatives Considered` y `Consequences`.
3. Agrega la fila al índice de este README.
4. Si reemplaza una decisión anterior, marca el ADR viejo como `Superseded by ADR-XXX` y
   enlázalo desde el nuevo.
