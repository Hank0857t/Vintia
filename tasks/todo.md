# Fase 8 / Configuración local / Marca visual — todo

- [x] T1 Esquemas Zod compartidos y build de `@vintia/shared`
- [x] T2 `common/date-range.ts` y `common/csv.ts` (asistencia reutiliza CSV)
- [x] T3 Módulo `history`: listado general, propio y exportación CSV con permisos (`scope=mine`)
- [x] T4 Módulo `dashboard`: resumen, ventas, productos top, compras, caja, stock bajo y tiempos
- [x] T5 Pantallas `/dashboard`, `/historial` y `/historial/mio` con filtros, gráficos, paginación y CSV
- [x] T6 Módulo `configuration`: `GET/PATCH /api/configuracion/local` con auditoría y `settings` en `/auth/me`
- [x] T7 IGV local por defecto en productos nuevos y pantalla `/configuracion`; `/asistencia/mi` con App/QR
- [x] T8 Pruebas de integración (5 en `test/reports.test.ts`), incluida configuración y permisos
- [x] T9 ADR-012/013 y actualización de `docs/permisos.md`, estado, README, AGENTS y CONSTRAINTS
- [x] T10 Migración aditiva `20261221000002_branding_local` (`logoUrl`, `primaryColor`)
- [x] T11 Subida de logo + `GET /api/uploads/branding/:filename` + marca en `/auth/me` y settings
- [x] T12 Carta pública por QR sin PIN (`GET /api/publico/mesas/:qrToken/carta`) y marca en endpoints públicos
- [x] T13 QR SVG por mesa (`GET /api/mesas/:id/qr/imagen` con `qrcode`) y tarjeta imprimible A6 en admin
- [x] T14 Rediseño de `apps/customer` (white-label, carta directa, hoja de confirmación, carrito, pedidos con línea de tiempo)
- [x] T15 Prueba de integración de marca, logo, carta pública, QR e `/auth/me` (36/36) y ADR-014
- [x] T16 Ingreso por QR sin PIN (`guestJoinSchema.pin` opcional), UI solo alias + 18+, ADR-015
- [x] T17 Rediseño UI panel: grid de mesas, detalle de mesa, comanda multi-producto y diálogos
- [x] T18 Solicitud de apertura de mesa libre (`TableOpenRequest`, aceptar/rechazar, notificación, cliente en espera) y app cliente en tema claro cálido; ADR-016
- [x] Checkpoint: `check:fast`, builds y suite completa 37/37

# Hito 3 — endurecimiento y despliegue

- [x] T1 Migración C-11 triggers de inmutabilidad
- [x] T2 Helper de limpieza de tests y prueba de triggers
- [x] T3 C-13 cierre de respaldo sin turno y permiso QR
- [x] T4 C-15 reserva blanda y vencimiento de pendientes
- [x] T5 C-16 pagos parciales (total >= pagado)
- [x] T6 Prueba e2e API flujo completo
- [x] T7 Workflow CI
- [x] T8 Runbook y plantillas de despliegue VPS
- [x] T9 ADRs y documentación
- [x] T10 Revisión final y verificación completa
- [x] T11 Payment en triggers de inmutabilidad (`20261221000005_payment_immutable`)
- [x] T12 TTL de vencimiento de pedidos por local (`20261221000006_local_pending_order_ttl`) y en `/configuracion`
- [x] T13 Bloqueo de cierre de caja con mesas abiertas (ADR-021)
- [x] T14 Guías paso a paso por ruta con `driver.js`, Centro de ayuda y progreso JWT-only (ADR-022, EX-02)
- [x] T15 Pruebas de guías y de cierre de caja bloqueado
- [x] T16 Ayuda mínima en la app del cliente (hoja «¿Cómo funciona?»)
- [x] T17 Rediseño del Dashboard con gráficos SVG (línea, dona, histograma, barras)
- [x] T18 Exportación del Dashboard a Excel `.xlsx` (API, exceljs) y PDF por impresión
- [x] T19 Selects con Radix y DatePicker con react-day-picker en todo el panel; filtros/paginación en Mi asistencia
