# ADR-022 — Guías paso a paso por ruta con driver.js

- **Status:** Accepted
- **Date:** 2026-12-21
- **Relacionado:** Módulo 12 (C-08)

## Context
Se necesitan recorridos guiados por pantalla para el personal, visibles según los permisos y las
rutas desbloqueadas de su rol, que aparezcan automáticamente la primera vez y permitan repetirse.

## Decision
- Dependencia aprobada: **`driver.js`** en `apps/admin`.
- Registro único `apps/admin/src/guides.config.ts` con una guía por ruta visible del panel
  (`id`, `version`, `route`, `permissions`, `title`, `steps`). Los elementos se marcan con
  atributos `data-tour` (PageHeader aporta `page-header`/`page-actions`; cada pantalla aporta los
  suyos). Los pasos sin elemento visible se omiten sin romper la guía.
- `GuideHost` muestra automáticamente la guía de la ruta actual en su primera visita si
  `LocalSettings.autoGuidesEnabled` y `User.autoGuidesEnabled` están activos y no existe progreso
  para esa versión. Al completar u omitir se guarda el estado.
- **Progreso:** `GET /api/guias/progreso` y `PUT /api/guias/progreso` (idempotente) usan
  `UserGuideProgress` y **solo exigen JWT del personal** (excepción EX-02 documentada en
  `CONSTRAINTS.md` y `docs/permisos.md`); cada usuario lee y guarda únicamente su progreso.
- `GuideHelp` agrega un botón flotante «?» y el Centro de ayuda con las guías permitidas por rol,
  estado pendiente/completada y opción de repetir.

## Consequences
- Subir `version` en una guía hace que vuelva a ofrecerse.
- El progreso se sincroniza entre dispositivos para el personal; la app del cliente mantiene su
  ayuda local sin cambios en esta entrega.
