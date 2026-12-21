# Stage 9 — Implementation Readiness (egm-implementation-readiness)

Revisor Goldfish: `egm-implementation-readiness` (contexto fresco).
Revisión de `docs/prompt-vintia.md` (670 líneas) contra `AGENTS.md`, `CONSTRAINTS.md`,
`docs/estado-proyecto.md`, `docs/permisos.md`, ADRs, `README.md`, `schema.prisma`,
`packages/shared`, `apps/admin`, `apps/api/src`. Foco en Fase 5 y fases siguientes.

## Veredicto

**No listo para iniciar Fase 5.** El backend de Fase 3–4 tiene contrato sólido a nivel de
endpoints y reglas de negocio, pero el documento que consume el implementador del panel
(`docs/permisos.md` + prompt) no define forma de respuestas, semántica de permisos de ruta, ni
qué hacer con las pantallas cuyos endpoints aún no existen. Un implementador tendría que inventar
decisiones de producto, seguridad y contrato antes de escribir la primera pantalla.

## 🔴 Blocker

### B1. Dependencias del panel no instaladas ni aprobadas
- Evidencia: `apps/admin/package.json:13-24` solo tiene `react`, `react-dom`, `@vintia/shared` y
  Vite/TS. El prompt exige React Router, TanStack Query, Zustand, React Hook Form + Zod, Tailwind
  + shadcn/ui y `driver.js` (`prompt-vintia.md:45-52`); Fase 6 requiere PWA/Workbox y
  socket.io-client; Fase 8 Recharts. `AGENTS.md` prohíbe agregar dependencias sin consultar.
- Qué falta decidir: lista exacta de paquetes y versiones aprobadas; Tailwind v3 o v4; shadcn/ui
  por CLI o copia manual y si se usan componentes Radix (implica decenas de paquetes); alias `@/`;
  `@hookform/resolvers` y `zod` directo en admin; librería de QR y de escaneo; si el entorno tiene
  acceso al registry.
- Impacto: bloquea todo el andamiaje de Fase 5.
- Acción: aprobar un `pnpm` lockfile objetivo y actualizar `apps/admin/package.json` antes de
  empezar.

### B2. El alcance de Fase 5 choca con módulos sin backend
- Evidencia: Fase 5 incluye “historial” (`prompt-vintia.md:647`, `README.md`, `docs/estado-proyecto.md`).
  Pero `docs/permisos.md` reconoce que dashboard, historial, configuración local y notificaciones
  son “contrato previsto para fases posteriores”; no existen controladores de `/api/historial`,
  `/api/historial/mio`, `/api/historial/exportar`, `/api/configuracion/local` ni
  `/api/dashboard/*`. Además `/dashboard` es la primera ruta de la tabla (`docs/permisos.md:26`) y
  la redirección post-login debe ir a “la primera ruta que el usuario sí pueda ver”
  (`prompt-vintia.md:140`): con el Administrador (todos los permisos) caería en una pantalla
  inexistente.
- Qué falta decidir: conjunto exacto de rutas de Fase 5; si `/dashboard`, `/historial`,
  `/historial/mio`, `/configuracion` se omiten del router/menú (y en qué fase entran) o si Fase 5
  incluye implementar su backend; orden de `routes.config.tsx` para que el redirect post-login
  nunca apunte a una ruta no implementada.
- Impacto: sin esto no se puede escribir `routes.config.tsx` ni el menú.
- Acción: fijar una matriz ruta → fase → endpoint existente y actualizar `docs/permisos.md`.

### B3. No existe contrato de respuestas de la API para el frontend
- Evidencia: `docs/permisos.md:51-150` solo enumera endpoints y permisos. Las formas de respuesta
  viven en interfaces de servicio no exportadas fuera de `apps/api` (`auth.service.ts:26-46`,
  `roles.service.ts:28-47`, `users.service.ts:29-50`, `products.service.ts:40-74`,
  `tables/table.types.ts:43-59,128-164`, `orders/order.types.ts:38-81`, `cash.service.ts:45-97`,
  `attendance.service.ts:58-147`, `tables.service.ts:83-106`). Además tipan fechas como `Date`,
  aunque por HTTP llegan como string ISO; y los esquemas Zod de entrada usan `number` para
  dinero/stock (`schemas.ts:339-362`) mientras las salidas son string (`"118.00"`, `"10.000"`).
- Qué falta decidir: publicar DTOs de respuesta (ya serializados: fechas string, dinero string) en
  `packages/shared` o documentar cada forma en `docs/permisos.md`. Si se usa `shared`, confirmar
  que se permite modificarlo en Fase 5 (requiere `pnpm --filter @vintia/shared build`).
- Impacto: el frontend tendría que copiar tipos a mano desde el código Nest; cualquier cambio de
  backend rompe el panel en silencio.
- Acción: exportar tipos de respuesta desde `@vintia/shared` o tabla de contratos por endpoint
  antes de codificar pantallas.

### B4. Guías (Módulo 12): endpoint de progreso sin contrato y en conflicto con el piso de permisos
- Evidencia: `docs/permisos.md:158` lista `GET/PUT /api/guias/progreso` como “autenticados”
  “fases posteriores”, sin forma de cuerpo/respuesta ni permiso. `CONSTRAINTS.md` y
  `scripts/check-constraints.mjs` exigen `@RequirePermissions` en toda ruta del personal salvo
  `health`, `login`, `refresh`, `logout`, `me` (solo en `auth.controller.ts`). El prompt exige que
  el usuario pueda “omitir, pausar o repetir” (`prompt-vintia.md:453`) pero `GuideStatus` solo
  tiene `COMPLETED` y `SKIPPED` (`schema.prisma:53-56`). Además el flag global
  `LocalSettings.autoGuidesEnabled` no es legible (no hay endpoint de settings) y el flag por
  usuario `User.autoGuidesEnabled` solo se puede editar con `PATCH /api/usuarios/:id` → requiere
  `usuarios.editar`, así que un mesero no puede cumplir “No mostrar guías automáticas”
  (`prompt-vintia.md:492`).
- Qué falta decidir: contrato de progreso (¿GET devuelve lista? ¿PUT guía individual? ¿upsert?),
  permiso o excepción documentada en `CONSTRAINTS.md` (agregar permiso cambia árbol/seed/docs),
  cómo se representa “pausada/en curso”, si “omitida” se re-ofrece o no, y cómo actualiza el
  usuario su flag de guías automáticas sin permiso de usuarios.
- Impacto: bloquea la infraestructura de guías, que Fase 5 exige completa.
- Acción: definir endpoint y permiso/excepción, y agregar schema compartido.

### B5. Configuración del local: sin endpoint, sin formulario definido y sin lectura para el resto del personal
- Evidencia: `docs/permisos.md:150` lista `GET/PATCH /api/configuracion/local` pero no existe
  controlador. `LocalSettings` (`schema.prisma:301-327`) tiene 15 campos; el prompt solo enumera 8
  (`prompt-vintia.md:582`). No hay esquema Zod de actualización en `shared`. `AttendanceService.resolveClockAction`
  lee `activeClockMethods` de la BD (`attendance.service.ts:1208-1212`), pero un empleado sin
  `configuracion.local.editar` no tiene ningún endpoint para saber si APP/QR están habilitados;
  `/me` no lo expone (`auth.service.ts:34-46`). El mismo problema aplica a `autoGuidesEnabled` del
  local.
- Qué falta decidir: si `/configuracion` entra en Fase 5 (entonces hay que implementar backend +
  schema + permiso de lectura), o se difiere; qué campos se editan en el MVP y cuáles se ocultan
  (fiscales, `geofenceRadiusMeters`, `currency`); rangos de validación; cómo obtiene `/asistencia/mi`
  los métodos activos.
- Impacto: sin esto `/asistencia/mi` no puede mostrar los métodos correctos y `/configuracion` no
  se puede construir.
- Acción: implementar/contratar `GET/PATCH /api/configuracion/local` y exponer
  `activeClockMethods` + `autoGuidesEnabled` al personal autenticado (en `/me` o endpoint de solo
  lectura).

### B6. Semántica de permisos de ruta y dependencias rotas entre pantallas
- Evidencia:
  - `/caja` exige `caja.movimientos.ver` (`docs/permisos.md:34`), pero un cajero con solo
    `caja.apertura.ejecutar` / `caja.cierre.ejecutar` no verá la ruta donde están los botones que
    esos permisos habilitan (`docs/permisos.md:84-85`).
  - `/pedidos` exige `mesas.pedidos.aceptar` (`docs/permisos.md:37`), y `GET /api/pedidos` también
    (`orders.controller.ts:39-46`), pero `docs/permisos.md:117` dice que
    `notificaciones.pedidos.recibir` se usa en “bandeja `/pedidos`, sonido y contador”. Un receptor
    con solo ese permiso recibe el aviso y, al abrir la bandeja, obtiene `403`.
  - Marcación manual: el controller exige `asistencia.marcar` (`attendance.controller.ts:53-55`) y
    el servicio además exige `asistencia.corregir` (`attendance.service.ts:1175-1180`). Un
    supervisor con solo `asistencia.corregir` (como sugiere `docs/permisos.md:126`) recibe `403`
    antes de llegar al servicio.
  - Selectores que dependen de otros permisos no documentados: asignar mesero
    (`createTableSchema.assignedWaiterId`) y marcación manual (`userId`) y turnos (`userId`)
    requieren listar usuarios → `GET /api/usuarios` exige `usuarios.ver`; crear usuario (`roleId`)
    requiere listar roles → `GET /api/roles` exige `roles.ver`.
- Qué falta decidir: si una ruta puede declarar “cualquiera de” varios permisos (p. ej. `/caja`:
  movimientos.ver | apertura | cierre; `/pedidos`: aceptar | notificaciones.recibir), y una
  matriz oficial de permisos dependientes que la UI de roles explique (o cambiar el backend:
  aceptar `corregir` en marcación manual, permitir destinatarios de notificación abrir la
  bandeja).
- Impacto: `routes.config.tsx`, `<ProtectedRoute>`, menú y árbol de roles quedan ambiguos; roles
  reales (barman, cajero) se rompen.
- Acción: documentar semántica (único vs cualquiera-de) y resolver las tres dependencias concretas
  antes de Fase 5.

### B7. Política de sesión, refresh e idempotencia en el cliente sin definir
- Evidencia: `POST /api/auth/login` devuelve `{ accessToken, refreshToken, tokenType, expiresIn }`
  sin usuario (`auth.service.ts:26-32`); `/auth/me` trae el perfil (`auth.service.ts:34-46`). El
  refresh rota en cada uso y detectar reuso revoca la cadena (`docs/permisos.md:205-208`,
  ADR-006). No se define dónde guarda el frontend el refresh token (localStorage vs memoria), ni
  single-flight de refresh concurrente (varias peticiones con 401 dispararían dos `/refresh` con
  el mismo token → revocación), ni cómo se llama `/logout` con el refresh, ni si se envía
  `X-Branch-Id` (`docs/permisos.md:167-168`). La idempotencia depende de que el cliente genere una
  clave por acción intencional y la reutilice en reintentos (ADR-005), pero no hay convención de
  generación ni interacción con reintentos de TanStack Query.
- Qué falta decidir: almacenamiento de tokens, cola/single-flight de refresh, reintento único tras
  refresh, limpieza en 401/403, generación de `Idempotency-Key` (UUID, nueva por envío, misma en
  retry) y política de reintentos de mutaciones.
- Impacto: toda la capa HTTP del panel depende de esto; equivocarse revoca sesiones o duplica
  acciones.
- Acción: fijar la política en `docs/permisos.md` o ADR corto antes de Fase 5.

### B8. Contradicción de fase en tiempo real (`permissions.updated`)
- Evidencia: Módulo 2 exige refrescar permisos al recibir `permissions.updated` por WebSocket
  (`prompt-vintia.md:142`), pero Fase 5 lo incluye solo como “frontend del panel” y Fase 6 define
  “Gateway WebSocket autenticado con salas” (`estado-proyecto.md`, ADR-003). Hoy el gateway no
  tiene autenticación, emite a todos los sockets (`permissions.gateway.ts:27-34`), no hay contrato
  de URL/namespace/auth y `socket.io-client` no está instalado.
- Qué falta decidir: si Fase 5 conecta un socket.io-client anónimo solo para
  `permissions.updated` (y qué hace con `roleId`/`userId`: refrescar siempre vs filtrar contra
  `/me`), o si Fase 5 usa solo refetch al enfocar y el WS queda en Fase 6.
- Impacto: requisito de Módulo 2 sin implementación posible dentro del alcance acordado.
- Acción: decidir explícitamente el alcance WS de Fase 5.

## 🟡 Major

### M1. Contrato de listados y paginación inconsistente y no documentado
- Evidencia: `UserListResponse` y `AttendanceListResponse` devuelven `totalPages`
  (`users.service.ts`, `attendance.service.ts`); `ProductListResponse`, `PurchaseListResponse`,
  `CashMovementListResponse`, `AdjustmentListResponse` y `OrderListResponse` no
  (`products.service.ts`, `purchases.service.ts`, `cash.service.ts`, `stock.service.ts`,
  `orders.service.ts`). Categorías, marcas, proveedores, stock, alertas, mesas, roles y turnos
  devuelven arrays sin paginar. `docs/permisos.md` no menciona query params ni forma de listado.
- Acción: unificar (idealmente `totalPages` en todos) o documentar tabla de contratos por endpoint.
  También agregar `GET /api/roles/:id` a `docs/permisos.md` (existe en `roles.controller.ts:36-40`,
  no listado en la línea 146).

### M2. Confirmación de pedidos QR: permiso en el árbol, endpoint inexistente y modelo sin campo
- Evidencia: `mesas.pedidos.confirmar` existe (`permissions.ts:76`), `docs/permisos.md:99` dice
  “pendiente Fase 7”, `prompt-vintia.md:252` exige ajuste “requiere confirmación del personal” y
  `LocalSettings.requireOrderConfirmation` existe (`schema.prisma:316`), pero `OrderItem` no tiene
  campo de confirmación (`schema.prisma:698-756`) ni estado `POR_CONFIRMAR`; el estado-proyecto
  reconoce que requiere persistirla.
- Acción: decidir antes de Fase 7 el cambio de modelo (p. ej. `confirmedById/At` o estado nuevo),
  su migración y el contrato de `POST /api/pedidos/:id/confirmar`. En Fase 5 ocultar “Confirmar” y
  dejar documentado.

### M3. Asistente de primeros pasos sin fuente de datos definida
- Evidencia: el checklist debe calcularse con datos reales (`prompt-vintia.md:508-516`). No hay
  endpoint de onboarding. “Configurar el local” no se puede verificar (no hay GET de settings);
  “abrir la primera caja” no es derivable (solo existe la caja abierta actual,
  `cash.service.ts:178-198`; no hay endpoint de cajas cerradas); “hacer un pedido de prueba (abrir
  mesa → pedir → aceptar → entregar → cobrar)” requiere definir si basta un pedido o una cuenta
  pagada, y consultar pedidos exige `mesas.pedidos.aceptar` (el Administrador lo tiene, un rol
  personalizado no necesariamente).
- Acción: decidir entre endpoint dedicado `GET /api/onboarding/estado` (con permiso) o un mapeo
  explícito de criterios con endpoints existentes y aceptar las limitaciones.

### M4. Modelo de guías insuficiente para lo que pide el prompt
- Evidencia: `GuideDefinition` tiene un solo `permission` (`prompt-vintia.md:462-475`) y el ejemplo
  usa `caja.apertura.ejecutar` para la ruta `/caja`, cuya ruta exige `caja.movimientos.ver`
  (`docs/permisos.md:34`); además “los pasos de una guía también se filtran si alguno apunta a una
  acción que el usuario no puede hacer” (`prompt-vintia.md:477`) sin campo `permission` por paso;
  `GuideStatus` no modela “en curso/pausada”; se pide “textos separados del código”
  (`prompt-vintia.md:460`) pero el ejemplo los incluye en `guides.config.ts`; no hay ruta concreta
  para `guides.config.ts` ni para el registro de pasos.
- Acción: definir tipo `GuideDefinition` (permiso de guía como único/cualquiera-de, permiso
  opcional por paso, estado de progreso) y ubicación de textos.

### M5. QR de mesas: generación de imagen, impresión y escaneo sin decisión
- Evidencia: `GET /api/mesas/:id/qr` solo devuelve `qrToken` y `qrUrl` (`tables.service.ts:100-106`);
  no hay librería de QR en el stack ni endpoint de imagen. Fase 5 debe mostrar/generar/imprimir QR
  (`prompt-vintia.md:174,511,527`). La URL apunta a `PUBLIC_APP_URL + /m/{qrToken}` (app cliente
  inexistente hasta Fase 7). En asistencia, el “QR rotativo” se ingresa como código de 6 dígitos
  (`schemas.ts:200-204`); no se define si se escribe a mano o se escanea con cámara.
- Acción: decidir librería de render QR + layout de impresión y confirmar que en Fase 5 la URL
  destino puede no resolver; decidir input manual vs escáner para asistencia.

### M6. Límites de fase para PWA, Web Push y guías asociadas
- Evidencia: el panel es PWA instalable (`prompt-vintia.md:51,340`), pero Fase 5 no menciona
  manifest/Service Worker y Fase 6 sí (Web Push). La tabla de guías incluye “Instalar la app y
  activar avisos” y “Atender pedidos” con explicaciones de notificaciones
  (`prompt-vintia.md:525,528`), y el criterio de terminado dice que ninguna pantalla se termina
  sin su guía (`prompt-vintia.md:542`). `apps/admin` no tiene `vite-plugin-pwa` ni manifest.
- Acción: fijar qué se construye en Fase 5 (manifest + shell instalable sin push, guías sin la
  parte de avisos) y qué se completa en Fase 6; ajustar el criterio de terminado por fase.

### M7. Presupuestos de accesibilidad/rendimiento y criterio de pruebas de Fase 5 sin definir
- Evidencia: `CONSTRAINTS.md` exige definir budgets en Fase 5 antes de enviar UI (ej. axe
  serious/critical = 0, LCP ≤ 2.5 s, CLS ≤ 0.1) y no hay decisión registrada ni herramienta (sin
  linter, sin axe, sin Playwright). `apps/admin/package.json` no tiene script `test`;
  `CONSTRAINTS.md` mantiene la línea base de 19 pruebas de API.
- Acción: fijar budgets, herramientas permitidas y definition of done por pantalla (checklist
  manual vs tests automatizados) antes de Fase 5.

### M8. Deriva de métodos de asistencia entre prompt e implementación
- Evidencia: el prompt promete PIN personal y geolocalización opcional (`prompt-vintia.md:276-280`);
  README y `permisos.md` confirman que no se implementaron por falta de columnas; sin embargo
  `LocalSettings` conserva `geofenceRadiusMeters` (`schema.prisma:321`) y `activeClockMethods`
  admite enums sin PIN/geo. La pantalla `/configuracion` o `/asistencia/mi` podría mostrar
  opciones que no funcionan.
- Acción: confirmar que la UI solo expone APP/QR/MANUAL y oculta geolocalización; decidir si
  `geofenceRadiusMeters` se muestra o se deja fuera del formulario.

### M9. Contradicciones de documentación que confunden a un lector nuevo
- Evidencia:
  - `prompt-vintia.md:410` dice que un listener de eventos persiste `ActivityLog`; ADR-004 y el
    código lo contradicen (escritura transaccional directa).
  - `prompt-vintia.md:192` define estado de mesa `CERRADA/INACTIVA`; el schema solo tiene
    `INACTIVA` + `isActive` (`schema.prisma:58-63`).
  - `docs/permisos.md:3-4` se presenta como referencia de Fase 2 y contrato de Fase 3 aunque ya
    describe Fase 4 y contrato futuro.
  - `apps/admin/src/App.tsx:16` aún dice “Fase 1 completada”.
- Acción: errata breve en el prompt/estado del proyecto o nota de “el prompt describe diseño
  original; mandan ADRs y docs/permisos”.

### M10. Varios endpoints futuros documentados sin permiso chocan con `check:constraints`
- Evidencia: `docs/permisos.md:158-159` declara `GET/PUT /api/guias/progreso` y
  `GET /api/notificaciones/estado` “sin permiso específico”; `scripts/check-constraints.mjs` solo
  exceptúa rutas de `auth.controller.ts`. Cuando se implementen, el check fallará.
- Acción: decidir ahora si se agregan permisos (`guias.progreso`, `notificaciones.estado`) o si se
  documentan como excepciones en `CONSTRAINTS.md` (con dueño y expiración, según su propia regla).

## 🟢 Nit

- **N1** `docs/permisos.md:57` lista endpoints de dashboard mezclando prefijo completo y relativo
  (`/ventas`, `/productos-top`); unificar a rutas completas.
- **N2** `.env.example` no define variable para la URL de la API en los frontends (`VITE_API_URL`)
  y `apps/admin/vite.config.ts` no tiene proxy de desarrollo; `CORS_ORIGINS` ya incluye 5173/5174.
  Documentar convención.
- **N3** Doble fuente para el árbol de permisos: `GET /api/permisos` devuelve nodos con `id`
  numérico (`roles.service.ts:40-47`) y `shared` expone `PERMISSION_TREE` sin ids; el frontend
  debería usar `PERMISSION_TREE` (fuente declarada en `permisos.md:4-6`) y no el endpoint. Dejarlo
  escrito para que el implementador no elija al azar.
- **N4** La interfaz de respuestas tipa fechas como `Date`, pero JSON entrega string ISO; al
  exportar tipos a `shared` hay que convertirlas explícitamente.
- **N5** Los endpoints de escritura devuelven `200` o `201` según el caso (documentado en
  `permisos.md:273-275`); conviene una tabla por endpoint si TanStack Query necesita invalidaciones
  precisas.
- **N6** `GET /api/caja/actual` devuelve todos los movimientos de la caja abierta sin paginar
  (`cash.service.ts:188-197`); con jornadas largas puede crecer. No bloquea, pero el frontend
  debería preferir `/api/caja/movimientos?cashRegisterId=...` para historial.

## Preguntas de decisión necesarias (solo estas)

1. **Dependencias**: ¿apruebas la lista y versiones para `apps/admin` (router, query, zustand,
   RHF+Zod+resolvers, Tailwind+shadcn/Radix, driver.js, PWA, socket.io-client, QR; más
   Playwright/axe si aplica) y Tailwind v3 o v4?
2. **Alcance Fase 5**: ¿qué rutas se implementan en Fase 5 con backend real y cuáles se omiten
   hasta su fase (`/dashboard`, `/historial`, `/historial/mio`, `/configuracion`)? ¿Se implementa
   en Fase 5 el backend de historial o configuración, o se difieren?
3. **Guías**: ¿contrato de `GET/PUT /api/guias/progreso`, permiso o excepción, y cómo se modela
   pausa/“en curso”? ¿El permiso de una guía es único o “cualquiera de”, y los pasos llevan
   permiso propio?
4. **Tipos de respuesta**: ¿exportamos DTOs de respuesta (JSON: fechas y dinero como string) en
   `packages/shared` o documentamos cada endpoint en `docs/permisos.md`?
5. **Permisos de ruta**: ¿una ruta puede aceptar varios permisos alternativos (`/caja`,
   `/pedidos`)? ¿Se corrige la marcación manual para que `asistencia.corregir` baste, o se
   documenta que requiere ambos? ¿Se documenta la dependencia de `usuarios.ver`/`roles.ver` para
   selectores?
6. **Configuración local**: ¿entra `/configuracion` en Fase 5? ¿Qué campos y rangos? ¿Cómo lee
   `/asistencia/mi` los métodos activos (extender `/me` o endpoint de lectura)?
7. **Onboarding**: ¿endpoint `GET /api/onboarding/estado` o criterios calculados en cliente con
   endpoints existentes?
8. **Sesión e idempotencia**: ¿dónde viven access/refresh, cómo se serializa el refresh, y cuál
   es la convención de `Idempotency-Key` + reintentos?
9. **Tiempo real y PWA**: ¿Fase 5 conecta WS para `permissions.updated` o solo refetch al enfocar?
   ¿Manifest/SW en Fase 5 o Fase 6?
10. **QR**: ¿librería de render en frontend o endpoint de imagen? ¿Escaneo de código QR de
    asistencia o solo ingreso manual de 6 dígitos?

## Lista de verificación — ¿lista Fase 5?

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Dependencias del panel aprobadas e instalables | ❌ No listo | `apps/admin/package.json`; `AGENTS.md` |
| 2 | Matriz de rutas Fase 5 con endpoint real para cada una | ❌ No listo | `prompt-vintia.md:647` vs `docs/permisos.md` |
| 3 | Redirección post-login a ruta implementada | ❌ No listo | `/dashboard` primera ruta sin backend |
| 4 | Contrato de respuestas tipado o documentado por endpoint | ❌ No listo | Interfaces solo en `apps/api/src` |
| 5 | Semántica de permisos de ruta y dependencias resueltas | ❌ No listo | `docs/permisos.md`; controladores citados |
| 6 | Contrato de progreso de guías y permiso/excepción | ❌ No listo | `docs/permisos.md:158`; `CONSTRAINTS.md`; `GuideStatus` |
| 7 | Contrato de lectura/escritura de configuración local | ❌ No listo | `docs/permisos.md:150`; `schema.prisma:301-327` |
| 8 | Política de auth/refresh/idempotencia en cliente | ❌ No listo | `auth.service.ts`; ADR-005/006 |
| 9 | Alcance WS `permissions.updated` y PWA por fase | ❌ No listo | `permissions.gateway.ts`; `estado-proyecto.md` |
| 10 | Fuente de datos del asistente de primeros pasos | ❌ No listo | `prompt-vintia.md:508-516` |
| 11 | Presupuestos a11y/rendimiento y criterio de pruebas Fase 5 | ❌ No listo | `CONSTRAINTS.md` |
| 12 | Endpoints de Fase 3–4 verificados con contrato estable | ✅ Listo | Controladores y esquemas Zod citados |
| 13 | Árbol de permisos y dominio de roles en backend | ✅ Listo (salvo dependencias de B6/M2) | `permissions.ts`, `roles.controller.ts`, `permisos.md` |
| 14 | Reglas de negocio de caja/mesas/pedidos/asistencia implementadas y probadas | ✅ Listo | `estado-proyecto.md`; ADR-007/008 |
| 15 | Esqueleto de admin y shared compilable | ✅ Listo | `apps/admin`, `packages/shared` |

**Conclusión**: cerrar las decisiones 1–10, actualizar `docs/permisos.md` con contratos de
respuesta y semántica de permisos, y definir el alcance exacto de Fase 5 (con o sin backend de
historial/configuración/guías). Recién entonces Fase 5 es ejecutable sin decisiones ocultas.
