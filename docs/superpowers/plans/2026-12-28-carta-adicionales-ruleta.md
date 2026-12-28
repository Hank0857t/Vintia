# Carta con opciones/adicionales y ruleta por sesión — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar opciones/adicionales por producto, renombrar las etiquetas de precio de la carta y una ruleta promocional configurable que se juega una vez por sesión y entrega un premio gratuito notificado al personal.

**Architecture:** Dos bloques sobre el modelo actual: (1) grupos/opciones por producto con snapshot JSON en `OrderItem` y precio unitario autoritativo del servidor; (2) ruleta con premios por local, giro transaccional con `RouletteSpin.sessionId` único y premio como `OrderItem` gratuito aceptado, más outbox `roulette.spun` para notificar solo cuando hay premio. Frontends React (cliente y panel) consumen los nuevos campos de `@vintia/shared`.

**Tech Stack:** pnpm monorepo, TypeScript estricto, NestJS 11, Prisma 6/PostgreSQL 16, React + Vite + Tailwind + TanStack Query + Zustand, `node:test` + `tsx`, `@vintia/shared` (Zod).

**Spec:** `docs/superpowers/specs/2026-12-28-carta-adicionales-ruleta-design.md`

## Global Constraints

- Sin `any` en producción, sin `@ts-ignore`/`@typescript-eslint`/supresiones; usar `unknown` con narrowing.
- Validación de request con esquemas Zod de `@vintia/shared` + `ZodValidationPipe`; errores `400` con `details`.
- Dinero/cantidades con `Prisma.Decimal` y helpers de `common/money.ts`; respuestas con texto `"0.00"`/3 decimales.
- Toda escritura del personal o invitado (salvo excepciones documentadas) con `@Idempotent()`; endpoints públicos de invitado con `GuestAuthGuard` y `@Public()`.
- `ActivityLog` dentro de la misma transacción que el cambio; eventos de dominio por `OutboxService.enqueueInTx`.
- No cambiar `schema.prisma` fuera de la migración nueva indicada; no añadir dependencias nuevas.
- Pruebas API con `node:test` + `tsx`; no debilitar pruebas existentes.
- Textos de UI y errores en español (Perú), claros y orientados a la acción.
- `pnpm check:fast` y `pnpm lint` deben quedar en verde; la suite API debe seguir pasando (base 78/78).

## Review Focus

- Opción de otro producto o `optionIds` repetidos: el servidor debe rechazar con `400` sin crear pedido.
- Grupo obligatorio sin selección: no debe permitir agregar el producto desde ningún flujo (cliente, panel o Mostrador).
- Cambio de opciones/precios entre cargar la carta y enviar pedido: el servidor recalcula y rechaza ids inactivos/inexistentes.
- Doble giro simultáneo en la misma sesión: solo un `RouletteSpin` y una línea gratuita; el segundo responde `409`.
- Premio sin stock/producto inactivo o probabilidad restante: debe comportarse como «Sin premio» y no notificar al personal.
- Giro perdedor: no debe crear `OrderItem`, no modificar cuenta/stock y no encolar notificación al personal.

---

### Task 1: Modelo de datos, migración y contratos compartidos

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261228000000_product_options_roulette/migration.sql`
- Modify: `packages/shared/src/schemas.ts`, `packages/shared/src/types.ts`, `packages/shared/src/index.ts` (según exports actuales)
- Test: `apps/api/test/infra.test.ts` (validación de esquemas si aplica)

**Interfaces:**
- Produce: tipos/inputs `ProductOptionGroupInput`, `ProductOptionGroupResponse`, `RoulettePrizeInput`, `RoulettePrizeResponse`, `RouletteStatusResponse`, `RouletteSpinResponse`, `SelectedOptionSnapshot`.
- Produce: `createProductSchema`/`updateProductSchema` con `optionGroups?`; `orderItemInputSchema` con `optionIds?`; `updateLocalSettingsSchema` con `rouletteEnabled?` y `roulettePrizes?`; `createProductResponse` conserva `optionGroups`.
- Produce: `ProductOptionGroup`, `ProductOption`, `RoulettePrize`, `RouletteSpin` en Prisma y `LocalSettings.rouletteEnabled`, `OrderItem.selectedOptions`.

**Steps:**
- [ ] **Step 1:** Agregar modelos/columnas en `schema.prisma` exactamente como en el spec (relaciones en `Product`, `ProductPresentation`, `Product`, `TableSession`, `Guest`, `OrderItem`, `LocalSettings`, `Branch`).
- [ ] **Step 2:** Crear `migration.sql` aditiva (CREATE TABLE, ALTER TABLE con defaults, índices y `ON DELETE` del spec). No tocar la migración `Role_name_lower_key`.
- [ ] **Step 3:** Añadir esquemas Zod y tipos en `packages/shared`:
  - `productOptionInputSchema = { name: string 1..60, priceDelta: nonNegativeMoneySchema }`
  - `productOptionGroupInputSchema = { name: string 1..60, required: boolean default false, multiple: boolean default true, options: array(1..20) único por nombre }`
  - `optionGroups` en create/update de producto (max 20, nombres únicos de grupo).
  - `optionIds: z.array(z.number().int().positive()).max(30).optional()` en `orderItemInputSchema`.
  - `roulettePrizeInputSchema = { productId, presentationId?: positive|null, probabilityPercent: number 0.01..100 2 decimales, isActive: boolean default true }`; en `updateLocalSettingsSchema` `rouletteEnabled?: boolean`, `roulettePrizes?: array(max 20)` con refine de suma de activos <= 100 y sin duplicados producto/presentación.
- [ ] **Step 4:** Compilar shared: `pnpm --filter @vintia/shared build`. Ejecutar `pnpm prisma:validate` y `pnpm check:fast` (puede fallar typecheck si aún no se usan los tipos; resolver solo lo necesario en esta tarea).
- [ ] **Step 5:** Aplicar migración local: `pnpm db:deploy && pnpm prisma:generate`. Verificar con `pnpm prisma:validate`.
- [ ] **Step 6:** Commit sugerido: `feat: modelo de opciones de producto y ruleta por sesion`.

---

### Task 2: Backend de productos, carta y opciones en pedidos

**Files:**
- Modify: `apps/api/src/inventory/products.service.ts`, `apps/api/src/inventory/products.controller.ts` (si requiere DTO/permiso)
- Modify: `apps/api/src/orders/orders.service.ts`, `apps/api/src/common/presentations.ts` o nuevo `apps/api/src/common/product-options.ts`
- Modify: `apps/api/src/tables/tables.service.ts` (open request / split / move), `apps/api/src/tables/checks.service.ts`, `apps/api/src/fiados/fiados.service.ts` (copias de items)
- Modify: `apps/api/src/takeaway/takeaway.service.ts`
- Modify: `apps/api/src/public/public.service.ts`
- Test: `apps/api/test/business.test.ts` (bloque nuevo de opciones), `apps/api/test/guest.test.ts` (pedido QR y solicitud con opciones)

**Interfaces:**
- Produce: `resolveProductOptions(product, optionIds, tx?) : { snapshot: SelectedOptionSnapshot[]; totalDelta: Prisma.Decimal }` en `apps/api/src/common/product-options.ts`; lanza `BadRequestException` con mensajes claros.
- Produce: `ProductsService` crea/reemplaza `optionGroups` y lo incluye en `ProductResponse`; actividad `product.options_updated` cuando cambian opciones.
- Consume: tipos de Task 1.
- Produce: `OrderItem.selectedOptions` guardado en JSON y expuesto en `OrderItemResponse`, `GuestOrderItemResponse` y `TakeawaySaleItemResponse`; `toOrderItemResponse` lo formatea.

**Steps:**
- [ ] **Step 1:** Escribir primero pruebas API en `business.test.ts`/`guest.test.ts` para: crear producto con grupo obligatorio múltiple (Alitas + Salsas Acevichada/BBQ con delta 0/2); pedido con ambas opciones suma el delta al `unitPrice` y `lineTotal`; grupo obligatorio vacío/opción ajena/duplicada responde 400; pedido mostrador con opciones; dividir/mover conserva `selectedOptions`.
- [ ] **Step 2:** Ejecutar la suite específica para verlas fallar (`pnpm --filter @vintia/api test` es secuencial; usar `dotenv -e ../../.env -- tsx --test --test-concurrency=1 test/business.test.ts` o el archivo correspondiente) y confirmar el fallo esperado.
- [ ] **Step 3:** Implementar `common/product-options.ts` con validación de grupos/opciones, obligatorios/múltiples, snapshot y suma `Decimal`.
- [ ] **Step 4:** Actualizar `products.service.ts` (`productInclude`, mapeo de respuesta, create/update transaccional de grupos, auditoría) y `public.service.ts` (`loadCartaProducts` incluye `optionGroups` activos).
- [ ] **Step 5:** Integrar opciones en `OrdersService.create` y `createGuestOrder`, `PublicService.requestTableOpen` (snapshot de estimación) y `TakeawayService` (`orderItemInputSchema` extendido y cálculo de precio). `quantity`/stock siguen basados en producto base.
- [ ] **Step 6:** Copiar `selectedOptions` en `checks.service.ts` (dividir/mover), `fiados.service.ts` (reparto) y cualquier otro `orderItem.create` detectado con `rg`. Actualizar `order.types.ts` y tipos frontend compartidos.
- [ ] **Step 7:** Ejecutar `pnpm check:fast`, `pnpm lint`, build API y la suite API completa; arreglar hasta que todo pase.
- [ ] **Step 8:** Commit sugerido: `feat: opciones y adicionales por producto en carta y pedidos`.

---

### Task 3: Configuración de ruleta y premios (API + panel)

**Files:**
- Modify: `apps/api/src/configuration/configuration.service.ts`, `apps/api/src/configuration/configuration.controller.ts` (si hace falta)
- Modify: `packages/shared/src/schemas.ts` (si falta algo de Task 1)
- Modify: `apps/admin/src/pages/ConfigPage.tsx`, `apps/admin/src/lib/types.ts`
- Test: `apps/api/test/reports.test.ts` o `business.test.ts` (configuración local)

**Interfaces:**
- Produce: `LocalSettingsResponse` con `rouletteEnabled: boolean` y `roulettePrizes: RoulettePrizeResponse[]`.
- Produce: `updateLocal` reemplaza premios si `input.roulettePrizes !== undefined`, valida suma <=100 en Zod y audita `config.local.updated`.
- Consume: `rouletteEnabled`, `roulettePrizes` schemas de Task 1.

**Steps:**
- [ ] **Step 1:** Agregar prueba de integración: `PATCH /configuracion/local` con `rouletteEnabled: true` y dos premios devuelve la lista; suma >100 responde 400; `GET` conserva premios; perfil sin premios devuelve `[]`.
- [ ] **Step 2:** Implementar consulta/mapeo de premios (incluyendo nombres de producto/presentación) en `ConfigurationService.getLocal` y `updateLocal`; cuidar que el loop de `changes` ignore `roulettePrizes` y registre el cambio de premios en metadata.
- [ ] **Step 3:** Extender `ConfigPage.tsx`: nueva pestaña «Ruleta», campo `rouletteEnabled` en `ConfigForm`, lista editable de premios con select de producto activo, presentación opcional, probabilidad, activo/eliminar/agregar, suma y restante «Sin premio». Cargar productos con `GET /productos?page=1&pageSize=100&isActive=true`. Enviar en PATCH.
- [ ] **Step 4:** Verificar typecheck/lint y prueba de configuración.
- [ ] **Step 5:** Commit sugerido: `feat: configuracion de ruleta y premios`.

---

### Task 4: Giro de ruleta, premio gratuito y notificación

**Files:**
- Create: `apps/api/src/roulette/roulette.service.ts`, `apps/api/src/roulette/roulette.module.ts` (o dentro de `public` si el módulo resulta más simple; preferir módulo propio e importar en `AppModule`)
- Modify: `apps/api/src/public/public.controller.ts` (o `roulette.controller.ts` público con `GuestAuthGuard`), `apps/api/src/public/public.module.ts`
- Modify: `apps/api/src/common/events/domain-events.ts`, `apps/api/src/notifications/notifications.service.ts`, `apps/api/src/notifications/realtime.gateway.ts` (si requiere sala)
- Modify: `apps/api/src/notifications/notifications.module.ts` / `app.module.ts` (importar módulo)
- Modify: `apps/admin/src/components/Layout.tsx` (invalidaciones del evento)
- Test: `apps/api/test/guest.test.ts` o `business.test.ts` + `infra.test.ts` (notificación)

**Interfaces:**
- Produce: `RouletteService.getStatus(guest) : Promise<RouletteStatusResponse>`
- Produce: `RouletteService.spin(guest, meta) : Promise<RouletteSpinResponse>`
- Produce: `DOMAIN_EVENTS.ROULETTE_SPUN = 'roulette.spun'` y `RouletteSpunEvent` en `domain-events.ts`.
- Produce: `NotificationService.handleRouletteSpun(payload)` que difunde a sesión y solo con `prizeName` difunde a personal y envía WebSocket/Web Push con cuerpo exacto.
- Produce: endpoints `GET /api/publico/ruleta`, `POST /api/publico/ruleta/girar` (`@Public()`, `GuestAuthGuard`, `@Idempotent()` en POST).

**Steps:**
- [ ] **Step 1:** Escribir pruebas de integración primero:
  - Ruleta deshabilitada: `GET` `enabled=false`, `POST` 409.
  - Premio 100 %: POST crea `RouletteSpin`, `OrderItem` gratuito en la cuenta abierta con `unitPrice/lineTotal = 0.00`, stock baja en `factor`, movimiento `VENTA`, `ActivityLog` y `Check.total` no aumenta.
  - Premio 0 % / sin premio: POST devuelve `won=false`, no crea `OrderItem` ni `OutboxEvent` de notificación al personal (o el evento tiene `prizeName=null` y el listener no notifica).
  - Dos POST simultáneos (distintos guest tokens de la misma sesión): uno 200 y el otro 409; un solo `RouletteSpin`.
  - Replay idempotente del mismo POST devuelve la misma respuesta.
- [ ] **Step 2:** Implementar `RouletteService.spin` con transacción: lock sesión (`lockSessionRow`), comprobar settings `rouletteEnabled`, `RouletteSpin` existente, caja abierta, cuenta abierta (compartida o propia según `accountMode`), lock cuenta, productos de premios activos, stock disponible; selección ponderada con `randomInt(0, 10000)`; si gana crear `OrderItem` `ACEPTADO` gratuito, actualizar stock y crear movimiento; `recalculateCheckTotal`; `ActivityLog`; `OutboxService.enqueueInTx(ROULETTE_SPUN, payload)`.
- [ ] **Step 3:** Implementar `getStatus` con premios elegibles (activo, producto activo, presentación activa, stock disponible), `segments` + `Sin premio`, `spun` y `result`; usar lock/transacción read-only no necesaria.
- [ ] **Step 4:** Implementar handler de notificación: siempre `gateway.broadcastToSession(sessionId, 'roulette.spun', payload)`; si `prizeName`, `gateway.broadcastToBranchStaff` y `dispatch` a destinatarios por permiso `notificaciones.pedidos.recibir` con título «Premio de ruleta» y cuerpo `El cliente [alias] de la mesa [tableNumber] ganó [prizeName]`, `url: '/pedidos'`. No notificar al personal cuando `prizeName === null`.
- [ ] **Step 5:** Añadir `roulette.spun` a `ORDER_REALTIME_EVENTS`/invalidaciones del panel cuando corresponda (pedidos, sesión, productos/stock).
- [ ] **Step 6:** Ejecutar `pnpm check:fast`, `pnpm lint`, builds y suite API completa.
- [ ] **Step 7:** Commit sugerido: `feat: ruleta promocional por sesion con premio gratuito`.

---

### Task 5: App cliente — etiquetas, opciones y ruleta

**Files:**
- Modify: `apps/customer/src/lib/types.ts`, `apps/customer/src/lib/store.ts`
- Create: `apps/customer/src/components/ProductOptionsSheet.tsx`, `apps/customer/src/components/RouletteModal.tsx`
- Modify: `apps/customer/src/components/ProductCard.tsx`, `CartSheet.tsx`, `JoinSheet.tsx`, `MenuScreen.tsx`, `OrdersTab.tsx`
- Modify: `apps/customer/src/styles.css` si hacen falta animaciones/keyframes

**Interfaces:**
- Consume: `CartaProduct.optionGroups`, `SelectedOptionSnapshot`, `RouletteStatusResponse`, `RouletteSpinResponse` de shared/tipos.
- `CartItem` agrega `optionIds: number[]`, `optionLabels: Array<{ groupName: string; name: string; priceDelta: string }>`; `cartItemKey` incluye `optionIds.join(',')`; todas las acciones del store aceptan `optionIds`.
- `ProductSelection` incluye `optionIds`, `options`, `salePrice` final; `MenuScreen.postOrder`/`JoinSheet` envían `optionIds`.

**Steps:**
- [ ] **Step 1:** Cambiar etiquetas de `ProductCard.tsx` a «Precio local» y «Precio para llevar» (y ajustar textos de accesibilidad).
- [ ] **Step 2:** Implementar `ProductOptionsSheet.tsx`: hoja modal inferior con grupos (checkbox si `multiple`, radio/obligatorio si no), delta por opción, validación de obligatorios y precio final visible. Integrar en `ProductCard`: si `optionGroups.length > 0`, el botón agregar abre la hoja; si no, comportamiento actual.
- [ ] **Step 3:** Actualizar store/carrito/join/order payload para `optionIds` y etiquetas de opciones; `CartSheet` muestra las opciones elegidas y usa la clave con opciones; `MenuScreen` invalidaciones y envío de `optionIds` en pedido y solicitud de apertura.
- [ ] **Step 4:** Implementar `RouletteModal.tsx`: consulta `GET /publico/ruleta` al tener `guestSession`, abre automático si `available`; rueda con segmentos y «Sin premio»; botón `Girar` llama a `POST /publico/ruleta/girar`; animación de rotación hacia `segmentIndex`; mensaje de resultado accesible; estado de carga/error; no reabrir si ya giró. Suscribir evento socket `roulette.spun` para invalidar la consulta/cerrar modal en otros dispositivos.
- [ ] **Step 5:** Verificar `pnpm typecheck`, `pnpm lint`, build `apps/customer`; probar en navegador si el entorno está disponible (carta con producto de opciones, agregar combinación, carrito, ruleta con premio y sin premio).
- [ ] **Step 6:** Commit sugerido: `feat: carta cliente con etiquetas, opciones y ruleta`.

---

### Task 6: Panel — opciones de producto, selector en pedidos/Mostrador y ruleta

**Files:**
- Modify: `apps/admin/src/lib/types.ts`
- Modify: `apps/admin/src/pages/ProductsPage.tsx`
- Modify: `apps/admin/src/pages/TableDetailPage.tsx`
- Modify: `apps/admin/src/pages/MostradorPage.tsx`
- Modify: `apps/admin/src/lib/ticket.ts` (mostrar opciones si aplica)
- Create: `apps/admin/src/components/ProductOptionsDialog.tsx` (reutilizable para pedido de mesa y Mostrador)

**Interfaces:**
- Consume: `ProductResponse.optionGroups`, `OrderItemResponse.selectedOptions`, `TakeawaySaleItemResponse.selectedOptions`.
- `ProductResponse.optionGroups` editable en el formulario de Productos; payload create/update envía `optionGroups`.
- `ProductOptionsDialog` recibe `product`, `mode` (`LOCAL`/`PARA_LLEVAR`), `onConfirm(selection)` y devuelve `{ optionIds, options, salePrice }`.

**Steps:**
- [ ] **Step 1:** Extender tipos admin (`ProductResponse.optionGroups`, `OrderItemResponse.selectedOptions`, `TakeawaySale*`).
- [ ] **Step 2:** En `ProductsPage.tsx`, agregar editor de «Opciones y adicionales» al formulario (agregar/quitar grupo, nombre, obligatorio, múltiple, opciones con nombre/precio) y enviarlo en create/update; mostrar resumen de opciones en la tarjeta del producto.
- [ ] **Step 3:** Implementar `ProductOptionsDialog.tsx` (versión admin con Dialog/checkbox/radio, validación y precio final) e integrarlo en `TableDetailPage.tsx` (al agregar producto con grupos) y `MostradorPage.tsx` (al agregar variante con grupos). Mostrar `selectedOptions` en borrador, pedidos y ticket.
- [ ] **Step 4:** Mostrar opciones elegidas en listados de pedidos (`OrderActions.tsx`/`TableDetailPage.tsx` donde se renderiza el ítem) y en `MostradorPage.tsx`.
- [ ] **Step 5:** Verificar `pnpm typecheck`, `pnpm lint`, build admin; prueba manual en navegador si está disponible.
- [ ] **Step 6:** Commit sugerido: `feat: panel para opciones de producto y ruleta`.

---

### Task 7: Documentación, ADR y verificación final

**Files:**
- Create: `docs/decisions/ADR-041-opciones-producto-y-ruleta.md`
- Modify: `docs/permisos.md`, `docs/estado-proyecto.md`, `README.md` si aplica, `docs/decisions/README.md`
- Modify: `AGENTS.md` (estado actual si corresponde)

**Steps:**
- [ ] **Step 1:** Documentar en `docs/permisos.md` los nuevos endpoints `GET/POST /api/publico/ruleta*`, campos de configuración y contrato de productos/pedidos.
- [ ] **Step 2:** Crear `ADR-041` con decisión de tablas de opciones y ruleta, alternativas descartadas y consecuencias.
- [ ] **Step 3:** Actualizar `docs/estado-proyecto.md` con la verificación y estado de la suite/migración.
- [ ] **Step 4:** Correr `pnpm check:fast`, `pnpm lint`, `pnpm --filter @vintia/api build`, `pnpm --filter @vintia/admin build`, `pnpm --filter @vintia/customer build`, y suite API completa. Corregir cualquier fallo sin debilitar reglas.
- [ ] **Step 5:** Commit sugerido: `docs: documentar opciones de producto y ruleta`.
