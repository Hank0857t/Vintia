# Plan de implementación: Fase 8 — Backend de dashboard, historial y cierre

## Resumen

Completar el backend de los Módulos 10 y 11 y las pruebas de cierre de Fase 8 sin cambios de
esquema: dashboard agregado en SQL, historial de `ActivityLog` con exportación CSV segura,
pruebas de métricas/permisos/truncado y concurrencia de última unidad. Aplicando
`planning-and-task-breakdown`, `api-and-interface-design`, `incremental-implementation`,
`test-driven-development` (concurrencia), `security-and-hardening`, `performance-optimization`,
`code-review-and-quality` y `source-driven-development` (Prisma `$queryRaw` + `Prisma.sql`).

## Decisiones de diseño (ADR-012)

- Días de negocio del local (`America/Lima`) convertidos a `[startUtc, endUtc)`; rango máximo 366
  días; defaults: dashboard 7 días, historial 30 días.
- Métricas: venta = `OrderItem.lineTotal` `ENTREGADO` por `deliveredAt`; ticket promedio = ventas /
  `checkId` distintos; compra = `Purchase.total` `RECIBIDA` por `receivedAt`; caja =
  `CashMovement`/`Payment` por `createdAt`; stock bajo = `quantity <= minStock`; tiempos =
  promedios en segundos.
- Historial: `BigInt` como string, filtros por local, permiso propio/exportar; exportación
  restringida a lo propio si no hay `historial.ver`; CSV con `common/csv.ts` (BOM, anti-fórmulas,
  5000 filas, `X-Export-Truncated`).
- Sin migraciones: índices actuales; anotar índices futuros recomendados para volumen alto.

## Tareas

- [x] T1 Esquemas Zod compartidos (`historyListQuerySchema`, `historyExportQuerySchema`,
  `dashboard*QuerySchema`) y build de `@vintia/shared`.
- [x] T2 Utilidades comunes `date-range.ts` y `csv.ts`; asistencia reutiliza CSV.
- [x] T3 Módulo `history` (`/api/historial`, `/mio`, `/exportar`) con permisos y CSV.
- [x] T4 Módulo `dashboard` (`/resumen`, `/ventas`, `/productos-top`, `/compras`, `/caja`,
  `/stock-bajo`, `/tiempos`) con SQL parametrizado.
- [x] T5 Pruebas de integración `test/reports.test.ts` (métricas, filtros, permisos, CSV seguro y
  truncado, concurrencia de aceptación por última unidad).
- [x] T6 Documentación: ADR-012, `docs/permisos.md`, estado, README, AGENTS, CONSTRAINTS.
- [x] Checkpoint: `check:fast`, build API, suite completa 34/34.

## Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| SQL crudo con inyección | `Prisma.sql` con parámetros enlazados; `unit`/formato salen de lista blanca |
| Fechas UTC vs zona horaria | Conversión explícita con zona del local y `AT TIME ZONE` en SQL |
| Fugas entre locales | Todos los endpoints filtran por `actor.branchId`; permisos explícitos |
| BigInt en JSON | `ActivityLog.id` se serializa como string |
| Volumen alto sin índices nuevos | Documentado en ADR-012; medir y migrar índices con aprobación |
