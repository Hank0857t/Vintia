# Revisión estructural — `docs/prompt-vintia.md` (egm-structural)

- Revisor: Goldfish `egm-structural` (contexto fresco). Fecha: 2026-12-20.
- Alcance: `docs/prompt-vintia.md` completo (L1–670).
- Documentos de apoyo: `AGENTS.md`, `CONSTRAINTS.md`, `docs/estado-proyecto.md`,
  `docs/permisos.md`, `docs/decisions/README.md`, `README.md`,
  `packages/shared/src/permissions.ts`, `apps/api/prisma/schema.prisma`.

## Veredicto (crítica primero)

El documento es un buen brief funcional, pero estructuralmente sigue siendo un prompt inicial, no
una especificación versionada. Tiene 22 encabezados H1 planos (módulos, árbol de permisos, modelo
de datos, reglas, seguridad, fases, estándares y «EMPIEZA» compiten al mismo nivel), no tiene
título ni índice, y su texto operativo («Actúa como…», «Procede directamente con la Fase 1»)
contradice el estado real del repo. Tras moverlo a `docs/`, convive con `docs/permisos.md`,
`schema.prisma`, `permissions.ts`, los ADRs y `CONSTRAINTS.md` como si fueran intercambiables, y ya
divergen en permisos, entidades, enums y convenciones. Un lector nuevo no puede saber qué documento
manda en cada tema.

Lo que sí está bien: no hay saltos de nivel (`#` → `##`, nunca `###`), todos los bloques de código
están cerrados, las tablas están bien formadas y los enlaces textuales internos existentes apuntan
a secciones que sí existen (salvo el error de L164).

## Resumen de hallazgos

| ID | Severidad | Tema |
|---|---|---|
| B1 | 🔴 Blocker | Encabezado/estado ausente y «EMPIEZA → Fase 1» contradicen el estado del repo |
| B2 | 🔴 Blocker | Árbol de permisos, modelo de datos y eventos divergen de `schema.prisma`/`permissions.ts`/`docs/permisos.md` |
| M1 | 🟡 Major | Jerarquía plana, sin título ni índice; secciones de referencia después de los módulos que las citan |
| M2 | 🟡 Major | Convención «cada pantalla exige `.ver`» contradicha por el propio árbol |
| M3 | 🟡 Major | Confirmación de pedidos QR: permiso y ajuste sin estado/transición en Módulo 6 |
| M4 | 🟡 Major | Contradicciones internas de modelo: `branchId`, Prisma inválido, stock, `TableStatus`, `ClockMethod` |
| M5 | 🟡 Major | Módulo 1 «Usuarios» sin contenido; pantallas y exportaciones sin fase dueña |
| M6 | 🟡 Major | Tabla «Guías incluidas» vs criterio «ninguna pantalla sin guía»; falta guía de Dashboard en Fase 8 |
| M7 | 🟡 Major | Referencias y requisitos huérfanos (Módulo 6, «módulo de ventas», zonas por mesero) |
| M8 | 🟡 Major | Reglas/estándares duplicados y en conflicto con `CONSTRAINTS.md` y ADRs |
| M9 | 🟡 Major | Relación con README, `permisos.md`, ADRs y `CONSTRAINTS.md` no declarada ni enlazada |
| N1–N4 | 🟢 Nit | Detalles de estilo y ubicación |

## 🔴 Blocker

### B1 — El documento se presenta como prompt en ejecución y contradice el estado real
- Evidencia: L1–3 «Actúa como un arquitecto de software senior…»; L668–670 «# EMPIEZA … Procede
  directamente con la **Fase 1**»; L639–651 fases redactadas como plan futuro;
  `docs/estado-proyecto.md` L12–15 dice Fases 1–4 completadas, Fase 5 pendiente; `AGENTS.md`
  declara `docs/prompt-vintia.md` como «especificación funcional completa (fuente de verdad del
  producto)».
- Por qué es Blocker: `AGENTS.md` obliga a leer este archivo antes de escribir código. Un agente o
  persona nueva puede creer que debe empezar por Fase 1 o que el modelo y los módulos aún no
  existen. El prompt no avisa que es especificación y no instrucción operativa.
- Corrección propuesta: añadir cabecera de documento (título, estado «Especificación funcional
  vigente — fuente de verdad del producto», fecha, documentos relacionados). Mover el avance por
  fases exclusivamente a `docs/estado-proyecto.md` y reemplazar L668–670 por una nota que enlace
  allí. Retirar o marcar como anexo histórico el bloque `# ROL`.

### B2 — Permisos, entidades y eventos del prompt no coinciden con la implementación documentada
- Evidencia:
  - Árbol consolidado L546–580: falta `inventario.marcas.{ver, gestionar}`. Sí existe en
    `permissions.ts` L31–34 y L181–188, `docs/permisos.md` L29 y L69–70, `README.md` L110 y
    `schema.prisma` L344 (`Brand`).
  - Lista de entidades L590–596: omite `Brand`, `Customer` (`schema.prisma` L634),
    `DocumentSeries` (L843), `BillingDocument` (L861), `BillingDocumentItem` (L927),
    `RefreshToken` (L281) y `ProductPriceHistory` (L402). `UserBranch` y `StockLevel` solo aparecen
    en prosa (L604–607). L588 afirma «Diseña el esquema Prisma completo con todas estas entidades
    desde el inicio»: la lista ya no es completa.
  - Eventos L366: faltan `order.item.reassigned`, `order.item.preparing`,
    `order.item.delivery_reverted` y `check.paid`, que sí figuran en `docs/permisos.md` L276–280 y
    `README.md` L219–222.
  - `docs/permisos.md` L3–6 declara `packages/shared/src/permissions.ts` como fuente de verdad de
    las claves; el prompt mantiene un árbol «consolidado» a mano sin decir que es derivado.
- Por qué es Blocker: tres documentos normativos dicen cosas distintas sobre permisos y modelo.
- Corrección propuesta: añadir bloque «Vigencia y relación con otros documentos» que asigne dueño
  por tema: comportamiento de producto → este archivo; claves y contrato de endpoints →
  `docs/permisos.md` (respaldado por `permissions.ts`); esquema ejecutable → `schema.prisma`;
  decisiones → ADRs. Reconciliar lista de entidades, árbol (o declararlo resumen y enlazar la
  fuente) y catálogo de eventos. No mantener dos listas a mano.

## 🟡 Major

### M1 — Jerarquía plana, sin título ni índice; referencias hacia adelante
- Evidencia: todos los bloques son H1 (L1 ROL, L7 PROYECTO, L30 STACK, L69–446 Módulos 1–12, L546
  ÁRBOL, L586 MODELO, L614 REGLAS, L629 SEGURIDAD, L639 FASES, L654 ESTÁNDARES, L668 EMPIEZA). Los
  módulos 3, 4, 7 y 11 no tienen ningún H2 mientras el resto sí. Numeración mezcla «Módulo N» con
  secciones sin número. No hay índice ni enlaces Markdown. Árbol de permisos (L546) y modelo de
  datos (L586) aparecen después de los módulos que los citan (L23 remite al modelo; L605 contradice
  el snippet de L382).
- Corrección: título `# Vintia — Especificación funcional`; agrupar en partes o convertir cada
  módulo en H2 con numeración consistente; añadir índice con anclas; colocar árbol de permisos
  junto a Módulo 1/2 y modelo antes de los módulos (o en anexos); usar H2 dentro de todos los
  módulos.

### M2 — La convención `.ver` se contradice con el árbol consolidado
- Evidencia: L136 «cada pantalla exige un permiso `.ver`». El árbol no tiene `caja.ver` (L557–560
  solo `caja.apertura.ejecutar`, `caja.cierre.ejecutar`, `caja.movimientos.{ver, crear}`) ni
  `configuracion.ver` (L578–579 solo `configuracion.local.editar`). `docs/permisos.md`: `/caja`
  exige `caja.movimientos.ver` (L34), `/pedidos` exige `mesas.pedidos.aceptar` (L37), `/turnos`
  exige `turnos.gestionar` (L40), `/configuracion` exige `configuracion.local.editar` (L45),
  `/dashboard` exige `dashboard.estadisticas.ver` (L26).
- Corrección: reescribir la convención como «cada ruta declara su permiso de entrada (normalmente
  `.ver`, con excepciones explícitas…)» y remitir a `routes.config.tsx` como fuente única.

### M3 — La confirmación de pedidos QR no tiene estado ni transición
- Evidencia: L252 (por defecto requieren confirmación), L565 (`mesas.pedidos.confirmar`),
  `docs/permisos.md` L99 (pendiente Fase 7), Módulo 6 solo define estados `PENDIENTE → ACEPTADO → …`
  (L203–207), campos clave sin marca de confirmación (L242), aceptación parte de `PENDIENTE`
  (L209–221). No se dice quién ve pedidos sin confirmar ni qué pasa si
  `requireOrderConfirmation = false`.
- Corrección: definir estado o bandera (`POR_CONFIRMAR` o `confirmedAt/confirmedById`), transición
  a `PENDIENTE`, efecto de `requireOrderConfirmation=false`, pantalla/bandeja y permiso; actualizar
  `docs/permisos.md` al implementar Fase 7.

### M4 — Contradicciones internas entre prosa y modelos Prisma
- Evidencia:
  - `ActivityLog` (L382–404) no tiene `branchId`; L605 lo exige y `schema.prisma` L954 lo tiene.
  - `WorkShift` y `Attendance` (L289–325) no tienen `branchId`; L605 lo exige y `schema.prisma`
    L764/783 lo tienen.
  - Snippets L289–325 no validarían en Prisma: `Attendance.shiftId` sin relación `shift WorkShift?`,
    `WorkShift` sin `attendances` inversa, `correctedById` sin relación (comparar `schema.prisma`
    L787–788 y L795–796).
  - Stock: L152 dice «se deriva de los movimientos (o se mantiene como saldo en `Product`)»,
    mientras L606 dice que `StockLevel` «reemplaza al saldo dentro de `Product`».
  - Estados de mesa L192: `CERRADA/INACTIVA` no es valor de enum válido ni único; `schema.prisma`
    L58–62 define `INACTIVA` y `docs/permisos.md` L248 dice que al cerrar la mesa vuelve a `LIBRE`.
  - Marcación L276–280 ofrece PIN personal y geolocalización; L287 `ClockMethod { APP QR MANUAL
    AUTO }` no los incluye ni hay columnas; `docs/permisos.md` L203–204 los deja fuera; L582 vuelve
    a listar «radio de geolocalización» y «métodos de marcación activos».
  - L582 enumera ajustes del local pero omite `businessName`, `taxRate` y
    `attendanceQrRotationSeconds` que sí están en `schema.prisma` L306–324 y que el prompt usa.
- Corrección: derivar snippets del `schema.prisma` real o marcarlos como resumen ilustrativo;
  añadir `branchId`; corregir relaciones; usar `INACTIVA` y documentar cierre → `LIBRE`; decidir
  PIN/geo (quitarlos o añadir valores, columnas y ADR); completar lista de ajustes.

### M5 — Pantallas y entregables sin dueño entre módulos y fases
- Evidencia:
  - Módulo 1 se titula «USUARIOS, ROLES Y ÁRBOL DE PERMISOS» (L69) pero su cuerpo (L71–109) solo
    habla de roles y permisos. No hay sección de alta/edición/desactivación de usuarios,
    asignación de rol/local/área, contraseña; solo claves `usuarios.*` (L576), un paso del
    asistente (L513) y rutas en `docs/permisos.md` L142–145.
  - Módulo 8 menciona «Programación de turnos: calendario semanal» (L330) sin especificar pantalla
    ni flujo; ruta `/turnos` (`docs/permisos.md` L40) no aparece en Fase 5 (L647).
  - `configuracion.local.editar` (L579) y ajustes (L582) no pertenecen a ningún módulo ni fase; ruta
    `/configuracion` (`docs/permisos.md` L45) tampoco está en Fase 5.
  - Fase 5 (L647) lista roles, asistencia, inventario, caja, mesas/pedidos e historial, pero omite
    `/usuarios`, `/turnos` y `/configuracion`, que `docs/permisos.md` L22–46 marca como «planificadas
    para Fase 5».
  - Exportaciones: Fase 8 (L650) dice «exportaciones a Excel/CSV», pero Módulo 8 L331, Módulo 10
    L427 y Módulo 11 L532 ya asignan exportación a sus pantallas, y `docs/permisos.md` L127 tiene
    exportación de asistencia implementada en Fase 3. No se sabe qué exportación es de Fase 8.
- Corrección: añadir secciones «Usuarios», «Programación de turnos» y «Configuración del local» (o
  integrarlas en Módulo 1/8); crear tabla única pantalla/ruta → módulo → fase → permiso → guía y
  actualizar Fase 5/8; aclarar que exportación de Fase 8 es solo la del Dashboard.

### M6 — «Guías incluidas» no cubre todas las pantallas que el propio criterio exige
- Evidencia: L518–533 lista 12 guías; L541–542 y L663 exigen «Ninguna pantalla… sin su guía
  registrada en `guides.config.ts`»; `docs/permisos.md` L22–46 tiene 21 rutas del personal. No hay
  fila para `/usuarios`, `/turnos`, `/configuracion`, `/historial/mio`, `/asistencia` (vista de
  supervisor), `/inventario/marcas`, `/inventario/proveedores`, `/inventario/stock` ni
  `/inventario/ajustes`. La fila «Inventario» solo cubre categoría → producto → compra; «Marcar
  asistencia» solo `/asistencia/mi`; «Roles y permisos» cubre roles, no usuarios. La tabla incluye
  «Dashboard» (L532), pero Fase 8 (L650) no menciona implementar su guía.
- Corrección: convertir tabla en matriz `ruta/pantalla → permiso → guideId → fase`; que el criterio
  de terminado referencie esa matriz; añadir explícitamente la guía de Dashboard a Fase 8 (o
  adelantarla a Fase 5 si se quiere la infraestructura junta).

### M7 — Referencias cruzadas erróneas y requisitos huérfanos
- Evidencia:
  - L164: «Los cobros de cuentas (Módulo 6) generan automáticamente un ingreso…». Módulo 6 es
    Pedidos; cuentas y cobro están en Módulo 5 (L170–193). Debe decir «Módulo 5».
  - L25 y L624: «el módulo de ventas debe quedar separado»; ningún módulo se llama «ventas». En el
    repo la pieza se llama `billing` y el punto de entrada es `check.paid`.
  - L359: «Si hay mesas o zonas asignadas por mesero…» no está especificado en ningún módulo:
    Módulo 5 (L170–192) no habla de asignación ni zonas, el modelo (L593) solo dice `Table (con
    qrToken)`, no hay permiso ni pantalla ni fase; `schema.prisma` solo tiene
    `Table.assignedWaiterId` y `zone` (L588, L594), y `docs/permisos.md` no tiene endpoint de
    asignación.
  - L366: catálogo de eventos duplicado e incompleto frente a `docs/permisos.md` L276–280 y
    `README.md` L219–222 (faltan `reassigned`, `preparing`, `delivery_reverted`, `check.paid`).
- Corrección: corregir L164 a «Módulo 5»; nombrar el módulo `billing`/facturación y enlazar
  README/ADR; definir si asignación de mesero/zona entra en el MVP (permiso, pantalla, fase) o
  retirar la regla; enlazar catálogo de eventos en `docs/permisos.md`.

### M8 — Reglas y estándares duplicados; algunos contradicen `CONSTRAINTS.md` y los ADRs
- Evidencia:
  - L118 y L122 muestran `@RequirePermissions('clave…')` y
    `@RequirePermissions('caja.cierre.ejecutar')` con cadenas literales. `CONSTRAINTS.md` L26–31 y
    `AGENTS.md` exigen usar `PERMISSIONS` de `@vintia/shared`, no claves sueltas.
  - L39: «Validación con class-validator o Zod». El repo implementó Zod + `ZodValidationPipe`;
    `class-validator` sería dependencia nueva.
  - L410: «Los servicios emiten eventos de dominio y un listener los persiste»; justo después
    exige escritura «dentro de la misma transacción» para críticas. `AGENTS.md` dice que
    `ActivityLog` no depende de listeners asíncronos y ADR-004/CONSTRAINTS fijan
    `ActivityService.record(entry, tx)` en la transacción.
  - L614–625 repite reglas ya dichas en módulos (L618 = L165 = L254; L617 = L162; L621 = L218–220;
    L623 = L258); L629–635 repite L108–125 y L256–260; L654–664 se solapa con `CONSTRAINTS.md`; el
    criterio de guías está tres veces (L541, L647, L663).
  - Síntomas de deriva: L660 lista `422` aunque `docs/permisos.md` usa `400/401/403/404/409`; L47
    ofrece «Recharts (o ECharts)», L451 «driver.js (o react-joyride)», L631 «argon2 o bcrypt»
    cuando el repo ya eligió (argon2id, driver.js); L39 deja abierta dependencia no aprobada.
- Corrección: una sola fuente por regla: reglas duras en `CONSTRAINTS.md` (enlazar), reglas de
  producto en este documento; eliminar resúmenes duplicados o convertirlos en enlaces. Corregir
  ejemplos a `@RequirePermissions(PERMISSIONS.caja.cierre.ejecutar)`, fijar Zod y el stack elegido,
  y alinear `ActivityLog` con ADR-004.

### M9 — Relación con la documentación del repo no declarada ni enlazada
- Evidencia:
  - `README.md` L18–19 solo lista `docs/permisos.md` en su árbol; tras mover el prompt a
    `docs/prompt-vintia.md`, faltan en ese árbol `prompt-vintia.md`, `estado-proyecto.md`,
    `decisions/`, `reviews/` y `CONSTRAINTS.md`.
  - El prompt no contiene ningún enlace a `docs/permisos.md`, `README.md`,
    `docs/estado-proyecto.md`, ADRs ni `CONSTRAINTS.md` en sus 670 líneas.
  - `docs/permisos.md` L3–6 se declara referencia de permisos y contrato de endpoints;
    `docs/estado-proyecto.md` L46–47 enlaza `permisos.md` y `decisions/` pero no el prompt; los
    ADR-001…009 documentan decisiones que el prompt enuncia como nuevas sin citarlas.
- Corrección: añadir en cabecera del prompt un bloque «Documentos relacionados» con enlaces;
  actualizar árbol y sección «Documentación» en `README.md`; enlazar el prompt desde
  `docs/estado-proyecto.md`; citar el ADR correspondiente donde el prompt fije cada decisión.

## 🟢 Nit
- **N1 — Anclas y nombres atados a fases cerradas:** L586 `# MODELO DE DATOS (entidades mínimas
  para la Fase 1)`; L546 `(consolidado)` en minúscula; encabezados mezclan mayúsculas totales y
  frase. Renombrar a «Modelo de datos (MVP)» y unificar estilo.
- **N2 — «Panel del personal» dentro de Notificaciones:** L368–369 bajo Módulo 9 describe sonido,
  contador, bandeja y vista de mesa; duplica Módulo 6 (L223–227) y guía «Atender pedidos» (L528).
  Mover a requisitos de Fase 5/6 o reemplazar por referencia a Módulo 6/12.
- **N3 — Rutas de archivos de configuración sin directorio:** L136 `routes.config.tsx` y L460
  `guides.config.ts` sin ruta. Indicar `apps/admin/src/routes.config.tsx` y
  `apps/admin/src/guides/guides.config.ts` (o donde se decida en Fase 5).
- **N4 — Tipo `GuideDefinition` sin definir:** L462 lo usa sin definirlo ni enlazarlo. Definir la
  interfaz mínima o remitirla a `packages/shared`.

## Fortalezas que conviene preservar
- Jerarquía sin saltos (`#` → `##`) y sin bloques de código abiertos; tablas bien formadas.
- Los Módulos 1–12 cubren casi todo el producto y las referencias «Módulo N» son correctas salvo
  L164.
- La regla multi-local (L600–610) y las reglas de negocio críticas son claras y accionables; solo
  necesitan una dueña única y enlaces.

No verificado: no se ejecutó código, seed, pruebas ni `schema.prisma`; revisión documental basada
en lectura directa. No se evaluó el contenido de ADRs individuales ni `docs/reviews/` (vacíos al
momento de la revisión).
