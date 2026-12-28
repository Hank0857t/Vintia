# Carta: etiquetas de precios, opciones/adicionales y ruleta por sesión

Fecha: 2026-12-28
Estado: aprobado por el usuario

## Intención

Mejorar la carta del cliente con etiquetas de precio más claras, permitir que los productos
preparados (por ejemplo alitas) ofrezcan opciones/adicionales que ajustan el precio, y agregar
una ruleta promocional que se juega una sola vez por mesa/sesión y entrega un premio gratuito.

## Objetivos

1. En la carta del cliente, cambiar «En local» por «Precio local» y «Para llevar» por
   «Precio para llevar».
2. Configurar grupos de opciones por producto desde el panel y elegirlos en la carta, el panel y
   Mostrador. El servidor valida y suma los adicionales al precio unitario.
3. Configurar en el panel si la ruleta está habilitada y sus premios (producto/presentación,
   probabilidad y estado).
4. Al entrar el primer cliente a una mesa con sesión abierta, mostrar automáticamente la ruleta
   si está habilitada y la sesión aún no giró.
5. Si gana: agregar el premio como línea gratuita en la cuenta, descontar stock y notificar al
   personal por WebSocket/Web Push con el mensaje
   «El cliente [alias] de la mesa [N] ganó [premio]».
6. Si pierde: mostrar «Sin premio» solo al cliente; no crear nada ni notificar al personal.

## No objetivos

- No se implementan notas de crédito ni cambios en facturación electrónica.
- No hay stock propio por premio ni límite de premios por día; solo probabilidad y stock real del
  producto.
- No se agrega una nueva página de historial de giros; el giro queda en `ActivityLog`.
- No se cambia el modelo de presentaciones ni el cálculo de IGV.

## Enfoques considerados

### Opciones/adicionales

- **A. Grupos y opciones por producto (elegido).** Tablas `ProductOptionGroup` y `ProductOption`
  con precio adicional y reglas de obligatorio/múltiple. El cliente elige en una hoja; el
  servidor valida, suma y guarda snapshot en `OrderItem`. Escala a cualquier producto y mantiene
  el precio autoritativo en el servidor.
- **B. Productos separados como modificadores.** Cada salsa sería otro producto y el personal
  tendría que agregarlos a mano. No cumple que el cliente arme el combo ni que el precio se
  modifique automáticamente.
- **C. JSON libre en `Product`.** Menos tablas, pero sin integridad referencial, validación ni
  UI clara; se descarta.

### Ruleta

- **A. Giro decidido en el servidor con premio vinculado a producto real (elegido).** El
  resultado se guarda en `RouletteSpin` con `sessionId` único, lo que garantiza un giro por
  sesión aunque haya varios dispositivos. El premio se agrega como `OrderItem` gratuito real,
  con stock y notificación confiable por outbox. Auditable y no manipulable desde el navegador.
- **B. Giro decidido en el navegador.** Más simple de animar, pero el cliente podría forzar el
  premio; se descarta.

## Diseño

### 1. Opciones y adicionales

#### Modelo Prisma

```prisma
model ProductOptionGroup {
  id        Int      @id @default(autoincrement())
  productId Int
  product   Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
  name      String
  required  Boolean  @default(false)
  multiple  Boolean  @default(true)
  sortOrder Int      @default(0)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  options   ProductOption[]

  @@unique([productId, name])
  @@index([productId, sortOrder])
}

model ProductOption {
  id        Int                @id @default(autoincrement())
  groupId   Int
  group     ProductOptionGroup @relation(fields: [groupId], references: [id], onDelete: Cascade)
  name      String
  priceDelta Decimal           @default(0) @db.Decimal(12, 2)
  sortOrder Int                @default(0)
  createdAt DateTime           @default(now())
  updatedAt DateTime           @updatedAt

  @@unique([groupId, name])
  @@index([groupId, sortOrder])
}
```

`OrderItem` agrega `selectedOptions Json?` con el snapshot
`[{ optionId, groupName, optionName, priceDelta }]` (precio como texto con 2 decimales).

#### API de productos

- `createProductSchema` y `updateProductSchema` aceptan `optionGroups` opcional:
  `[{ name, required, multiple, options: [{ name, priceDelta }] }]`.
- En creación se insertan dentro de la transacción. En edición, si `optionGroups` viene en el
  body, se reemplazan los grupos del producto dentro de la transacción y se audita
  `product.options_updated`. El snapshot de pedidos pasados no se altera.
- `ProductResponse` expone `optionGroups` con ids y precios formateados.
- La carta pública expone `optionGroups` de cada producto.
- Validaciones: nombres únicos por producto/grupo, no vacíos, máximo 20 grupos, máximo 20
  opciones por grupo, `priceDelta >= 0`.

#### Pedidos y precios

- `orderItemInputSchema` agrega `optionIds?: number[]` (máximo 30, sin duplicados).
- Helper `resolveProductOptions(product, optionIds)` valida que cada opción exista y pertenezca
  al producto, que los grupos obligatorios tengan al menos una opción y que los grupos de
  selección única tengan como máximo una. Devuelve el snapshot y la suma de `priceDelta` como
  `Prisma.Decimal`.
- Precio unitario autoritativo = precio base de la presentación/canal + suma de adicionales.
  El descuento por volumen y el IGV se calculan sobre ese precio final, con la misma
  afectación tributaria del producto.
- Se aplica en pedidos del personal, pedidos QR, solicitud de apertura (snapshot de estimación)
  y Mostrador. Al dividir/mover/repartir un pedido se copia `selectedOptions`.
- `OrderItemResponse` y respuestas de Mostrador exponen `selectedOptions: string[]` o arreglo
  estructurado para mostrar en cocina, cuenta y ticket.

#### UI

- **Productos (panel):** sección «Opciones y adicionales» en el formulario de producto para
  agregar grupos, marcar obligatorio/múltiple y agregar opciones con nombre y precio adicional.
- **Carta (cliente):** si el producto tiene grupos, el botón de agregar abre una hoja con las
  opciones (checkbox/radio según el grupo), valida obligatorios y muestra en vivo el precio
  unitario resultante. El carrito guarda las opciones elegidas y las muestra; la clave de línea
  incluye los ids de opciones para permitir combinaciones distintas del mismo producto.
- **Pedidos del panel y Mostrador:** mismo selector de opciones al agregar un producto con
  grupos; el borrador y el ticket muestran los adicionales.
- Etiquetas de la carta: «Precio local» y «Precio para llevar».

### 2. Ruleta promocional

#### Modelo Prisma

```prisma
// LocalSettings agrega:
rouletteEnabled Boolean @default(false)

model RoulettePrize {
  id                 Int      @id @default(autoincrement())
  branchId           Int
  branch             Branch   @relation(fields: [branchId], references: [id], onDelete: Cascade)
  productId          Int
  product            Product  @relation(fields: [productId], references: [id])
  presentationId     Int?
  presentation       ProductPresentation? @relation(fields: [presentationId], references: [id])
  probabilityPercent Decimal  @db.Decimal(5, 2)
  isActive           Boolean  @default(true)
  sortOrder          Int      @default(0)
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt
  spins              RouletteSpin[]

  @@index([branchId, isActive, sortOrder])
}

model RouletteSpin {
  id            Int          @id @default(autoincrement())
  branchId      Int
  branch        Branch       @relation(fields: [branchId], references: [id], onDelete: Cascade)
  sessionId     Int          @unique
  session       TableSession @relation(fields: [sessionId], references: [id])
  guestId       Int
  guest         Guest        @relation(fields: [guestId], references: [id])
  alias         String
  prizeId       Int?
  prize         RoulettePrize? @relation(fields: [prizeId], references: [id], onDelete: SetNull)
  prizeName     String?
  productId     Int?
  presentationId Int?
  orderItemId   Int?         @unique
  won           Boolean      @default(false)
  createdAt     DateTime     @default(now())

  @@index([branchId, createdAt])
}
```

#### Configuración (panel)

- `GET /api/configuracion/local` devuelve `rouletteEnabled` y `roulettePrizes` con
  `{ id, productId, productName, presentationId, presentationName, probabilityPercent, isActive }`.
- `PATCH /api/configuracion/local` acepta `rouletteEnabled` y `roulettePrizes`:
  `[{ productId, presentationId?, probabilityPercent, isActive }]`.
  - Máximo 20 premios; `probabilityPercent` entre 0.01 y 100; la suma de premios activos no
    puede superar 100. El resto hasta 100 es «Sin premio».
  - Si `roulettePrizes` viene, se reemplazan los premios del local dentro de la transacción
    (los giros históricos conservan su snapshot `prizeName`/`productId`). Se audita en
    `config.local.updated`.
- Nueva pestaña «Ruleta» en `/configuracion` con interruptor y fila por premio: producto,
  presentación opcional, probabilidad, activo, agregar/quitar. Muestra la suma y el porcentaje
  restante «Sin premio».

#### API pública de la ruleta (invitado)

- `GET /api/publico/ruleta` (JWT de invitado):
  `{ enabled, available, spun, segments: [{ id, name }], result }`.
  - `segments` son los premios activos elegibles (producto activo y stock disponible) más el
    segmento final «Sin premio».
  - `available` es `enabled && !spun && segments.length > 0`.
  - Si ya giró, `result` trae `{ won, prizeName, orderItemId }`.
- `POST /api/publico/ruleta/girar` (JWT de invitado, `@Idempotent()`):
  - Bloquea la sesión; exige sesión abierta, local con `rouletteEnabled=true`, y que no exista
    `RouletteSpin` para la sesión (si existe responde `409` con el resultado ya registrado o
    conflicto claro).
  - Elige un premio activo según su probabilidad con `randomInt` criptográfico; el remanente
    hasta 100 % es perder. Antes de premiar valida stock disponible bajo lock; si el premio
    sorteado no tiene stock se considera «Sin premio» (no se notifica al personal).
  - Si gana: crea `RouletteSpin`, crea un `OrderItem` gratuito en la cuenta abierta del
    invitado (o la compartida), con `quantity=1`, `unitPrice=0`, `taxAffectation=GRATUITO`,
    `taxRate=0`, `lineTotal=0`, estado `ACEPTADO`, `stockDeductedAt=now`, movimiento
    `InventoryMovement` `VENTA` con motivo `Premio ruleta: [nombre]`, y recalcula la cuenta.
  - Registra `ActivityLog` (`roulette.spin`) y encola en outbox `roulette.spun` con el
    resultado (gane o pierda).
  - Devuelve `{ won, prizeName, orderItemId, segmentIndex }`.

#### Notificación y tiempo real

- Evento `roulette.spun` (`RouletteSpunEvent`): siempre se difunde a la sala de la sesión para
  que todos los celulares de la mesa actualicen el estado.
- Solo si `prizeName` existe: se difunde también a la sala del personal y se envía WebSocket +
  Web Push a los usuarios en turno con permiso `notificaciones.pedidos.recibir` (fallback
  responsables). Título: «Premio de ruleta»; cuerpo:
  «El cliente [alias] de la mesa [N] ganó [prizeName]»; `data.url='/pedidos'`.
- Si pierde no se envía notificación al personal.

#### UI de la ruleta

- En `apps/customer`, al estar un invitado en una sesión abierta se consulta
  `GET /publico/ruleta`. Si `available=true`, se abre automáticamente un modal de ruleta con
  los segmentos de premios y «Sin premio».
- Al pulsar «Girar», se llama al endpoint, se anima una rotación de ~4 s hacia el segmento
  devuelto y se muestra el resultado:
  - Gana: «¡Ganaste [premio]! Ya está agregado a tu cuenta sin costo.»
  - Pierde: «Sin premio. ¡Gracias por participar!»
- El modal no vuelve a mostrarse en la sesión; se cierra con el resultado. Los demás
  dispositivos de la mesa reciben `roulette.spun` y actualizan/cierran su modal.
- El modal es responsive, accesible (botón con foco, texto de resultado con `role="status"`,
  sin depender solo del color) y usa la paleta del local.

## Migración y documentación

- Migración nueva `20261228000000_product_options_roulette` con las tablas y columnas
  anteriores; sin borrar datos existentes. Se aplica con `pnpm db:deploy`.
- Actualizar `docs/permisos.md` (endpoints públicos nuevos, configuración), `docs/estado-proyecto.md`
  y un ADR nuevo (`ADR-041`) resumiendo el modelo de opciones y ruleta.

## Pruebas

- Unitarias/integración API:
  - Validación de opciones: producto con grupo obligatorio/múltiple, opción de otro producto
    rechazada, grupo obligatorio vacío rechazado, selección única con dos opciones rechazada.
  - Precio unitario final = base + adicionales; IGV/volumen sobre precio final; snapshot
    `selectedOptions` en el pedido y visible en la respuesta.
  - Pedido QR con opciones y solicitud de apertura con opciones; Mostrador con opciones;
    dividir/mover conserva opciones.
  - Ruleta deshabilitada responde 409; configuración persiste `rouletteEnabled`/premios y valida
    suma <= 100.
  - Dos giros concurrentes de la misma sesión: solo uno gana/crea spin; el otro responde 409.
  - Giro ganador con probabilidad 100: crea línea gratuita en la cuenta, `Check.total` no
    aumenta, stock baja, movimiento `VENTA`, actividad y evento outbox.
  - Giro perdedor con premio 0 %: no crea `OrderItem`, no encola notificación al personal.
  - `NotificationService` para `roulette.spun`: difunde a sesión; con premio notifica al
    personal; sin premio no notifica.
- Frontend: typecheck/lint; validación manual en navegador con navegador/dispositivo si es
  posible.

## Riesgos y bordes

- Si cambian los grupos/opciones mientras un cliente tiene el carrito abierto, el servidor
  rechaza ids inválidos con `400`; el cliente debe refrescar la carta.
- El premio se agrega como pedido `ACEPTADO` con stock descontado; si el personal lo anula, la
  reversa de stock existente se encarga. Si el producto está inactivo o sin stock al girar, no
  se premia.
- La ruleta depende de `rouletteEnabled` y de que exista al menos un premio activo elegible; si
  no, no se muestra a los clientes.
- El premio es por sesión: al cerrar la mesa y abrir una nueva sesión se puede volver a jugar.
