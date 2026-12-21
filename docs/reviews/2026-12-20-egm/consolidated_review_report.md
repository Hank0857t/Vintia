# Revisión de diseño Vintia — Informe consolidado Goldfish (egm-review)

- **Fecha:** 2026-12-20
- **Documento objetivo:** `docs/prompt-vintia.md` (670 líneas; es la copia del prompt original
  adjunta por el usuario, sin `## Detailed Implementation Plan`: FeatureRange = 1..End,
  DetailedRange = N/A).
- **Contexto Goldfish:** `AGENTS.md`, `CONSTRAINTS.md`, `docs/estado-proyecto.md`,
  `docs/permisos.md`, `docs/decisions/` (ADR-001 a ADR-009), `README.md`,
  `apps/api/prisma/schema.prisma`, código de `apps/api/src` de Fases 1–4, pruebas de
  `apps/api/test` y esqueletos de `apps/admin` y `apps/customer`.
- **Preset aplicado:** revisión consolidada de especificación (sin plan detallado). Se ejecutaron
  las etapas 5–8 y una pasada de contraste con el código/readiness (etapa 9) porque el repo ya
  tiene implementadas las Fases 1–4 y la siguiente decisión es arrancar la Fase 5.
- **Regla de estilo:** español llano; crítica primero, sin halagos ni adjetivos promocionales.

## Revisores y reportes individuales

| Etapa | Revisor Goldfish | Reporte |
|---|---|---|
| 5 — Initial Zoom Out | `egm-zoom-out` | `stage5_zoom_out.md` |
| 5 — Contradicciones TRIZ | `egm-inventive-catalyst` | `stage5_inventive_catalyst.md` |
| 6 — Comprehension Test | `egm-comprehension` | `stage6_comprehension.md` |
| 7 — Critic Review (diseño) | `egm-design` | `stage7_design.md` |
| 7 — Estructura documental | `egm-structural` | `stage7_structural.md` |
| 7 — Estilo y precisión | `egm-style` | `stage7_style.md` |
| 9 — Contraste con código | `egm-codebase-details` | `stage9_codebase_details.md` |
| 9 — Readiness de Fase 5 | `egm-implementation-readiness` | `stage9_implementation_readiness.md` |

Nota de ejecución: los subagentes Goldfish corren en modo solo lectura; sus informes fueron
persistidos por el orquestador en `docs/reviews/2026-12-20-egm/`.

---

## Veredicto ejecutivo

**Las Fases 1–4 tienen una base sólida en el backend** (modelo multi-local, Decimal/snapshot
fiscal, aceptación atómica con stock, entrega única, reversas inmutables, idempotencia,
anti-escalada, caja única, `ActivityLog` transaccional). Pero **no está listo para arrancar la
Fase 5 sin cerrar decisiones previas**: hay un bug de seguridad en la auditoría de IP (B-01), una
regla de caja↔pedidos que se puede violar por una ventana de tiempo (aceptar con caja cerrada),
un cálculo de cierre de caja que mezcla cobros electrónicos con efectivo, y varios huecos de
contrato/alcance para el frontend (dependencias sin aprobar, pantallas sin backend, DTOs de
respuesta ausentes, permisos de ruta ambiguos, confirmación QR sin estado persistido, guías sin
contrato de progreso).

**Crítica primero — qué exige decisión antes de Fase 5:**

1. Corregir B-01 (IP de auditoría) y la regla de aceptar pedidos con caja abierta.
2. Decidir el cálculo del efectivo esperado de caja (solo `EFECTIVO` vs todos los medios).
3. Decidir el flujo de confirmación de pedidos QR y aprobar (o no) el cambio de modelo.
4. Definir el alcance real de Fase 5: rutas con backend existente vs adelantar backend de
   historial/configuración/guías.
5. Aprobar la lista de dependencias del panel.
6. Definir contrato de respuestas/DTOs y política de sesión/refresh/idempotencia del cliente.
7. Definir semántica de permisos de ruta y permisos faltantes.
8. Resolver alcance de asistencia (PIN personal/geolocalización, auto-cierre sin turno) y de
   notificaciones (destinatarios por permiso/área, monitor fijo, multi-instancia).
9. Decidir inmutabilidad en base de datos (trigger/permisos) y si el IGV del local gobierna
   nuevos productos.
10. Decidir política de cuentas con pago parcial y de stock pendiente (reserva/caducidad).

**Lo que se confirma sólido (no rehacer):**

- Multi-local con `StockLevel` por local y `branchId` en tablas del local (ADR-001).
- `Decimal`/snapshot fiscal, cálculo de línea y transporte como texto (ADR-002).
- `ActivityLog` transaccional sin FKs + movimientos inmutables por convención de API (ADR-004),
  con la salvedad de que falta la garantía en base de datos (C-11).
- Idempotencia por clave de usuario con replay/conflicto y liberación solo si falla el handler
  (ADR-005), con las salvedades de claves stale/invitados (C-10).
- Sesiones con access corto, refresh rotativo con revocación de cadena, `tokensValidAfter`,
  lockout atómico, anti-escalada y último administrador (ADR-006).
- Aceptación atómica (`WHERE status = 'PENDIENTE'`), entrega única, reversión con motivo y
  `REVERSA` de stock (ADR-007), con la salvedad de caja abierta (C-02) y reserva de pendientes
  (C-15).
- Caja única por local con lock asesor, apertura con asistencia abierta y cierre con diferencia
  (ADR-008), con la salvedad del efectivo esperado (C-03).
- Índice único funcional `Role_name_lower_key` y locks asesores/`FOR UPDATE` (ADR-009).
- `git` de la rama `vintia-demo` sin commitear; no se tocó código de producción en esta revisión.

---

## Matriz de trazabilidad (hallazgos crudos → acciones consolidadas)

| Acción consolidada | Fuentes crudas |
|---|---|
| C-01 IP de auditoría confía `X-Forwarded-For` con `TRUST_PROXY` apagado | codebase-details B-01 |
| C-02 Aceptar pedido con caja cerrada / cierre no bloquea consumo | design F-01; codebase M-07; zoom-out «aceptar con caja cerrada» |
| C-03 Cierre de caja mezcla cobros electrónicos con efectivo esperado | design F-02; comprehension 1 |
| C-04 Confirmación de pedidos QR sin estado/campos/contrato | design F-03; inventive F1; zoom-out B2; style 7; readiness M2; comprehension 7; codebase M-05; structural M3; comprehension 17 |
| C-05 Alcance Fase 5 vs backends faltantes | zoom-out B1; readiness B2; style 22; comprehension 15; codebase M-03; structural M5 |
| C-06 Dependencias del panel sin aprobar | readiness B1; codebase M-04 |
| C-07 Contrato de respuestas/DTOs ausente | readiness B3; readiness N4; codebase N-05/N-06 |
| C-08 Guías: progreso sin contrato/permiso y alcance sobredimensionado | readiness B4/M4; style 17/20; zoom-out «guías»; comprehension 20; codebase N-04 |
| C-09 Permisos de ruta y dependencias rotas | readiness B6/M10(functional); codebase M-08/M-14; inventive F5/F7; comprehension 14; style 15; structural M2 |
| C-10 Política de sesión/refresh/idempotencia cliente + stale/invitados/branch | readiness B7; zoom-out «refresh token»; style 20; inventive F10; comprehension 10; design F-10 |
| C-11 Inmutabilidad BD de `ActivityLog`/movimientos | design F-11; codebase M-01; inventive N8; comprehension 19; style 5 |
| C-12 Configuración local sin endpoint y `taxRate` local sin usar | readiness B5; codebase M-02; design F-07; style 6; comprehension 16 |
| C-13 Asistencia: PIN/geo, auto-cierre sin turno, pantalla QR | design F-04/F-08/F-16; inventive F4/F5; zoom-out; style 2/24; codebase M-16; comprehension 11/12 |
| C-14 Prompt/spec vs fuentes de verdad y divergencias documentales | structural B1/B2/M1/M4/M7/M8/M9; style 14/16/18/19/23/25; comprehension 18/19/22/23; readiness M9/M10; codebase N-09 |
| C-15 Stock pendiente sin reserva/caducidad | inventive F2; design F-06(contexto); comprehension 6 |
| C-16 Cuentas con pago parcial vs agregar/anular/mover | design F-06; comprehension 4 |
| C-17 Notificaciones: destinatarios, escalamiento, multi-instancia, dispositivos | design F-05/F-14; inventive F6/F8; zoom-out; style 11; codebase M-06; comprehension 13 |
| C-18 QR de mesa estático vs PIN de sesión; unicidad de PIN concurrente | design F-09; inventive F3; style 13; codebase M-13; comprehension 8 |
| C-19 Semántica de cuentas/modos/estados/edad por comensal | design F-17/N2; inventive N1; style 4/8/9/10/12/27; structural M4; comprehension 3/5/9; codebase M-15 |
| C-20 Facturación: afectación IGV, correlativos, outbox | design F-12; style 6; comprehension 17 |
| C-21 Escalabilidad dashboard/historial/consultas | design F-13; codebase N-02; style 21; comprehension 15 |
| C-22 Fase 5 UX/entrega: onboarding, PWA/WS, QR imagen, a11y/perf, offline, dashboard | readiness B8/M3/M5/M6/M7; zoom-out; style 17/21/25/26; codebase N-09; comprehension 21 |
| C-23 Pruebas/claims/deuda: última unidad secuencial, P2002, lock 4101, reassign, buildActivity, CSV, checker | codebase M-09/M-10/M-11; N-03/N-04/N-05/N-07/N-08; design F-13 |
| C-24 Multi-local en usuarios y tablas transversales; `922`/límites | design F-15/F-18/F-19; inventive N5/N6; style 25 |

---

## 🔴 Blocker (resolver/decidir antes de Fase 5)

### C-01 · La auditoría de IP confía en `X-Forwarded-For` aunque `TRUST_PROXY` esté desactivado
- **Fuente:** codebase-details B-01.
- **Evidencia:** `apps/api/src/common/decorators/request-meta.decorator.ts:7-13` lee
  `x-forwarded-for` directamente; `main.ts:34-40` dice que `TRUST_PROXY` controla rate limit y
  auditoría; `README.md`, `AGENTS.md`, `docs/permisos.md` y ADR-006 afirman que solo se confía con
  proxy. `auth-user.ts:22` comenta “nunca datos del cliente” pero `deviceInfo` es el User-Agent.
- **Impacto:** cualquier cliente directo falsifica la IP guardada en `ActivityLog`/`RefreshToken`.
- **Acción:** en `extractRequestMeta` usar `request.ip` (Express aplica `trust proxy`) y dejar de
  leer `x-forwarded-for` en crudo; prueba con `TRUST_PROXY` vacío y con proxy; corregir comentario.
  Es una corrección de código acotada que no requiere decisión de producto.

### C-02 · Se puede aceptar un pedido (descontar stock y crear `VENTA`) con la caja cerrada
- **Fuentes:** design F-01; codebase M-07; zoom-out.
- **Evidencia:** `orders.service.ts:128-136` exige caja abierta al crear; `accept` (`:284-364`) no
  la comprueba. `cash.service.ts:326-382` (`close`) no bloquea mesas abiertas ni pedidos
  pendientes. Regla crítica del prompt (`:165,618`) y `CONSTRAINTS.md`.
- **Escenario:** pedido creado con caja abierta → cajero cierra caja → otro empleado acepta →
  movimiento `VENTA` y stock descontado con caja `CERRADA`; luego el cobro falla con `409`.
- **Acción:** decidir y aplicar una política única en servidor: (recomendado) exigir caja
  `ABIERTA` también en `accept` (`409` claro) y añadir prueba de integración; alternativamente
  bloquear `close` con cuentas/ítems pendientes. Documentar en `docs/permisos.md` y ADR-008.

### C-03 · El cierre de caja suma tarjeta/Yape/Plin al efectivo esperado
- **Fuentes:** design F-02; comprehension 1.
- **Evidencia:** `checks.service.ts:318-340` crea `CashMovement` `INGRESO` para cualquier
  `PaymentMethod`; `cash.service.ts:385-407` calcula `expected = inicial + Σ ingresos − Σ egresos`
  sin distinguir medio y lo compara con `countedAmount`.
- **Escenario:** cobro de S/ 100 con tarjeta → el efectivo físico no cambia pero el esperado sube
  S/ 100 → el cierre marca faltante falso.
- **Acción:** decidir el criterio de arqueo. Recomendado: `expectedCash = inicial + ingresos
  manuales + cobros en EFECTIVO − egresos manuales`, y exponer/reportar por separado totales por
  método en `GET /caja/actual` y en el cierre (definir si `CashMovement` lleva `method` o si se
  agrega desde `Payment`). Si el negocio prefiere el criterio actual (todos los ingresos), dejarlo
  explícito en ADR/UI y renombrar «esperado» para no llamarlo arqueo de efectivo. Añadir pruebas.

### C-04 · Confirmación de pedidos QR sin estado, campos ni contrato
- **Fuentes:** design F-03; inventive F1; zoom-out B2; style 7; readiness M2; comprehension 7;
  codebase M-05; structural M3; comprehension 17.
- **Evidencia:** prompt `:252` exige confirmación por defecto y existe permiso
  `mesas.pedidos.confirmar` y `LocalSettings.requireOrderConfirmation=true`, pero `OrderItem` no
  tiene `confirmedBy/At` ni estado previo a `PENDIENTE`; `POST /api/pedidos/:id/confirmar` no
  existe. Fase 5 construirá `/pedidos`, Fase 6 definirá notificaciones y Fase 7 creará los pedidos.
- **Acción:** decisión de producto + migración aprobada antes de Fase 5. Opciones:
  - A (recomendada por inventive/style): el pedido QR nace `POR_CONFIRMAR` (o `confirmedAt=null`);
    no notifica ni aparece en bandeja de aceptación; `confirmar` atómico lo pasa a `PENDIENTE` y
    emite `order.item.created`; si `requireOrderConfirmation=false`, nace confirmado.
  - B (simplificar según zoom-out): eliminar confirmación separada; la aceptación es el único paso
    y se retiran permiso/ajuste.
  - C: flag/columnas `requiresConfirmation` + `confirmedById/At` sin tocar el enum.
  Documentar transición, permiso, pantalla y notificación en `docs/permisos.md` y ADR.

### C-05 · El alcance de Fase 5 choca con módulos sin backend
- **Fuentes:** zoom-out B1; readiness B2; style 22; comprehension 15; codebase M-03; structural M5.
- **Evidencia:** Fase 5 incluye «historial» (`prompt:647`, README, estado-proyecto), pero no
  existen controladores de `/api/historial`, `/api/historial/mio`, `/api/historial/exportar`,
  `/api/configuracion/local`, `/api/guias/progreso` ni `/api/dashboard/*`. `/dashboard` es la
  primera ruta de `docs/permisos.md` y la redirección post-login va a la primera ruta permitida:
  el Administrador caería en una pantalla inexistente. `/usuarios`, `/turnos` y `/configuracion`
  tampoco aparecen en el texto de Fase 5 aunque `docs/permisos.md` las planifica ahí.
- **Acción:** fijar matriz ruta → fase → endpoint → permiso → guía. Decidir si Fase 5 incluye
  backend mínimo de historial/configuración/progreso o si esas pantallas se postergan; ordenar
  `routes.config.tsx` para que el redirect post-login nunca apunte a una ruta no implementada.

### C-06 · Dependencias del panel no instaladas ni aprobadas
- **Fuentes:** readiness B1; codebase M-04.
- **Evidencia:** `apps/admin/package.json` solo tiene React, React DOM, `@vintia/shared` y
  Vite/TS; el prompt exige Router, TanStack Query, Zustand, RHF + Zod, Tailwind + shadcn/ui,
  `driver.js`, PWA/Workbox, Recharts (Fase 8), `socket.io-client`/`web-push` (Fase 6).
  `AGENTS.md` prohíbe agregar dependencias sin consultar.
- **Acción:** aprobar lista cerrada de paquetes y versiones compatibles (React 19/Vite 6);
  decidir Tailwind v3/v4, shadcn/Radix, si `zod` va directo en frontends o se reexporta desde
  `@vintia/shared`, librería de render QR y eventuales herramientas de a11y/tests.

### C-07 · No existe contrato de respuestas/DTOs para el frontend
- **Fuentes:** readiness B3; readiness N4; codebase N-05/N-06.
- **Evidencia:** `docs/permisos.md` solo enumera endpoints y permisos; las formas de respuesta
  viven en interfaces de servicio internas de `apps/api/src` (no exportadas) y tipan fechas como
  `Date` aunque por HTTP llegan como string ISO; los esquemas Zod de entrada usan `number` para
  dinero/stock mientras las respuestas son string. Paginación inconsistente: usuarios/asistencia
  devuelven `totalPages`, productos/compras/caja/ajustes/pedidos no; catálogos devuelven arrays.
- **Acción:** decidir si se publican DTOs de respuesta serializados (fechas string, dinero string)
  en `packages/shared` (requiere build de shared) o se documentan por endpoint en
  `docs/permisos.md`. Unificar `totalPages` o documentar excepciones; documentar `GET /api/roles/:id`
  y query params.

### C-08 · Guías (Módulo 12): contrato de progreso, permiso y alcance sobredimensionado
- **Fuentes:** readiness B4/M4; style 17/20; zoom-out; comprehension 20; codebase N-04.
- **Evidencia:** `GET/PUT /api/guias/progreso` no existe, sin forma de cuerpo/respuesta ni permiso
  y en conflicto con el piso `@RequirePermissions` de `CONSTRAINTS.md`; `GuideStatus` solo tiene
  `COMPLETED`/`SKIPPED` (no pausa/en curso); `User.autoGuidesEnabled` solo se edita con
  `PATCH /usuarios/:id` (`usuarios.editar`); `LocalSettings.autoGuidesEnabled` no es legible;
  `GuideDefinition` no está definida ni el permiso por paso; Fase 5 exige guías para todas las
  pantallas más asistente de primeros pasos con datos reales, Centro de ayuda y ajustes.
- **Acción:** definir contrato de progreso y permiso (o excepción documentada), si el permiso de
  guía es único o «cualquiera de», permiso por paso, representación de pausa y cómo el usuario
  cambia su flag de guías automáticas. Recortar Fase 5 a versión mínima útil (registro, botón «?»,
  recorridos críticos) y posponer asistente/Centro de ayuda si el tiempo apremia.

### C-09 · Permisos de ruta y dependencias rotas entre pantallas
- **Fuentes:** readiness B6; codebase M-08/M-14; inventive F5/F7; comprehension 14; style 15;
  structural M2.
- **Evidencia:**
  - `/caja` exige `caja.movimientos.ver`, pero un cajero con solo `caja.apertura/cierre` no ve la
    ruta con esos botones.
  - `/pedidos` y `GET /api/pedidos` exigen `mesas.pedidos.aceptar`, pero
    `notificaciones.pedidos.recibir` se documenta como bandeja `/pedidos`; un receptor con solo ese
    permiso recibe aviso y obtiene `403`.
  - Marcación manual exige `asistencia.marcar` (controller) **y** `asistencia.corregir`
    (servicio); `docs/permisos.md` solo nombra `corregir`.
  - `GET /api/asistencia/qr` exige `asistencia.ver_todos` (permiso de supervisión para el monitor
    fijo).
  - `/configuracion` usa `configuracion.local.editar` como permiso de ruta (no hay `.ver`); el
    prompt afirma que toda pantalla usa `.ver`.
  - Faltan hojas para transiciones `preparar`/`listo` (hoy cubiertas por `aceptar`), métodos de
    pago, anular cuenta/revertir cobro (no existen acciones), permiso por paso de guía y posible
    `mesas.pedidos.ver`/`asistencia.qr.pantalla`.
  - Selectores dependen de `usuarios.ver`/`roles.ver`.
- **Acción:** decidir semántica de ruta (permiso único u OR), resolver dependencias concretas
  (aceptar `corregir` en marcación manual o documentar ambos; destinatario de avisos puede abrir
  bandeja; separar permiso del monitor QR) y actualizar árbol/seed si se agregan hojas.

### C-10 · Política de sesión/refresh/idempotencia del cliente y bugs de idempotencia
- **Fuentes:** readiness B7; zoom-out «refresh token»; style 20; inventive F10; comprehension 10;
  design F-10.
- **Evidencia:**
  - El prompt dice «401 → cerrar sesión» sin refresh; con access de 15 min expulsaría al usuario.
  - No hay política de almacenamiento de tokens, single-flight de refresh (dos 401 simultáneos con
    el mismo refresh revocan la cadena), logout con refresh, `X-Branch-Id`, generación de
    `Idempotency-Key` ni reintentos de mutaciones.
  - `idempotency.service.ts:90-93` comenta que una clave en proceso no se borra, pero `:154-159`
    la borra a los 2 min (`STALE_PROCESSING_MS`): una acción confirmada cuyo `complete()` falló
    puede reejecutarse (doble compra/pedido).
  - `IdempotencyKey.userId` es obligatorio y el interceptor omite no autenticados: Fase 7
    (invitados) no tiene idempotencia; el hash/action no incluye `branchId`.
- **Acción:** fijar política del cliente en `docs/permisos.md`/ADR (refresh single-flight,
  reintento único, cierre solo si refresh falla, claves de idempotencia reutilizadas en retry,
  logout, `X-Branch-Id`). Corregir el manejo de claves stale (no borrar/reejecutar; `409` o
  reconciliación), incluir `branchId` y decidir idempotencia para invitados.

### C-11 · Inmutabilidad de `ActivityLog` y movimientos solo por convención (sin garantía en BD)
- **Fuentes:** design F-11; codebase M-01; inventive N8; comprehension 19; style 5.
- **Evidencia:** el prompt (`:408`) exige sin UPDATE/DELETE (revocar permisos o trigger); no hay
  trigger ni permisos SQL; de hecho los tests borran `activityLog`, `inventoryMovement` y
  `cashMovement`. `ADR-004` lo deja como «endurecimiento futuro» y `estado-proyecto` no lo listaba.
- **Acción:** decidir y aprobar migración con trigger `BEFORE UPDATE OR DELETE` (o rol de
  aplicación con `REVOKE UPDATE, DELETE`) para `ActivityLog`, `InventoryMovement`, `CashMovement`
  (y opcionalmente `Payment`); adaptar limpieza de fixtures/tests. Mientras tanto, registrar la
  desviación explícitamente en estado/ADR.

### C-12 · Configuración local sin endpoint/lectura y `LocalSettings.taxRate` no gobierna productos
- **Fuentes:** readiness B5; codebase M-02; design F-07; style 6; comprehension 16.
- **Evidencia:** `GET/PATCH /api/configuracion/local` no existe; `LocalSettings` tiene 15 campos y
  el prompt solo enumera 8; `activeClockMethods` y `autoGuidesEnabled` no son legibles para el
  personal sin `configuracion.local.editar`; `LocalSettings.taxRate` no se lee en ningún servicio
  (`createProductSchema` y `schema.prisma` fijan 18 por defecto).
- **Acción:** decidir si `/configuracion` entra en Fase 5 (implementar backend + schema Zod +
  permiso de lectura o extender `/me` con settings necesarios para `/asistencia/mi`), definir
  campos/rangos editables; al crear producto resolver `taxRate` por defecto desde
  `LocalSettings.taxRate` del local (o eliminar el campo local si se decide solo por producto).

### C-13 · Asistencia: PIN/geolocalización prometidos, auto-cierre sin turno y pantalla QR
- **Fuentes:** design F-04/F-08/F-16; inventive F4/F5; zoom-out; style 2; codebase M-16;
  comprehension 11/12.
- **Evidencia:**
  - `ClockMethod` solo tiene `APP/QR/MANUAL/AUTO` y no hay columnas de PIN/coordenadas;
    `geofenceRadiusMeters` queda huérfano; la guía de Fase 5 promete «QR/PIN».
  - El cierre automático filtra `shiftId: { not: null }`; una entrada sin turno programado queda
    `OPEN` para siempre (sigue «de turno», recibe notificaciones, puede abrir caja) y bloquea el
    reporte.
  - `GET /api/asistencia/qr` exige `asistencia.ver_todos` (monitor fijo requeriría cuenta de
    supervisor).
- **Acción:** cerrar alcance MVP (recomendado: APP/QR/MANUAL, PIN/geo fuera; corregir prompt,
  guía y quitar/ocultar `geofenceRadiusMeters`) o migración aprobada para PIN+lat/lng+radio;
  añadir cierre de respaldo para asistencias sin turno (`PENDING_REVIEW`) o impedir marcación sin
  turno; separar permiso del monitor QR o documentar la limitación.

### C-14 · El prompt sigue siendo un brief inicial y diverge de las fuentes de verdad del repo
- **Fuentes:** structural B1/B2/M1/M4/M7/M8/M9; style 14/16/18/19/23/25; comprehension 18/19/22/23;
  readiness M9/M10; codebase N-09.
- **Evidencia:** `docs/prompt-vintia.md` aún dice «Actúa como…» y «Procede directamente con la
  Fase 1» pese a Fases 1–4 completas; su árbol de permisos omite `inventario.marcas.*`, su lista
  de entidades omite `Branch`/`UserBranch`/`StockLevel`/`Brand`/`RefreshToken`/
  `ProductPriceHistory`/`Customer`/tablas de facturación; eventos incompletos; snippets Prisma sin
  `branchId` e inválidos; descripciones de `ActivityLog` con listener, `TableStatus.CERRADA/
  INACTIVA`, métodos PIN/geo, cierre automático de mesa, `.ver` en todas las pantallas, listas de
  ajustes incompletas; `422` sin caso de uso; ejemplos con `@RequirePermissions('literal')`;
  README/estado/permisos se cruzan sin declarar dueño por tema.
- **Acción:** sin reescribir 670 líneas: añadir cabecera de vigencia/relación documental al prompt
  (comportamiento de producto → prompt; estado y siguiente tarea → `docs/estado-proyecto.md`;
  claves/contrato de endpoints → `docs/permisos.md`/`permissions.ts`; esquema ejecutable →
  `schema.prisma`; decisiones → ADRs) y un bloque de erratas conocidas; actualizar `README.md`
  (árbol documental ya actualizado en esta revisión), `docs/permisos.md` y textos
  desactualizados (`apps/admin/App.tsx`, acciones de auditoría faltantes, `POST /api/ajustes-stock`
  en la lista de 201). Las decisiones de C-04/C-13 deben quedar reflejadas en la spec.

---

## 🟡 Major

### C-15 · Stock pendiente sin reserva ni caducidad
- **Fuentes:** inventive F2; comprehension 6; design F-06 (contexto).
- **Evidencia:** la creación de pedido valida `StockLevel.quantity` disponible pero no reserva; el
  stock se descuenta al aceptar. N pedidos `PENDIENTE` sobre la última unidad pasan la creación;
  los segundos `aceptar` responden `409` y el ítem queda `PENDIENTE` bloqueando el cobro de su
  cuenta hasta anularlo.
- **Recomendación:** reserva blanda derivada sin `InventoryMovement`
  (`disponible = quantity − SUM(PENDIENTE)` por producto/local bajo lock) y/o caducidad de
  pendientes que anule con motivo; definir si el pedido que falla stock al aceptar se anula
  automáticamente. Probar concurrencia real de última unidad.

### C-16 · Cuentas con pago parcial: se pueden agregar pedidos, pero no anular ni mover ítems
- **Fuentes:** design F-06; comprehension 4.
- **Evidencia:** el pago parcial deja la cuenta `ABIERTA`; `create` permite nuevos ítems; anular y
  mover ítems fallan con `409` si hay pagos registrados. Fricción operativa real en barra.
- **Recomendación:** decidir política: bloquear nuevos pedidos en cuentas con pagos, o permitir
  anular/mover mientras el nuevo total siga cubriendo lo pagado. Añadir prueba y documentar en
  `docs/permisos.md`.

### C-17 · Notificaciones: destinatarios, escalamiento, multi-instancia y dispositivos compartidos
- **Fuentes:** design F-05/F-14; inventive F6/F8; zoom-out; style 11; codebase M-06;
  comprehension 13.
- **Evidencia:** reglas de notificación usan roles fijos («ese rol», «supervisor») en un producto
  con roles personalizados; dos fuentes de área sin precedencia (`WorkShift.area` vs
  `User.preparationArea`); «zonas asignadas» sin modelo; bloqueo QR obligatorio vs configurable;
  eventos en memoria sin outbox ni persistencia de escalamiento (`pendingEscalationMinutes`);
  caché/throttler/`@Cron`/socket.io por proceso (una instancia); `PushSubscription.endpoint`
  global y sin `branchId`; monitor fijo/dispositivos compartidos sin política de operador; falta
  `web-push`.
- **Recomendación:** ADR antes de Fase 6: destinatarios por permiso + asistencia + área efectiva
  (`shift.area ?? user.preparationArea`), sin nombres de rol; separar bandeja en vivo (por
  conexión) de push (por asistencia); aclarar bloqueo QR y fallback a supervisor/administrador;
  política de una cuenta por dispositivo y monitor como canal de sala; decidir single-instance
  documentada o Redis/locks; definir persistencia de escalamiento/outbox y `branchId` en
  `PushSubscription`.

### C-18 · QR de mesa estático vs PIN de sesión; unicidad de PIN bajo concurrencia
- **Fuentes:** design F-09; inventive F3; style 13; codebase M-13; comprehension 8.
- **Evidencia:** `Table.qrToken` es estable hasta regenerar; cerrar sesión invalida JWT de
  invitados y PIN, pero no el `qrToken`: una foto del QR puede unir a sesiones futuras si el
  ingreso no exige PIN. `openSession` solo lockea la fila de la mesa, no el local: dos aperturas
  simultáneas de mesas distintas pueden generar el mismo PIN de 4 dígitos (sin índice único
  parcial `(branchId, pin) WHERE closedAt IS NULL`). «Ingresar código/PIN» no define credencial.
- **Recomendación:** decidir flujo de ingreso de Fase 7 (recomendado: QR identifica la mesa, PIN de
  sesión es la credencial con rate limiting; o rotar token de unión por sesión), y lock por local
  al asignar PIN / índice único parcial.

### C-19 · Semántica de cuentas, modos, estados de mesa y edad por comensal
- **Fuentes:** design F-17/N2; inventive N1; style 4/8/9/10/12/27; structural M4;
  comprehension 3/5/9; codebase M-15.
- **Evidencia:** «modo mixto» no es valor de enum; `split`/`moveItems` funcionan en cualquier modo;
  no está definido cuándo se crea la cuenta de cada comensal en `SPLIT`; `POR_COBRAR` se asigna
  cuando ya está todo pagado (nombre confuso); `TableStatus.INACTIVA` duplica `isActive`; prompt
  habla de `CERRADA/INACTIVA`; `ageConfirmedAt` en `TableSession` y `Guest` sin fuente de verdad;
  «pedido»/«ítem» se usan como sinónimos de `OrderItem` sin declararlo; «rechazar» no tiene
  permiso/endpoint propios (es anular); transiciones `preparar`/`listo`/`revertir` no están
  descritas con precisión.
- **Recomendación:** documentar semántica operativa y glosario en `docs/permisos.md`/prompt: modo
  mixto como operación de `SPLIT`, `SHARED`/`SPLIT` vs dividir/mover, estados y transiciones de
  mesa/cuenta, `Guest.ageConfirmedAt` como fuente por comensal, «pedido = OrderItem», «Rechazar =
  anular con motivo».

### C-20 · Bases de facturación incompletas para SUNAT y `check.paid` sin garantía de entrega
- **Fuentes:** design F-12; style 6; comprehension 17.
- **Evidencia:** `BillingDocumentItem`/`Product` sin tipo de afectación IGV (gravado/exonerado/
  inafecto); `BillingDocument.customerDocumentType/Number` obligatorios (boleta sin DNI suele usar
  documento genérico); `DocumentSeries.nextNumber` sin lock/transacción documentado; `check.paid`
  emitido en memoria post-commit sin outbox/cola.
- **Recomendación:** documentar que en MVP todo es gravado al 18 %/`exemptAmount=0` o añadir
  `taxAffectation` en próxima migración planificada; hacer opcionales documentos del cliente para
  boleta; antes de billing, lock de correlativo y outbox/consumo fiable de `check.paid`.

### C-21 · Escalabilidad de consultas para dashboard/historial y aproximaciones del reporte
- **Fuentes:** design F-13; codebase N-02; style 21; comprehension 15.
- **Evidencia:** `OrderItem`/`Check` sin `branchId`, índices sin `createdAt`/local ni
  `(productId, createdAt)`; `getReport` cruza asistencias/turnos en memoria y usa ventana de 12 h
  frente a `EARLY_CLOCK_IN_MINUTES=120`; `CashService.computeTotals` carga todos los movimientos;
  `ActivityLog` sin plan de partición/retención; métricas de dashboard sin definición operativa
  («venta», «ticket promedio», «tiempo de atención»).
- **Recomendación:** antes de Fase 8, definir base de cálculo de métricas y plan de índices/
  agregaciones SQL; reutilizar `EARLY_CLOCK_IN_MINUTES` o justificar ventana; plan de
  partición/retención de `ActivityLog` y limpieza de claves de idempotencia vencidas.

### C-22 · Fase 5: onboarding, PWA/WS por fase, QR de mesa, a11y/perf y alcance de pantallas
- **Fuentes:** readiness B8/M3/M5/M6/M7; zoom-out; style 17/21/25/26; codebase N-09;
  comprehension 21.
- **Evidencia:** no hay fuente de datos para el asistente de primeros pasos (`GET` de settings,
  historial de cajas cerradas, criterio de «pedido de prueba»); el prompt exige refrescar permisos
  por WebSocket `permissions.updated` en Fase 5 pero el gateway autenticado es Fase 6 (hoy emite a
  todos sin auth y `socket.io-client` no está); PWA/Web Push/manifest y guías de notificaciones se
  reparten entre Fases 5/6; `GET /api/mesas/:id/qr` solo da token/URL sin imagen/impresión;
  `CONSTRAINTS.md` exige presupuestos de a11y/rendimiento en Fase 5 sin herramientas definidas;
  `offline básico` sin alcance; `422` sin caso de uso; el prompt incluye guías de Dashboard/
  exportar que no tienen backend/permiso.
- **Recomendación:** fijar alcance Fase 5 (manifest/shell PWA sin push, guías mínimas, refetch al
  enfocar y WS en Fase 6 o gateway mínimo si se decide), fuente de onboarding (endpoint dedicado o
  criterios explícitos), librería/estrategia QR, definición de offline (shell + lectura
  cacheada, sin encolar escrituras) y presupuestos medibles (p. ej. axe serious/critical = 0,
  LCP ≤ 2.5 s, CLS ≤ 0.1) con la herramienta que se apruebe.

### C-23 · Pruebas, afirmaciones y deuda técnica detectada en el código
- **Fuentes:** codebase M-09/M-10/M-11/N-03/N-04/N-05/N-07/N-08; design F-13.
- **Evidencia:**
  - `ADR-007` afirmaba prueba concurrente de última unidad; `business.test.ts` la hace secuencial
    (corregido en el ADR durante esta revisión; falta la prueba real).
  - `ADR-009` afirmaba centralización de todos los locks y mapeo universal de P2002; el lock de
    asistencia (`4101`) sigue en `attendance.service.ts` y catálogo/mesas no capturan `P2002`
    (corregidos los textos del ADR; queda la deuda de código).
  - `CONSTRAINTS`/script eximían todo `AuthController` de idempotencia en vez de solo
    `login`/`refresh`/`logout` (corregido en esta revisión).
  - `OrdersService.reassign` emite evento aunque no cambie el responsable.
  - `buildActivity` duplicado en ~8 servicios; CSV/BOM/truncado encerrado en asistencia; helpers
    reutilizables existentes documentados.
  - El script de constraints tenía patrones limitados (`Record<string, any>`, `type X = any`,
    `NotImplementedException`); endurecido en esta revisión.
- **Recomendación:** añadir prueba concurrente real de última unidad; centralizar
  `lockAttendanceUser`; mapear P2002 en catálogo/mesas; extraer builder de actividad y util CSV;
  no emitir evento spurious en reassign; mantener tests del verificador de constraints.

### C-24 · Multi-local en usuarios/transversales y detalles del modelo
- **Fuentes:** design F-15/F-18/F-19; inventive N5/N6; style 25.
- **Evidencia:** `users/roles` listan usuarios de todos los locales y `resolveBranchIds` acepta
  cualquier local activo sin verificar pertenencia del actor (con un local no se nota);
  `OrderItem.cancelledById` solo referencia `User` (falta cancelación de invitado);
  `OrderItem.quantity Int` vs stock `Decimal(14,3)` (no soporta granel sin migración);
  `LocalSettings` sin ajuste de visibilidad de pedidos ajenos en cuenta compartida;
  `PushSubscription`/`IdempotencyKey` sin `branchId` (multi-local); `GET /mesas` expone PIN de
  sesión a todo `mesas.ver` (confirmar con negocio); `deviceId` del cliente no es confiable para
  rate limiting.
- **Recomendación:** decidir si usuarios son globales o por local y filtrar; documentar/ajustar en
  Fase 6/7 según corresponda.

---

## 🟢 Nits (lista corta)

- `ActivityLog` del seed: la nota «25 registros del seed» era inexacta (el seed no inserta
  `ActivityLog`); corregida en `docs/estado-proyecto.md`.
- `apps/admin/src/App.tsx` sigue diciendo «Fase 1 completada»; actualizar en Fase 5.
- `docs/permisos.md`: unificar endpoints de dashboard con prefijo completo; agregar
  `GET /api/roles/:id`, `POST /api/ajustes-stock` en la lista de 201 y acciones de auditoría
  `*.reactivated`/`attendance.manual_clock_in/out`; documentar que `GET /caja/actual` devuelve
  todos los movimientos sin paginar (preferir `/caja/movimientos`).
- `docs/permisos.md` L3–6 sigue presentándose como contrato de Fase 3 aunque describe Fase 4.
- Prompt: corregir referencia L164 «Módulo 6» → «Módulo 5»; quitar «imprimir QR», «exportar» en
  guía Dashboard y «egresos pendientes» si no se definen; `422` sin caso de uso; ejemplos con
  literales `@RequirePermissions('...')` → `PERMISSIONS.*`; «no se usan roles fijos» → salvo rol de
  sistema Administrador; textos promocionales/subjetivos («limpia y rápida», «es ligera», «sin
  capacitación») sin criterio verificable; «lo bastante confiable», «cuando convenga», «si crece
  mucho» sin umbral; mencionar CASL fuera de alcance sin dependencia.
- `docs/estado-proyecto.md` y `README.md` ya actualizados con el árbol documental y el enlace a
  esta revisión; mantener en próximas iteraciones.
- `TableStatus`/`POR_COBRAR`/`INACTIVA`: documentar etiquetas de UI en Fase 5.

---

## Decisiones que se necesitan antes de continuar (resumen)

1. **Correcciones obvias:** ¿aplico ya C-01 (usar `request.ip` en auditoría), C-02 (exigir caja
   abierta en `accept` y prueba), y la prueba concurrente real de última unidad? No cambian el
   modelo; recomendado hacerlas antes de Fase 5.
2. **Caja (C-03):** ¿el efectivo esperado del cierre incluye solo `EFECTIVO` (recomendado) o todos
   los medios? ¿Se agrega `method` a `CashMovement` o se agrega desde `Payment`?
3. **Confirmación QR (C-04):** ¿estado `POR_CONFIRMAR`/campos `confirmedBy/At` con migración
   aprobada (recomendado), o eliminar la confirmación separada y dejar un solo paso de aceptación?
4. **Alcance Fase 5 (C-05):** ¿construimos solo pantallas con backend real y posponemos
   historial/configuración/dashboard/progreso de guías, o adelantamos primero esos endpoints
   mínimos? ¿Incluimos `/usuarios`, `/turnos`, `/configuracion` en Fase 5?
5. **Dependencias (C-06):** aprobar la lista y versiones del panel (Router, TanStack Query,
   Zustand, RHF+Zod, Tailwind+shadcn/Radix, driver.js, PWA/Workbox, Recharts, socket.io-client,
   QR, herramientas de test/a11y) y Tailwind v3 vs v4.
6. **Contrato de datos (C-07):** ¿DTOs de respuesta serializados en `packages/shared` o tabla
   documentada por endpoint en `docs/permisos.md`?
7. **Guías (C-08):** ¿contrato de `GET/PUT /api/guias/progreso`, permiso o excepción, pausa/en
   curso, permiso por paso, y alcance mínimo de Fase 5?
8. **Permisos (C-09/C-13):** ¿una ruta admite OR de permisos? ¿La marcación manual basta con
   `asistencia.corregir`? ¿Se agregan `mesas.pedidos.ver` y `asistencia.qr.pantalla`? ¿PIN/geo
   quedan fuera del MVP?
9. **Sesión/cliente e idempotencia (C-10):** política de tokens/refresh single-flight/`X-Branch-Id`
   y manejo de claves stale e invitados.
10. **Auditoría y facturación (C-11/C-20):** ¿aprobamos migración de trigger/permisos de
    inmutabilidad y campos fiscales pendientes? ¿El IGV del local gobierna productos nuevos?

---

## Acciones de mayor retorno (ordenadas)

1. Corregir C-01 y C-02 con pruebas de integración (impacto inmediato en seguridad y regla de caja;
   bajo riesgo, sin migración).
2. Decidir C-03 (efectivo esperado) y C-04 (confirmación QR, una sola migración planificada con
   el usuario); documentar en `docs/permisos.md` y ADR.
3. Cerrar alcance Fase 5 + dependencias + DTOs + permisos de ruta (C-05 a C-09): es el bloqueo
   real de arranque del frontend.
4. Definir política de cliente (C-10) y guías mínimas (C-08/C-22); actualizar prompt con cabecera
   de vigencia/erratas (C-14).
5. Planificar migración de inmutabilidad BD (C-11), reserva de stock/pagos parciales (C-15/C-16)
   y ADR de notificaciones (C-17) antes de las fases 6–8.

## Estado de cambios aplicados durante esta revisión (solo documentación/contexto y verificador)

- `docs/prompt-vintia.md` (movido desde la raíz; contenido idéntico al adjunto), `AGENTS.md`,
  `docs/estado-proyecto.md`, `CONSTRAINTS.md`, `scripts/check-constraints.mjs` y `package.json`
  (`check:constraints`, `check:fast`), ADRs 001–009 en `docs/decisions/` y este informe más los 8
  reportes de revisores.
- Correcciones documentales menores derivadas de la revisión: excepción de `logout` en
  `AGENTS.md`/`CONSTRAINTS.md`/script; afirmaciones de ADR-007 (prueba de última unidad
  secuencial) y ADR-009 (lock 4101 y mapeo P2002); nota de `ActivityLog` en estado-proyecto;
  árbol documental en README; endurecimiento de patrones del verificador.
- **No se modificó código de producción ni `schema.prisma` en esta revisión.** Los hallazgos de
  código quedan pendientes de decisión del usuario.

## Correcciones aplicadas después de la revisión (2026-12-20)

Tras la aprobación del usuario para arreglar primero lo crítico:

- **C-01 resuelto:** `extractRequestMeta` usa `request.ip` (Express aplica `TRUST_PROXY`) y ya no
  lee `X-Forwarded-For` en crudo; comentario de `RequestMeta` corregido. Pruebas unitarias nuevas
  en `apps/api/test/request-meta.test.ts` (3 pruebas de `extractRequestMeta` + 2 de
  `parseTrustProxy` añadidas tras la revisión adversaria).
- **C-02 resuelto:** `OrdersService.create` y `OrdersService.accept` exigen caja abierta y toman
  `lockOpenCashRegister` (`FOR UPDATE`) después de la cuenta (orden cuenta → caja → stock, igual
  que el cobro) para serializarse con el cierre; aceptar con caja cerrada responde `409` sin
  descontar stock ni crear `VENTA`. Cubierto en `business.test.ts`.
- **C-03 resuelto:** el cierre de caja calcula el efectivo esperado como
  `inicial + ingresos manuales + cobros EFECTIVO − egresos`; los cobros con tarjeta/Yape/Plin/otro
  se reportan por separado en `totals.byPaymentMethod` (clasificados por
  `CashMovement.payment.method`). `GET /caja/actual` y `POST /caja/cierre` exponen `manualIncome`,
  `cashIncome` y `byPaymentMethod`; la auditoría de cierre los incluye. Cubierto en
  `business.test.ts` (cobro mixto efectivo + tarjeta).
- **Documentación actualizada:** `docs/permisos.md`, `README.md`, `ADR-007`, `ADR-008`,
  `CONSTRAINTS.md` y `docs/estado-proyecto.md`. Suite total: 24 pruebas en verde.
- **Revisión adversaria (`doubt-driven-development`) y ajustes adicionales:**
  - Carrera `moveItems` vs transiciones de pedidos: `lockContextAndReload` verifica que el
    `checkId` recargado coincide con la cuenta bloqueada; si el ítem cambió de cuenta responde
    `409` ("El pedido cambió de cuenta mientras se procesaba. Intenta nuevamente.") sin operar
    con un lock ajeno ni intentar bloquear dos cuentas fuera de orden.
  - `GET /api/caja/actual` lee caja, totales y movimientos en una transacción `RepeatableRead`,
    garantizando una foto consistente ante cobros/cierres concurrentes.
  - `TRUST_PROXY=true` y valores arbitrarios se rechazan al arrancar (`common/trust-proxy.ts`);
    solo se acepta vacío/`false`/`0` o un entero positivo de saltos (p. ej. `1`). Pruebas nuevas
    en `request-meta.test.ts` (2 pruebas de `parseTrustProxy`).
  - `ChecksService.split` bloquea primero la sesión y luego la cuenta (mismo orden que crear
    pedido: sesión → cuenta), cerrando la carrera `split` vs creación sin `checkId`.
  - Limpieza de `business.test.ts` acotada al local/usuarios de prueba (ya no borra `ActivityLog`
    de otros locales dentro de la ventana de ejecución).
  - Prueba concurrente real de aceptación vs cierre de caja en el test final, con invariante:
    o la aceptación entra antes del cierre (VENTA + stock) o el cierre gana y responde `409` sin
    tocar stock; se comprueban auditoría y total de cuenta.
  - Fix de la verificación de `deviceInfo` en base a `request.ip`/User-Agent y documentación de
    `TRUST_PROXY` en `.env.example`, `README.md`, `docs/permisos.md` y `ADR-006`.
- **Pendiente de decisión:** C-04 (confirmación QR y migración), C-05 a C-13 restantes, C-06
  (dependencias), etc. Ver «Camino a un MVP utilizable» en `docs/estado-proyecto.md`.
