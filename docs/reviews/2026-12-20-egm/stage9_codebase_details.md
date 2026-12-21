# Stage 9 — Revisión de contraste con el código (egm-codebase-details)

- Revisor: Goldfish `egm-codebase-details` (contexto fresco, solo lectura). Fecha: 2026-12-20.
- Alcance: `docs/prompt-vintia.md`, `docs/permisos.md`, ADRs 001–009, `docs/estado-proyecto.md`,
  `README.md`, `AGENTS.md`, `CONSTRAINTS.md`, `schema.prisma`, migraciones, `apps/api/src/**`,
  `apps/api/test/**`, `packages/shared/src/**` y esqueletos de `apps/admin` y `apps/customer`.
- Verificación estática; no ejecutó `typecheck`, `build` ni la suite (la cifra 19/19 es declarada).

## 🔴 Blocker

### B-01. La auditoría confía en `X-Forwarded-For` siempre, aunque `TRUST_PROXY` esté desactivado; la documentación afirma lo contrario
- Evidencia: `apps/api/src/common/decorators/request-meta.decorator.ts:7-13` lee `x-forwarded-for`
  directo y lo guarda como `ip` de `ActivityLog`/`RefreshToken`; no consulta `request.ip` ni
  `TRUST_PROXY`. `main.ts:34-40` dice que `TRUST_PROXY` controla el rate limit **y la auditoría**;
  `README.md`, `AGENTS.md`, `docs/permisos.md` y `ADR-006` afirman que `X-Forwarded-For` solo se
  confía si hay proxy inverso.
- Discrepancia: el rate limiting de Express sí respeta `trust proxy`, pero `RequestMetaParam` no.
  Cualquier cliente directo puede falsificar la IP y el `deviceInfo` (user-agent) en `ActivityLog`;
  `auth-user.ts:22` comenta “nunca datos del cliente” cuando `deviceInfo` es el User-Agent recibido.
- Impacto: integridad de auditoría, atribución e investigación de incidentes rotas.
- Recomendación: usar `request.ip` (que resuelve Express con `TRUST_PROXY`) en
  `extractRequestMeta` y dejar de leer `x-forwarded-for` en crudo; prueba de regresión con
  `TRUST_PROXY` vacío y con proxy configurado; corregir el comentario de `auth-user.ts:22`.

## 🟡 Major

### M-01. `ActivityLog`, `InventoryMovement` y `CashMovement` no tienen inmutabilidad en base de datos; los tests los borran
- Evidencia: `ActivityService` no expone update/delete, pero no hay trigger ni permisos SQL en las
  migraciones; `apps/api/test/api.test.ts:237-250` y `business.test.ts:247-250,274,286` ejecutan
  `activityLog.deleteMany`, `inventoryMovement.deleteMany` y `cashMovement.deleteMany`. `ADR-004`
  reconoce que triggers/permisos de BD quedan para Fase 8.
- Discrepancia: el prompt (`:408`) exige “Sin UPDATE ni DELETE. Revocar permisos o trigger”;
  README/ADR presentan la inmutabilidad como garantía cuando solo es convención de servicio.
- Recomendación: implementar defensa (rol de aplicación con `REVOKE UPDATE, DELETE` o trigger
  `BEFORE UPDATE OR DELETE`) vía migración aprobada; o registrar desviación con fecha y alcance en
  `docs/estado-proyecto.md` y ADR-004. Adaptar tests que borran movimientos.

### M-02. `LocalSettings.taxRate` no se usa: el IGV “configurable” queda fijado en 18 en productos nuevos
- Evidencia: `schema.prisma:307` define `LocalSettings.taxRate`; `ADR-002` dice que es el IGV por
  defecto del local; `packages/shared/src/schemas.ts:477` usa `.default(18)`, `schema.prisma:368`
  `@default(18)`, `seed.ts:56` escribe 18, y `products.service.ts:213` toma `input.taxRate` sin leer
  `LocalSettings`. `DEFAULT_IGV_RATE` (`constants.ts:7`) no se reutiliza.
- Impacto: cambiar `LocalSettings.taxRate` no afecta productos nuevos ni pedidos; el formulario de
  configuración de Fase 5 mostraría un IGV que no gobierna el alta.
- Recomendación: al crear producto, resolver default desde `LocalSettings.taxRate` del `branchId`;
  reutilizar `DEFAULT_IGV_RATE` o eliminar el campo local si solo es por producto. Documentar.

### M-03. Faltan endpoints/módulos que Fase 5 necesita y ninguna fase los planifica
- Evidencia: `docs/permisos.md` declara `GET /api/historial`, `/historial/mio`, `/historial/exportar`,
  `GET/PATCH /api/configuracion/local`, `GET/PUT /api/guias/progreso`. No existe controlador ni
  módulo en `apps/api/src/` ni en `app.module.ts`. `docs/estado-proyecto.md` planifica Fase 5 con
  pantallas de historial y `docs/permisos.md` incluye `/configuracion`, pero no asigna el backend de
  historial/configuración/guías a ninguna fase.
- Impacto: bloqueo de arranque de Fase 5, ampliación silenciosa de alcance o pantallas simuladas.
  `PUT /api/guias/progreso` será escritura del personal y necesitará `@Idempotent()` y auditoría.
- Recomendación: tarea explícita para backend de Historial, Configuración local y Progreso de
  guías, con contratos Zod en `packages/shared/src/schemas.ts`, permisos, exportación reutilizando
  CSV de asistencia y pruebas; definir campos editables y contrato de `GET /api/guias/progreso`.

### M-04. Fase 5/7 no tiene instaladas las dependencias del stack exigido y `AGENTS.md` prohíbe añadirlas sin aprobación
- Evidencia: prompt `:44-52` exige React Router, Tailwind + shadcn/ui, Recharts/ECharts, TanStack
  Query, Zustand, RHF + Zod, PWA (`vite-plugin-pwa`/Workbox) y `driver.js`. `apps/admin/package.json`
  y `apps/customer/package.json` solo tienen `react`, `react-dom`, `@vintia/shared` y Vite/TS;
  `zod` no es dependencia directa de los frontends. Faltan `web-push` (Fase 6) y librería de
  gráficos (Fase 8).
- Recomendación: lista cerrada de dependencias a aprobar, compatibles con React 19/Vite 6; decidir
  si `zod` se añade a frontends o se reexporta desde `@vintia/shared`; ídem `web-push` en Fase 6.

### M-05. Fase 7 requiere cambios de esquema y contratos que no están definidos ni aprobados
- Evidencia: prompt `:252,233-234,259` exige confirmación de pedidos QR, cancelación del cliente en
  ventana configurable y visibilidad de pedidos propios/compartidos “según configuración”.
  - `OrderItem` no tiene campos de confirmación ni estado `POR_CONFIRMAR`.
  - `OrderItem.cancelledById` es FK a `User`; no hay `cancelledByGuestId` (sí
    `createdByGuestId`).
  - `LocalSettings` no tiene ajuste de visibilidad de pedidos de otros guests en cuenta compartida.
  - `TableSession.ageConfirmedAt` y `Guest.ageConfirmedAt` coexisten sin fuente de verdad.
  - `JWT_GUEST_SECRET` está en `.env.example`, sin código ni contrato público en `docs/permisos.md`.
- Recomendación: antes de Fase 7, ADR/contrato con endpoints públicos, persistencia de confirmación,
  cancelación de invitado (FK/campo + `ActivityLog` `GUEST`), ajuste de visibilidad, fuente de
  `ageConfirmedAt`, invalidación por `TableSession.closedAt`, límites por dispositivo/mesa y
  migración aprobada.

### M-06. Fase 6 tiene decisiones de diseño sin resolver que probablemente exijan esquema o infraestructura
- Evidencia: no existe `NotificationService` ni interfaz de canales ni módulo registrado.
  `LocalSettings.pendingEscalationMinutes` existe pero no hay columnas/tabla para persistir
  notificación/escalamiento; reiniciar la API perdería estado en memoria. El área se representa en
  `User.preparationArea` y `WorkShift.area` sin precedencia. La regla 359 habla de zonas asignadas
  por mesero, pero solo existe `Table.assignedWaiterId`. `PushSubscription` no tiene `branchId`.
  `apps/api/package.json` no incluye `web-push`.
- Recomendación: ADR de notificaciones antes de implementar: interfaz `NotificationChannel`,
  persistencia de escalamiento, precedencia de área, alcance de `assignedWaiterId`/zonas,
  `branchId` en `PushSubscription` y dependencia `web-push`. Reutilizar `WS_ROOMS`, `userRoom`,
  `tableSessionRoom` y `domain-events.ts`.

### M-07. `POST /api/pedidos/:id/aceptar` no comprueba caja abierta; se puede “vender” con caja cerrada
- Evidencia: `OrdersService.create` exige caja abierta (`orders.service.ts:128-136`); `accept`
  (`:284-364`) no. Un `PENDIENTE` creado con caja abierta puede aceptarse tras el cierre: descuenta
  stock y crea `VENTA` sin caja abierta. Regla 3 del prompt y `docs/permisos.md` dicen que no se
  registran ventas/pedidos/cobros con caja cerrada.
- Recomendación: decidir si aceptar es venta y, si aplica, comprobar caja abierta en `accept` (con
  el mismo lock/consulta que `create`), prueba de integración y actualizar `docs/permisos.md`/
  ADR-008.

### M-08. La marcación manual de asistencia exige `asistencia.marcar` además de `asistencia.corregir`
- Evidencia: `POST /asistencia/entrada` y `/salida` tienen `@RequirePermissions(asistencia.marcar)`
  (`attendance.controller.ts:53-55,84-86`); `resolveClockAction` con `MANUAL` exige además
  `asistencia.corregir` (`attendance.service.ts:1175-1180`). `docs/permisos.md:126,198` solo nombra
  `corregir`.
- Impacto: supervisor con `corregir` pero sin `marcar` recibe `403`; matriz de permisos incompleta.
- Recomendación: definir regla y reflejarla en docs; si MANUAL basta con `corregir`, separar
  endpoints o permitir OR; si requiere ambos, documentarlo y cubrir con test.

### M-09. El lock de asistencia no está centralizado en `common/prisma-locks.ts`, contra ADR-009
- Evidencia: `attendance.service.ts:40-53` define `ATTENDANCE_LOCK_NS = 4101` y
  `lockAttendanceUser` localmente. `ADR-009:34-38` afirma “Se centralizaron locks de transacción en
  `common/prisma-locks.ts`” y lista namespaces 4102–4203; `prisma-locks.ts` no contiene 4101.
- Recomendación: mover `lockAttendanceUser` a `common/prisma-locks.ts`, documentar namespace 4101 y
  actualizar ADR-009.

### M-10. ADR-007 afirma que los tests lanzan dos pedidos concurrentes por la última unidad, pero la prueba es secuencial
- Evidencia: `ADR-007:100-102` dice “los tests de integración lanzan dos aceptaciones simultáneas y
  dos pedidos por la última unidad”. `business.test.ts:1699-1746` crea y acepta los pedidos 6 y 7
  secuencialmente (`await` antes del siguiente); solo la aceptación concurrente del mismo ítem
  (`:1247-1265`) es concurrente. README también afirma que la última unidad se protege por
  concurrencia.
- Recomendación: añadir prueba real con dos `aceptar` simultáneos sobre dos ítems que compiten por
  la última unidad (uno `409`, stock 0) o corregir ADR-007/README.

### M-11. ADR-009 dice que toda violación única de Prisma se traduce a `409`, pero catálogo y mesas no lo hacen
- Evidencia: `ADR-009:44-46`; `ProductsService` captura `isPrismaUniqueError`
  (`products.service.ts:220-225,383-388`), pero `catalog.service.ts:101-123` y `tables.service.ts:205-251`
  no tienen try/catch; un P2002 sube como 500.
- Recomendación: envolver escrituras únicas de catálogo y mesas con `isPrismaUniqueError()` → 409, o
  calificar el ADR; añadir prueba de duplicado.

### M-12. La regla de idempotencia y su verificador tienen una excepción no documentada para `logout`
- Evidencia: `CONSTRAINTS.md` y `AGENTS.md` dicen que la única excepción son `login`/`refresh`;
  `auth.controller.ts:57-65` implementa `POST /auth/logout` sin `@Idempotent()`; `ADR-005` sí lo
  reconoce. `scripts/check-constraints.mjs:143` exime **todo** `auth.controller.ts`.
- Recomendación: actualizar `CONSTRAINTS.md`/`AGENTS.md` para listar `logout` como excepción
  explícita y acotar el script a `login`/`refresh`/`logout` (cualquier otra escritura en
  `AuthController` debe fallar el check).

### M-13. El PIN de sesión de mesa no es único bajo concurrencia
- Evidencia: `TablesService.openSession` solo toma `lockTableRow(tx, tableId)` (`tables.service.ts:478-480`)
  y busca PIN libre entre sesiones abiertas del local (`:496-512`). Dos aperturas simultáneas de
  mesas distintas no se serializan; ambas pueden elegir el mismo PIN. No hay índice único parcial
  `(branchId, pin) WHERE closedAt IS NULL`. `docs/permisos.md` afirma PIN libre en el local.
- Recomendación: lock por local al asignar PIN (o índice único parcial en migración aprobada) y
  prueba de concurrencia de dos mesas; documentar regla de unicidad.

### M-14. Matriz de permisos de rutas de Fase 5 ambigua para `/caja`, `/pedidos` y `/configuracion`
- Evidencia: `docs/permisos.md` asigna `/caja` a `caja.movimientos.ver`, `/pedidos` a
  `mesas.pedidos.aceptar`, `/configuracion` a `configuracion.local.editar`; la convención del
  prompt es `.ver`. Un cajero con `caja.apertura.ejecutar`/`cierre.ejecutar` sin
  `caja.movimientos.ver` no entra a `/caja`; un barman con `notificaciones.pedidos.recibir` sin
  `mesas.pedidos.aceptar` no entra a `/pedidos`; `/configuracion` no tiene permiso de solo lectura.
- Recomendación: definir reglas de acceso (permiso único u OR), agregar permisos `.ver` que falten
  o justificar excepciones y alinear guías.

### M-15. El significado de `accountMode` frente a dividir/mover ítems no está regulado ni definido
- Evidencia: prompt `:184-189` describe `SHARED`, `SPLIT` y “modo mixto”; `ChecksService.split` y
  `moveItems` funcionan en cualquier `accountMode`; `changeMode` solo impide volver a `SHARED` si
  hay más de una cuenta abierta (`tables.service.ts:569-620`). No existe modo `MIXTO` ni reglas de
  UI documentadas.
- Recomendación: documentar semántica operativa en `docs/permisos.md` o ADR (¿`SHARED` permite
  dividir?, ¿`moveItems` cambia implícitamente a mixto?, ¿qué pasa con `accountMode` al dividir?).

### M-16. PIN personal y geolocalización del prompt no existen ni están planificados, pero las guías de Fase 5 los prometen
- Evidencia: prompt `:276-281` exige QR, PIN personal, geolocalización y manual; guía “Marcar
  asistencia” (`:524`) dice “Iniciar turno (QR/PIN)”; `docs/permisos.md:203-204` y `README` admiten
  que PIN y geolocalización no se implementan por falta de columnas. `LocalSettings.geofenceRadiusMeters`
  existe pero `Branch`/`Attendance` no tienen coordenadas.
- Recomendación: decisión explícita: (a) ampliar esquema (PIN + lat/lng + radio) con migración
  aprobada, o (b) registrar en ADR/roadmap que PIN/geo quedan fuera del MVP, corregir guías y texto
  de configuración; no dejar `geofenceRadiusMeters` sin semántica.

## 🟢 Nit

- **N-01. `docs/estado-proyecto.md` afirma “25 registros de ActivityLog del seed”, pero el seed no
  escribe ninguno** (`seed.ts:230-251`). Corregir la nota o aclarar su origen.
- **N-02. Reporte de asistencia usa ventana de 12 h frente a `EARLY_CLOCK_IN_MINUTES = 120`** del
  marcado (`attendance.service.ts:56,1029-1035`). Reutilizar la constante o justificar la ventana.
- **N-03. Bloqueo de stock con lock asesor por hash, no `SELECT … FOR UPDATE` como pide el prompt**
  (`prisma-locks.ts:83-102`); documentado en ADR-007/009 pero conviene explicitar la limitación
  (solo cubre escritores que usan el helper) y evitar mezclar mecanismos sin orden común.
- **N-04. `buildActivity` duplicado** en casi todos los servicios (`catalog`, `products`, `stock`,
  `purchases`, `cash`, `tables`, `checks`, `orders`; además inline en `attendance`, `shifts`,
  `users`, `roles`, `auth`). Extraer helper común para nuevos módulos (Fase 7 `GUEST`).
- **N-05. CSV de asistencia y formato monetario no compartidos** (`attendance.service.ts:156-194,1088-1159`):
  Historial/Dashboard tenderán a copiar `csvCell`/BOM/truncado y reglas de redondeo. Planificar util
  CSV común y helpers de formato en `packages/shared` sin Prisma.
- **N-06. Reutilización recomendada:** `PERMISSIONS`/`PERMISSION_TREE`, `schemas.ts`, `constants.ts`
  (`CUSTOMER_TABLE_PATH`, `WS_ROOMS`, `tableSessionRoom`, `userRoom`), `domain-events.ts`,
  `common/money.ts`, `check-totals.ts`, `time.utils.ts`, `prisma-locks.ts`,
  `ActivityService.record(entry, tx)`; `DEFAULT_IGV_RATE` definido pero sin usar (M-02). No usar
  literales mágicos de permisos/eventos.
- **N-07. `OrdersService.reassign` emite evento aunque no cambie el responsable**
  (`orders.service.ts:455-457,481-484`). Devolver `changed` y emitir solo si cambió; test.
- **N-08. El verificador de constraints tiene huecos:** `ANY_PRODUCTION` no detecta
  `Record<string, any>` ni `type X = any`; `UNFINISHED` no cubre `throw new NotImplementedException()`;
  la excepción de auth es por archivo completo (M-12). Endurecer patrones con el AST de TypeScript
  y acotar excepciones por método; añadir pruebas del script.
- **N-09. Textos y referencias menores desactualizadas:** `apps/admin/src/App.tsx` aún dice “Fase 1
  completada”; `docs/permisos.md` omite `POST /api/ajustes-stock` entre los 201 y no lista acciones
  existentes como `table.reactivated`, `product.reactivated`, `category.reactivated`,
  `brand.reactivated`, `supplier.reactivated` ni `attendance.manual_clock_in/out`; `README` no
  incluye en su árbol los nuevos docs.

## Requisitos del prompt Fases 1–4: faltantes o parciales

| Requisito | Estado real | Evidencia |
|---|---|---|
| Combinación configurable de métodos de asistencia: QR, PIN personal, geolocalización, manual | Solo APP, QR y MANUAL; sin columnas de PIN ni coordenadas; `geofenceRadiusMeters` huérfano | `schema.prisma`, `attendance.service.ts`, `docs/permisos.md` |
| Inmutabilidad garantizada de `ActivityLog`/movimientos | Solo por convención de API; tests borran filas | `ADR-004`, `api.test.ts`, `business.test.ts` |
| Historial: consulta, timeline, exportación | Sin módulo/endpoints; Fase 5 lo asume en UI | `docs/permisos.md`, `app.module.ts` |
| Configuración local: lectura/edición y uso de IGV configurable | Sin endpoints; `LocalSettings.taxRate` no gobierna productos | `docs/permisos.md`, `ADR-002`, `schemas.ts` |
| Guías: progreso por usuario en servidor | Sin endpoints `/api/guias/progreso`; modelo `UserGuideProgress` sí existe | `docs/permisos.md`, `schema.prisma` |
| Confirmación de pedidos QR y flujo de invitados | Diferido a Fase 7 sin campos de confirmación ni contrato público; cancelación de invitado sin FK | `docs/estado-proyecto.md`, `schema.prisma` |
| Notificaciones WebSocket/Web Push y escalamiento | Sin `NotificationService` ni persistencia de escalamiento; eventos se emiten pero nadie los consume | `app.module.ts`, `domain-events.ts` |
| Concurrencia de “última unidad” probada | Código usa lock asesor; test de última unidad secuencial | `orders.service.ts`, `business.test.ts`, `ADR-007` |
| “No ventas con caja cerrada” | `accept` no comprueba caja; solo `create`, movimientos y cobros | `orders.service.ts` |
| Historial de auditoría de todos los eventos de Módulo 10 | Caja, inventario, pedidos, asistencia, auth, roles y usuarios sí; acciones de invitados no existen aún (Fase 7) | `docs/permisos.md`, `business.test.ts` |

## Ambigüedades relevantes para Fase 5/7

- **“Rechazar” pedido**: no hay endpoint de rechazo; se usa `POST /api/pedidos/:id/anular` con
  motivo y permiso `mesas.pedidos.anular`. La UI debe mapearlo y documentarlo.
- **Vista de mesas**: `GET /api/mesas` y `GET /api/mesas/:id` devuelven solo resumen de
  sesión/cuentas; el estado por ítem con responsables está en `GET /api/sesiones/:id` o
  `GET /api/pedidos?tableId=`. No duplicar endpoint sin decidir fuente de verdad.
- **`TableStatus`**: el prompt habla de `CERRADA/INACTIVA`; el modelo usa `INACTIVA` + `isActive` y
  al cerrar sesión vuelve a `LIBRE`. Confirmar que la UI muestra `INACTIVA` como desactivada.
- **Fase 7 — endpoints públicos y rate limiting**: `docs/permisos.md` no enumera rutas; el
  `ThrottlerModule` global es 120/min por IP, no por dispositivo/mesa; falta diseño de límites y de
  `JWT_GUEST_SECRET`.
- **Fase 7 — invalidación de JWT de invitado**: comprobar `TableSession.closedAt` en cada request
  (equivalente a `tokensValidAfter`), definido en contrato antes de implementar.
- **Fase 6 — destinatarios**: `Table.assignedWaiterId` cubre “mesero asignado”, no “zonas”;
  `WorkShift.area` y `User.preparationArea` pueden discrepar; definir precedencia y si zonas se
  asignan por `Table.zone` o por modelo nuevo.

## Reutilización recomendada (resumen operativo)

1. Permisos, rutas y guías: usar siempre `PERMISSIONS`/`PERMISSION_TREE` de `@vintia/shared`.
2. Formularios: reutilizar `packages/shared/src/schemas.ts`; agregar esquemas faltantes
   (configuración local, guías, públicos Fase 7) ahí y no en cada frontend.
3. Dinero/fechas: `common/money.ts`, `check-totals.ts`, `time.utils.ts`; en frontends mostrar
   strings formateados por la API sin recalcular dinero.
4. Concurrencia: todo stock/caja/pedido nuevo debe usar `common/prisma-locks.ts`; mover
   `lockAttendanceUser` allí (M-09).
5. Eventos/WebSocket: reutilizar `domain-events.ts`, `WS_ROOMS`, `tableSessionRoom`, `userRoom`.
6. Auditoría: unificar builder de `ActivityLog` (N-04) y pasar `tx` a `ActivityService.record` en
   toda escritura, incluida Fase 7 con `ActorType.GUEST`.
7. Exportaciones: extraer `csvCell`/BOM/truncado de asistencia para Historial y Dashboard;
   reutilizar `X-Export-Truncated`.
8. Tests: la suite actual usa limpieza destructiva de tablas históricas; al añadir inmutabilidad de
   BD (M-01), adaptar fixtures/permisos de test antes de Fase 8.

## Nota de cierre

No se ejecutaron pruebas ni builds; los puntos sobre 19/19, migraciones aplicadas y estado de la
base son declarados por la documentación. El único bloqueo de seguridad inmediato es B-01; los
mayores riesgos de planificación son M-01, M-03, M-05, M-06 y M-07.
