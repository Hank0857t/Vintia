# Mapa de Skills de Vintia por fase y módulo

Este documento es el plan de uso de Skills acordado para Vintia. Se consulta al inicio de cada
fase o módulo; **no se cargan todas las Skills de golpe**: se eligen las que aplican a la tarea
en curso para no inundar el contexto. El detalle de skills de contexto, constraints, ADRs y
revisión Goldfish ya está aplicado (ver `AGENTS.md`, `CONSTRAINTS.md`, `docs/decisions/` y
`docs/reviews/2026-12-20-egm/consolidated_review_report.md`).

## Protocolo de uso

1. Al abrir una fase o módulo, leer `AGENTS.md`, `CONSTRAINTS.md`, `docs/estado-proyecto.md` y
   este mapa.
2. Cargar con la herramienta `skill` solo las Skills indicadas para esa fase/módulo **antes** de
   planificar o escribir código.
3. Aplicar los checkpoints obligatorios:
   - Antes de lógica crítica (caja, stock, aceptación atómica, idempotencia, Guard de permisos):
     `test-driven-development`.
   - Antes de cerrar un módulo sensible (auth, roles, asistencia, caja, pedidos, endpoints
     públicos QR): `security-and-hardening`.
   - Al cerrar cada módulo: `code-review-and-quality` + `pnpm check:fast` + pruebas de
     integración; si falla algo, corregir código, no debilitar `CONSTRAINTS.md` ni las pruebas.
   - Para decisiones de alto riesgo (concurrencia de stock, transacciones de caja, reversas):
     `doubt-driven-development`.
   - Para cambios de modelo o migraciones con datos: `deprecation-and-migration` (y aprobación
     explícita del usuario antes de tocar `schema.prisma`).
4. Si una Skill no está instalada en el entorno, indicarlo antes de improvisar una alternativa.
5. Las Skills no reemplazan `CONSTRAINTS.md`, los ADRs ni `docs/permisos.md`; si hay conflicto,
   manda el contrato del proyecto y se actualiza la documentación.

## Estado actual

- Fases 1–4 (backend núcleo y negocio), endurecimiento de auditoría, Hito 1 (Fase 5 reducida:
  panel mínimo usable), Hito 2 (Fases 6 y 7: tiempo real/notificaciones + app del cliente por
  QR) y backend de Fase 8 (dashboard, historial, exportaciones y pruebas de concurrencia)
  completados (2026-12-21); configuración local C-12, dashboard/historial, pantallas `/dashboard`,
  `/historial`, `/historial/mio` y `/configuracion`, marca local (logo/color) y carta directa por
  QR con tarjeta imprimible implementados (ADR-014).
- Decisiones C-04, C-10, C-12 y marca/QR directo aplicadas; **Hito 3 completado (2026-12-21)**:
  C-11, C-13, C-15 y C-16 resueltos (ADR-017 a ADR-020), e2e API, CI y runbook VPS en `deploy/`.
- Siguiente bloque: guías del Módulo 12 (C-08), fotos de producto si se confirman y despliegue
  real en VPS.
- En este entorno todas las Skills listadas abajo están instaladas en
  `C:\Users\hank0\.config\opencode\skills`. Las herramientas de Playwright están disponibles vía
  MCP (`playwright.*`); no existe una skill local llamada «MCP Playwright».

---

## Backend — Fases 1 a 4 (completadas), 6 y 8, y correcciones pendientes

| Skill | Cuándo usarla | Aplicación concreta en Vintia |
|---|---|---|
| `planning-and-task-breakdown` | Al empezar cada fase o bloque de correcciones | Dividir Fase 6 (notificaciones/WebSocket/push), Fase 8 (dashboard/exportaciones/pruebas) y las correcciones del informe Goldfish en tareas ordenadas y verificables |
| `incremental-implementation` | Durante todo el backend | Un módulo/endpoint a la vez; cada paso deja typecheck/build/tests en verde antes de seguir |
| `api-and-interface-design` | Al diseñar endpoints, DTOs y errores | Contratos de respuesta en `packages/shared`/docs, errores `409` de aceptación atómica y conflictos de estado, paginación uniforme, contratos públicos de Fase 7; resolver C-07 y C-09 del informe |
| `test-driven-development` | Solo en lo crítico | Escribir primero pruebas de cierre de caja, descuento de stock, última unidad concurrente, aceptación atómica, idempotencia (replay/conflicto) y `PermissionsGuard`; incluye C-02 y C-23 |
| `security-and-hardening` | Antes de cerrar cada módulo sensible; la más importante del backend | Revisar auth/JWT, `tokensValidAfter`, roles/anti escalada, rate limiting, QR rotativo y endpoints públicos de mesa, cabeceras, validación Zod, fuga de datos; aplicarla al corregir C-01 (IP de auditoría), C-10 (idempotencia) y antes de Fase 7 |
| `source-driven-development` | Al implementar con NestJS, Prisma 6/7, `web-push`, Workbox/Service Worker | Verificar APIs vigentes en documentación oficial antes de usar patrones; en particular Fase 6 (`web-push`, gateways WS) y migraciones Prisma |
| `doubt-driven-development` | Decisiones de mayor riesgo | Concurrencia de stock (reserva blanda de pendientes, última unidad), transacciones de caja/cierre, reversas inmutables, triggers de inmutabilidad en BD |
| `deprecation-and-migration` | Migraciones Prisma con datos reales y cambios de modelo sin pérdida | Tras aprobar C-04/C-13/C-20/C-11: migración aditiva, respaldo, `pnpm db:deploy`, compatibilidad de datos y rollback; recordar que el índice funcional `Role_name_lower_key` vive solo en SQL |
| `code-review-and-quality` | Al terminar cada módulo, antes de pasar al siguiente | Revisar el diff con foco en lógica, seguridad, concurrencia, pruebas y necesidad de cada línea; no debilitar `CONSTRAINTS.md` |
| `git-workflow-and-versioning` | Commits pequeños y rama por fase | Preparar commits atómicos por módulo/fase cuando el usuario lo autorice (hoy `vintia-demo` tiene cambios sin commitear; no commitear sin permiso) |
| `observability-and-instrumentation` | Fase 6 y despliegue | Logs/estructura para saber si WebSocket y push llegan, entregas fallidas, escalamiento y reconexiones; sin loguear secretos ni tokens |
| `ci-cd-and-automation` y `shipping-and-launch` | Al desplegar en el VPS | Pipeline con `check:fast`, build y pruebas; respaldos de PostgreSQL, variables de entorno, healthchecks, plan de rollback y migraciones con `db:deploy` |
| `performance-optimization` | Fase 8 (y si aparecen cuellos en Fase 6) | Agregaciones SQL para dashboard/historial, evitar N+1, índices por local/fecha, paginación de caja/historial, medición antes de optimizar |

## Frontend — Fases 5 y 7, guías y dashboard

| Skill | Cuándo usarla | Aplicación concreta en Vintia |
|---|---|---|
| `frontend-ui-engineering` | Skill base de todo el frontend | UI accesible, responsive, estados de carga/error/vacío, manejo de estado con TanStack Query/Zustand, formularios RHF+Zod, `ProtectedRoute` y menú filtrado |
| `pick-ui-library` | Una vez al inicio de Fase 5, antes de instalar dependencias | Validar librerías propuestas (Router, Tailwind/shadcn, gráficos, árbol de permisos, drawers, command menu, toasts, driver.js, QR) y cerrar la lista que se pedirá aprobar (C-06) |
| `ui-ux-pro-max` | Una sola vez al inicio de Fase 5 | Definir paleta y tipografía del panel; evaluar modo oscuro para barra/cocina |
| `ask-sonner` | Si se elige Sonner para toasts | Notificaciones de éxito/error/conflicto (`409`), reintentos idempotentes y avisos de pedidos sin duplicar toasts |
| `mobile-native` | App del cliente (Fase 7) y PWA del mesero | Corregir 100vh, zoom en inputs, notch/safe-area, hover pegado, tap highlight y gestos; probar en móvil real |
| `impeccable` (critique, audit, polish) | Revisar y pulir cada pantalla terminada; **única Skill principal de diseño** | Auditoría visual/UX y pulido de login, mesas, bandeja, caja, inventario, roles y asistencia antes de darlas por terminadas |
| `break-ui` | En pantallas del POS antes de cerrar | Probar nombres larguísimos, cuenta con 40 ítems, stock 0, montos grandes, textos no latinos, listas vacías y errores |
| `web-design-guidelines` | Al cerrar el panel y cada flujo crítico | Revisión de accesibilidad, foco, teclado, contraste, semántica y UX; contrastar con los presupuestos de `CONSTRAINTS.md` |
| `prototype` | Antes de decidir pantallas clave | Comparar variantes de vista de mesas y bandeja de pedidos; validar con el flujo real antes de construir la versión final |
| `learn-taste` | Tras correcciones de diseño | Convertir decisiones de diseño en reglas permanentes en `DESIGN.md` para mantener consistencia entre pantallas |
| `gestures` | Si el carrito o un panel usa drawer/sheet arrastrable | Arrastre 1:1, interrupción, snap points y `touch-action` en cliente/mesero |
| `browser-testing-with-devtools` + Playwright (MCP) | Al probar flujos completos | Flujo e2e en navegador real: login → abrir mesa → pedir → aceptar → entregar → cobrar → cerrar caja; revisar consola, red, layout y errores |
| `performance-optimization` y `animation-performance` | Si dashboard o bandeja se sienten lentos | Perfilar render, listas grandes, animaciones (solo transform/opacity, 60 fps), memoización y carga diferida |
| `security-and-hardening` | Antes de cerrar Fase 5/7 | Roles/permisos en UI sin confiar en ella, manejo seguro de tokens, XSS, endpoints públicos y rate limiting del QR desde el contrato |

## Skills transversales ya aplicadas (Fase 1–4 y preparación de Fase 5)

| Skill | Estado | Artefactos |
|---|---|---|
| `context-engineering` | Aplicada | `docs/prompt-vintia.md`, `AGENTS.md`, `docs/estado-proyecto.md`, árbol documental del README |
| `constraint-driven-development` | Aplicada | `CONSTRAINTS.md`, `scripts/check-constraints.mjs`, `pnpm check:constraints`/`check:fast` |
| `documentation-and-adrs` | Aplicada | `docs/decisions/ADR-001` a `ADR-009` + índice |
| `egm-review` (Goldfish) | Aplicada | `docs/reviews/2026-12-20-egm/` (8 reportes + consolidado) |

## Orden recomendado para las próximas tareas

1. **Antes de Fase 5 (correcciones y decisiones del informe Goldfish):** cargar
   `api-and-interface-design`, `test-driven-development`, `security-and-hardening` y
   `doubt-driven-development` si se aprueba corregir C-01/C-02; aplicar
   `deprecation-and-migration` cuando se apruebe la migración de C-04/C-11/C-13.
2. **Inicio de Fase 5:** `planning-and-task-breakdown` → `pick-ui-library` + `ui-ux-pro-max` →
   `frontend-ui-engineering` + `mobile-native` (PWA mesero) + `ask-sonner` →
   `prototype` en mesas/bandeja → `impeccable` + `break-ui` + `web-design-guidelines` por
   pantalla → `learn-taste` para `DESIGN.md` → `browser-testing-with-devtools`/Playwright para
   flujos completos.
3. **Fase 6:** `planning-and-task-breakdown`, `api-and-interface-design`,
   `source-driven-development` (web-push/gateway), `observability-and-instrumentation`,
   `security-and-hardening`, `test-driven-development` en destinatarios,
   `code-review-and-quality`.
4. **Fase 7:** `frontend-ui-engineering`, `mobile-native`, `gestures`, `impeccable`, `break-ui`,
   `web-design-guidelines`, `security-and-hardening` para endpoints públicos/QR, Playwright e2e.
5. **Fase 8:** `planning-and-task-breakdown`, `performance-optimization`,
   `test-driven-development` (concurrencia/aceptación/stock), `code-review-and-quality`,
   `security-and-hardening`, `ci-cd-and-automation`, `shipping-and-launch`.
