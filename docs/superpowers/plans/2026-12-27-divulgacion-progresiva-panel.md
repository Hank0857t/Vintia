# Divulgación progresiva del panel — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reducir carga cognitiva en Mesas, Mostrador, Deudas, Comprobantes, Productos, Configuración y Roles mostrando primero lo esencial y agrupando lo secundario.

**Architecture:** Componentes compartidos `CollapsibleSection`/`MoreMenu` (details/summary nativos) y ajustes localizados por página; sin cambios de modelo. `GET /api/fiados?status=ABIERTAS` para el filtro por defecto de Deudas.

**Spec:** `docs/superpowers/specs/2026-12-27-divulgacion-progresiva-panel-design.md`

- [ ] **Task 1:** `Disclosure.tsx` + `GET /api/fiados?status=ABIERTAS` (shared schema y FiadosService) + build shared.
- [ ] **Task 2:** Mostrador (Más opciones en cobro, últimas ventas colapsables) y Mesas/detalle (acciones secundarias en Más acciones).
- [ ] **Task 3:** Deudas (filtro abierto por defecto, Más filtros, Devolver en Más acciones, Más datos en cliente).
- [ ] **Task 4:** Comprobantes (Más filtros, acciones en Más), Productos (filtros y formulario con Opciones avanzadas, tarjeta simple) y Configuración (pestañas internas).
- [ ] **Task 5:** Roles (buscador de permisos, grupos colapsables con contadores), verificación `pnpm typecheck`, `pnpm lint`, build admin + API, prueba en navegador.
