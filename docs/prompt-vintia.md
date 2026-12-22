# ROL

Actúa como un **arquitecto de software senior y desarrollador full-stack** con experiencia en sistemas de punto de venta (POS), inventario, gestión de caja, sistemas en tiempo real y PWA. Responde y comenta el código **en español**.

---

# PROYECTO

Estoy desarrollando **Vintia**, una aplicación web para la **gestión de licorerías y venta de consumos** (bares, licorerías con mesas). Incluye:

- Control de inventario y compras.
- Apertura y cierre de caja, con registro de ingresos y egresos.
- Gestión de mesas con registro de pedidos por el personal **y por los propios clientes desde su celular mediante QR**.
- Notificaciones en tiempo real al personal que está de turno, con aceptación de pedidos de un solo responsable.
- Control de asistencia y turnos del personal.
- Historial completo e inmutable de todos los movimientos.
- Dashboard con gráficos estadísticos.
- Roles personalizados con árbol de permisos y control de acceso a pantallas.
- Guías paso a paso en el frontend (recorridos, centro de ayuda y asistente de primeros pasos) para que cada usuario sepa qué hacer.

## Supuestos confirmados

- **Un solo local en el MVP, pero habrá más locales en el futuro.** El modelo de datos debe quedar preparado para multi-local desde la Fase 1 (ver "Preparación para multi-local" en el modelo de datos), sin construir la interfaz de múltiples locales todavía.
- País: Perú. Moneda: PEN (sol). Impuesto: IGV 18% (configurable). Zona horaria: `America/Lima`.
- Facturación electrónica: **no en el MVP**, pero el módulo de ventas debe quedar separado para añadirla después.
- Si algo cambia el modelo de datos, **pregúntame antes de continuar**.

---

# STACK TECNOLÓGICO (TypeScript en todo el proyecto)

## Backend
- **Node.js + TypeScript con NestJS**, arquitectura modular (un módulo por área: auth, usuarios, roles, inventario, caja, mesas, pedidos, asistencia, notificaciones, historial, reportes).
- **PostgreSQL** (transacciones ACID y relaciones sólidas para inventario y dinero).
- **Prisma** como ORM, con migraciones y tipado fuerte.
- **WebSockets** (gateway de NestJS) para tiempo real.
- **Web Push** con la librería `web-push` (claves VAPID).
- **EventEmitter2** de NestJS para eventos de dominio.
- Validación con class-validator o Zod.
- Autenticación con JWT (personal) y JWT temporal de sesión de mesa (clientes).
- Caché de permisos por rol (memoria o Redis).
- Rate limiting (`@nestjs/throttler`) en endpoints públicos.

## Frontend
- **React + TypeScript con Vite**.
- **Tailwind CSS + shadcn/ui** para una interfaz de punto de venta limpia y rápida.
- **Recharts** (o Apache ECharts) para gráficos.
- **TanStack Query** para consumir la API y **Zustand** para estado local (por ejemplo, el carrito de un pedido).
- **React Hook Form + Zod** para formularios.
- **React Router** para el enrutamiento.
- **PWA** (vite-plugin-pwa / Workbox) con Service Worker para Web Push y soporte offline básico.
- **driver.js** para guías y recorridos paso a paso (ver Módulo 12).

## Estructura del monorepo
```
vintia/
├─ apps/
│  ├─ api/          # NestJS
│  ├─ admin/        # Panel del personal (React + Vite, PWA)
│  └─ customer/     # App del cliente por QR (React + Vite, mobile-first, PWA, ligera)
├─ packages/
│  └─ shared/       # Tipos, enums, claves de permisos y esquemas Zod compartidos
└─ docker-compose.yml
```
La app del cliente es **independiente** del panel administrativo: es ligera, no requiere login de usuario y solo conoce los endpoints públicos de mesa.

---

# MÓDULO 1: USUARIOS, ROLES Y ÁRBOL DE PERMISOS

No se usan roles fijos. El administrador crea los roles que necesite (cajero, barman, mesero, supervisor de turno, etc.) y les asigna permisos desde una interfaz en forma de **árbol**.

## Estructura
Cada permiso es un nodo con un padre. Las acciones son las hojas. Cada nodo tiene una clave única con formato `modulo.submodulo.accion` (ejemplo: `caja.cierre.ejecutar`).

```prisma
model Permission {
  id       Int          @id @default(autoincrement())
  key      String       @unique
  name     String
  parentId Int?
  parent   Permission?  @relation("Tree", fields: [parentId], references: [id])
  children Permission[] @relation("Tree")
  roles    RolePermission[]
}

model Role {
  id          Int      @id @default(autoincrement())
  name        String   @unique
  isSystem    Boolean  @default(false)
  permissions RolePermission[]
  users       User[]
}

model RolePermission {
  roleId       Int
  permissionId Int
  role         Role       @relation(fields: [roleId], references: [id])
  permission   Permission @relation(fields: [permissionId], references: [id])
  @@id([roleId, permissionId])
}
```

## Reglas de diseño
1. En `RolePermission` se guardan **solo los permisos hoja**. En la interfaz, al marcar un nodo padre se seleccionan todos sus hijos, y el padre se muestra como "parcialmente marcado" si solo hay algunos.
2. El árbol de permisos se **siembra desde el código** (seed). Los permisos los define el desarrollador y los roles los crea el administrador desde la interfaz.
3. El rol **"Administrador" es de sistema** (`isSystem = true`): no se puede editar ni eliminar (nadie debe poder bloquearse a sí mismo).
4. Los permisos del usuario se cachean por rol y la caché se invalida al editar el rol.
5. Cuando se edita un rol, se emite el evento WebSocket `permissions.updated` para que los clientes conectados refresquen sus permisos.

---

# MÓDULO 2: CONTROL DE ACCESO A PANTALLAS Y ACCIONES

**La seguridad real está en el backend. El frontend solo mejora la experiencia de usuario** (oculta lo que el usuario no puede usar). Cualquiera puede llamar a la API directamente, por eso se necesitan ambas capas.

## Backend (obligatorio)
- Decorador `@RequirePermissions('clave.del.permiso')` y un **Guard** de NestJS que compara los permisos requeridos con los del usuario.
- **Cada endpoint** del personal está protegido. Si falta el permiso, responde `403 Forbidden`, aunque la llamada se haga directamente con Postman.
```ts
@Post('cierre')
@RequirePermissions('caja.cierre.ejecutar')
cerrarCaja() { ... }
```
- Si luego se necesitan condiciones finas (por ejemplo, "solo anular pedidos propios"), considerar CASL.

## Frontend
Flujo:
1. El usuario inicia sesión y el backend devuelve el token.
2. El frontend llama a `GET /auth/me`, que devuelve el usuario y su lista de claves de permisos.
3. Los permisos se guardan en Zustand o TanStack Query.
4. El router y el menú consultan esos permisos.
5. Cada llamada a la API vuelve a ser validada por el Guard.

Requisitos:
- **Una sola configuración de rutas** (`routes.config.tsx`) con `path`, `label`, `permission` y `element`, usada por el router **y** por el menú lateral, para que nunca se desincronicen. Convención: cada pantalla exige un permiso `.ver`; las acciones internas (crear, editar, eliminar) tienen sus propios permisos.
- Componente **`ProtectedRoute`**: si está cargando muestra un spinner, si no hay usuario redirige a `/login`, y si falta el permiso redirige a `/403`.
- **Menú lateral filtrado**: solo muestra las rutas a las que el usuario tiene acceso.
- Hook **`usePermissions()`** con `can(permiso)` y componente **`<Can permission="...">`** para ocultar botones y acciones.
- **Redirección tras el login** a la primera ruta que el usuario sí pueda ver (no siempre `/dashboard`).
- **Interceptor de la API**: `401` (token vencido) cierra sesión y vuelve al login; `403` muestra un aviso o redirige a `/403`.
- Refrescar permisos al recibir `permissions.updated` por WebSocket y al volver a enfocar la pestaña.
- Pantalla de gestión de roles con un **árbol de casillas de verificación** (shadcn `Checkbox` + `Collapsible`, o `react-arborist`).
- `React.lazy` por ruta es solo optimización, **no seguridad**. Nunca poner secretos ni lógica sensible en el frontend.

---

# MÓDULO 3: INVENTARIO

- Productos, categorías, proveedores, compras a proveedores, stock y ajustes de stock.
- `Product` incluye `areaId` (área de preparación dinámica: Barra, Cocina u otras creadas por el local), precio de venta, costo, unidad, stock mínimo y estado activo. El personal y los turnos usan un catálogo separado de **áreas de trabajo** (`WorkArea`: Salón, Barra, Cocina, Caja u otras).
- **Cada entrada y salida de stock es un `InventoryMovement` inmutable** (tipos: COMPRA, VENTA, AJUSTE, REVERSA, MERMA). El stock actual se deriva de los movimientos (o se mantiene como saldo en `Product` actualizado siempre dentro de la misma transacción que crea el movimiento).
- **Alertas de stock mínimo** por producto.
- Los ajustes requieren motivo y quedan en el historial.
- Cambios de precio quedan registrados (precio anterior y nuevo).

---

# MÓDULO 4: CAJA

- Apertura y cierre de caja. Para **abrir caja**, el usuario debe tener **asistencia abierta** (Módulo 8).
- Registro de **ingresos y egresos** de dinero (`CashMovement`, inmutables), con concepto y motivo.
- **El cierre debe cuadrar:** monto inicial + ingresos − egresos = monto esperado, comparado con el monto contado. Se registra la diferencia (sobrante o faltante) y quién cerró.
- Los cobros de cuentas (Módulo 6) generan automáticamente un ingreso en la caja abierta, con el medio de pago (efectivo, tarjeta, Yape/Plin, otros).
- **No se pueden registrar ventas, cobros ni movimientos con la caja cerrada.**
- Historial por caja y por turno, ligado al cierre.

---

# MÓDULO 5: MESAS, SESIONES Y CUENTAS

## Mesas y QR
- Cada `Table` tiene un **`qrToken`** largo e impredecible. El QR apunta a `https://<dominio>/m/{qrToken}`. **Nunca se usa solo el número de mesa** (si no, cualquiera podría pedir desde su casa).
- El personal puede generar o regenerar el QR de cada mesa (permiso `mesas.qr.generar`).

## Sesión de mesa
- Un empleado **abre la mesa**, lo que crea una `TableSession` con un **PIN de 4 dígitos**. Sin sesión abierta **no se pueden hacer pedidos**.
- Al cerrar la mesa, **todos los tokens de esa sesión quedan invalidados** (una foto reenviada del QR no sirve).
- El cliente entra escaneando el QR o ingresando el código/PIN de la mesa.
- Los clientes se registran como `Guest` (alias, deviceId) sin crear cuenta y reciben un **JWT temporal limitado a esa sesión**.
- Varios comensales pueden pedir al mismo tiempo en la misma mesa.
- Antes del primer pedido, el cliente acepta una **declaración de mayoría de edad** ("Soy mayor de 18 años"), que se registra en la sesión (`ageConfirmedAt`). La verificación real sigue siendo del personal **al entregar** el producto.

## Cuentas: compartida, separada o mixta
- Los pedidos pertenecen a una cuenta (`Check`), **no directamente a la mesa**.
- `TableSession.accountMode`: `SHARED` (una cuenta para toda la mesa) o `SPLIT` (una cuenta por comensal).
- **Modo mixto:** el personal puede mover ítems entre cuentas (por ejemplo, "este trago lo pago yo"). Cada cuenta se cobra por separado.
- La mesa se cierra cuando todas las cuentas están pagadas o anuladas.
- El modo se elige al abrir la mesa y puede cambiarse mientras no haya cuentas pagadas.

## Estados de mesa
`LIBRE`, `OCUPADA`, `POR_COBRAR`, `CERRADA/INACTIVA`. La vista de mesas muestra el estado de cada ítem y quién lo atiende o entregó.

---

# MÓDULO 6: PEDIDOS (ítems, estados, aceptación y entrega)

## Quién puede crear pedidos
- **El personal** (mesero, cajero) con permiso `mesas.pedidos.registrar`.
- **El cliente**, desde la app del QR (Módulo 7).

## Estados de un ítem (`OrderItem`)
```
PENDIENTE → ACEPTADO → EN_PREPARACION → LISTO (opcional) → ENTREGADO
     └──────────┴────────────┴──────────→ ANULADO
```
`LISTO` se usa cuando barra/cocina y meseros son personas distintas. `ANULADO` es posible desde cualquier estado previo a `ENTREGADO`.

## Aceptación: un solo responsable, sin duplicados
- **Aceptar es atómico.** Se actualiza con la condición `WHERE id = ? AND status = 'PENDIENTE'`. Si no afecta ninguna fila, responder `409 Conflict` con el mensaje "Este pedido ya fue tomado por <empleado>". **Gana el primero que acepta.**
```ts
const res = await prisma.orderItem.updateMany({
  where: { id, status: 'PENDIENTE' },
  data: { status: 'ACEPTADO', acceptedById: userId, acceptedAt: new Date() },
});
if (res.count === 0) throw new ConflictException('Este pedido ya fue tomado por otro empleado');
```
- Al aceptar, **en la misma transacción**: guardar `acceptedById` y `acceptedAt`, **descontar el stock** (con bloqueo de fila) y escribir el registro de historial.
- Se emite `order.item.accepted` (WebSocket + push silencioso) para que el resto del personal quite el pedido de su bandeja o lo vea como "Atiende: <nombre>".
- Acciones adicionales: **Liberar** (vuelve a PENDIENTE y se notifica de nuevo) y **Reasignar** (solo con permiso).
- **Rechazar** un pedido pendiente lo pasa a `ANULADO` con motivo, y el cliente recibe el aviso.

## Entrega (evitar llevar dos veces el mismo producto)
- Marcar `ENTREGADO` registra `deliveredById` y `deliveredAt`.
- Un ítem ya entregado **no admite otra entrega**: el backend lo rechaza.
- Revertir una entrega requiere permiso especial (`mesas.pedidos.revertir_entrega`) y **motivo obligatorio**, y queda en el historial.
- Todos los empleados ven en la mesa el estado de cada ítem (pendiente, "atiende Luis", entregado 19:42).

## Idempotencia
Todas las acciones del personal envían una **clave de idempotencia** (header `Idempotency-Key`), para que dobles toques o reintentos por mala conexión no se ejecuten dos veces. Guardar la clave con el resultado y devolver la misma respuesta ante un reintento.

## Anulaciones y cancelaciones
- El **cliente** solo puede cancelar mientras el ítem esté `PENDIENTE` (ventana configurable, por defecto 2 minutos).
- Después, **solo el personal con permiso `mesas.pedidos.anular`**, con **motivo obligatorio**.
- Si ya se descontó stock, se registra un **movimiento de reversa** (nunca se edita el original) y un registro de historial.

## Precio y dinero
- `unitPrice` se **copia en el ítem** al momento del pedido. Un cambio posterior de precio no altera pedidos ya hechos.
- Los totales siempre se calculan en el servidor.

## Campos clave de `OrderItem`
`id`, `sessionId`, `checkId`, `productId`, `quantity`, `unitPrice`, `notes`, `status`, `createdByGuestId?`, `createdByUserId?`, `acceptedById?`, `acceptedAt?`, `preparedById?`, `readyAt?`, `deliveredById?`, `deliveredAt?`, `cancelledById?`, `cancelledAt?`, `cancelReason?`, `createdAt`, `updatedAt`. Cada ítem tiene una **línea de tiempo propia** (quién y cuándo lo pidió, aceptó, preparó y entregó).

---

# MÓDULO 7: PEDIDOS POR QR (app del cliente)

App `apps/customer`: React + Vite, mobile-first, ligera, PWA.

- Flujo: escanear QR (o ingresar código) → alias → declaración de mayoría de edad → ver carta → armar carrito → pedir → ver estado de sus pedidos → cancelar mientras estén pendientes.
- La carta muestra solo productos activos, con stock disponible y precio vigente.
- **Ajuste por local:** los pedidos de clientes entran directo o **requieren confirmación del personal** (por defecto, requieren confirmación; protege de abusos y bromas).
- El cliente recibe en tiempo real los cambios de estado de sus pedidos (Aceptado, En preparación, Entregado, Anulado) por su propia conexión WebSocket autenticada con el JWT de sesión.
- **No se aceptan pedidos de clientes si:** la caja está cerrada, la sesión de mesa no está abierta, o no hay personal de turno que pueda recibirlos (ver reglas de notificación; mensaje al cliente: "Pronto te atenderemos").

## Seguridad de endpoints públicos
- Rate limiting por dispositivo y por mesa.
- **Validación en servidor de precios, stock, disponibilidad y totales. Nunca confiar en datos del celular.**
- Cada guest solo puede ver y cancelar **sus propios** pedidos (o los de su cuenta en modo compartido, según configuración).
- Concurrencia: transacción con **bloqueo de fila** (`SELECT ... FOR UPDATE`) al descontar stock, para que dos pedidos simultáneos no vendan la misma última unidad.

---

# MÓDULO 8: ASISTENCIA Y TURNOS

Controla **a quién se notifica**: solo recibe avisos el personal que está realmente trabajando.

## Conceptos
- **Turno programado** (`WorkShift`): lo que debería pasar (Ana trabaja hoy de 18:00 a 02:00).
- **Asistencia real** (`Attendance`): lo que pasó (Ana marcó entrada a las 17:58 y aún no marca salida).
- Un empleado está **"de turno"** si tiene una `Attendance` con `status = OPEN` y **no** tiene un descanso abierto (`AttendanceBreak.endAt = null`).
- Modelar la **jornada (`workDate`) como día de negocio**, no como fecha de calendario, porque los turnos pueden cruzar la medianoche.

## Marcación
- Acciones: **iniciar turno, salir a descanso, volver, terminar turno.**
- Combinación **configurable** de métodos de verificación:
  - **QR del local rotativo** (pantalla en el negocio que cambia cada cierto tiempo, el empleado debe estar físicamente ahí).
  - **PIN personal**.
  - **Geolocalización opcional** dentro de un radio del local.
  - **Marcación manual por un supervisor**, con motivo.
- Si se olvida marcar la salida: cerrar automáticamente al terminar el turno programado más una tolerancia y dejar la asistencia en `PENDING_REVIEW` para que un supervisor la revise.
- Al marcar salida o iniciar descanso se **desactivan los avisos de pedidos** de ese usuario, **sin borrar** su `PushSubscription` (al volver no debe reinstalar nada).

## Modelo
```prisma
enum AttendanceStatus { OPEN CLOSED PENDING_REVIEW }
enum ClockMethod { APP QR MANUAL AUTO }

model WorkShift {
  id        Int      @id @default(autoincrement())
  userId    Int
  workDate  DateTime @db.Date
  startTime String            // "18:00"
  endTime   String            // "02:00" (puede cruzar medianoche)
  workArea  WorkArea?
  user      User     @relation(fields: [userId], references: [id])
  @@index([userId, workDate])
}

model Attendance {
  id            Int              @id @default(autoincrement())
  userId        Int
  shiftId       Int?
  workDate      DateTime         @db.Date
  clockInAt     DateTime
  clockOutAt    DateTime?
  status        AttendanceStatus @default(OPEN)
  inMethod      ClockMethod
  outMethod     ClockMethod?
  correctedById Int?
  note          String?
  breaks        AttendanceBreak[]
  user          User             @relation(fields: [userId], references: [id])
  @@index([userId, status])
  @@index([workDate])
}

model AttendanceBreak {
  id           Int        @id @default(autoincrement())
  attendanceId Int
  startAt      DateTime
  endAt        DateTime?
  attendance   Attendance @relation(fields: [attendanceId], references: [id])
}
```

## Pantallas y reportes
- **Mi asistencia:** marcar entrada, descanso y salida, y ver su historial.
- **Quién está de turno ahora:** vista en vivo para supervisores, con estado "en descanso".
- **Programación de turnos:** calendario semanal.
- **Reporte de asistencia:** horas trabajadas, tardanzas, faltas y marcaciones pendientes de revisión, con exportación a Excel/CSV.
- Las correcciones requieren permiso y motivo, y quedan en `ActivityLog`.
- Todos los eventos (entrada, salida, descanso, corrección, cierre automático) se registran en `ActivityLog`.

---

# MÓDULO 9: NOTIFICACIONES AL PERSONAL

## Plataforma
- El panel del personal es una **PWA instalable** (no APK por ahora). Todo el código debe mantenerse **portable** para poder empaquetarlo luego con **Capacitor** (APK + FCM) si las pruebas reales muestran que Web Push no es lo bastante confiable.
- Crear un **`NotificationService` con canales intercambiables** (WebSocket, Web Push y FCM a futuro). Los módulos de negocio solo piden "notificar esto a estos usuarios" y **no conocen el canal**.
- Barra y cocina pueden usar un **monitor fijo** (tablet o pantalla) con el panel abierto y **Wake Lock** activo.

## Canales
| Canal | Cuándo funciona | Uso |
|---|---|---|
| **WebSocket** | App abierta | Bandeja en vivo, sonido, contador de pendientes |
| **Web Push (VAPID, `web-push`)** | App cerrada o en segundo plano | Aviso al celular |

- Tabla `PushSubscription` (userId, deviceId, endpoint, keys, createdAt, lastUsedAt). **Eliminar suscripciones inválidas** (respuestas 410/404).
- Texto de la notificación: mesa, producto y cantidad (ej.: "Mesa 5: 2 × Cerveza Cusqueña"). Al tocarla se abre la **bandeja de pedidos pendientes**.
- Incluir una **pantalla de ayuda para iOS**: las notificaciones solo funcionan con la PWA instalada en la pantalla de inicio (iOS 16.4 o superior).

## A quién se notifica (reglas)
Al crearse un pedido, notificar **solo** a los usuarios que cumplan **todo** lo siguiente:
1. Tienen **asistencia abierta** y no están en descanso.
2. Tienen el permiso **`notificaciones.pedidos.recibir`**.
3. Pertenecen al **área de preparación** del producto: su **área de trabajo** (o la del turno abierto) coincide por nombre con esa área.
4. Si hay mesas o zonas asignadas por mesero, notificar al mesero asignado de esa mesa (más el área para preparar). Si no hay asignación, notificar a todo el personal de turno de ese rol.

Casos especiales:
- Si **nadie** cumple las condiciones, notificar a un supervisor o administrador. Ajuste por local: bloquear los pedidos por QR con el mensaje "Pronto te atenderemos".
- **Escalamiento:** si un ítem sigue `PENDIENTE` pasado un tiempo configurable, reenviar el aviso entre el personal de turno y, si persiste, notificar a un supervisor.

## Eventos en tiempo real
`order.item.created`, `order.item.accepted`, `order.item.released`, `order.item.ready`, `order.item.delivered`, `order.item.cancelled`, `table.session.opened`, `table.session.closed`, `permissions.updated`. El evento de creación incluye: mesa, producto, cantidad, notas, quién lo pidió y área. Salas (rooms) por área (`branch:{branchId}:area:{areaId}`) y por sesión de mesa.

## Panel del personal
Sonido, contador de pendientes y bandeja de pedidos nuevos con acciones **Aceptar / Rechazar**. Vista de cada mesa con el estado de cada ítem y su responsable.

---

# MÓDULO 10: HISTORIAL DE MOVIMIENTOS (ActivityLog)

Dos capas:
1. **Tablas de dominio inmutables** (movimientos de inventario y de caja).
2. **`ActivityLog` unificado, solo de inserción**: línea de tiempo de todo lo que ocurre.

```prisma
enum ActorType { USER GUEST SYSTEM }

model ActivityLog {
  id             BigInt    @id @default(autoincrement())
  occurredAt     DateTime  @default(now())   // hora del servidor, nunca del celular
  actorType      ActorType
  actorId        String?
  actorName      String                       // copia del nombre al momento
  action         String                       // "order.item.delivered"
  entityType     String                       // "OrderItem", "CashRegister", "Product"...
  entityId       String
  tableId        Int?
  sessionId      Int?
  cashRegisterId Int?
  metadata       Json?                        // antes/después, motivo, montos
  ip             String?
  deviceInfo     String?

  @@index([occurredAt])
  @@index([sessionId])
  @@index([tableId, occurredAt])
  @@index([cashRegisterId, occurredAt])
  @@index([actorId, occurredAt])
  @@index([action])
}
```

## Reglas
- **Sin UPDATE ni DELETE.** Revocar esos permisos al usuario de la aplicación sobre esa tabla, o usar un trigger que lo impida.
- Guardar **copia del nombre del actor** y de datos clave, para que el historial siga siendo legible aunque el usuario o el producto cambien después.
- Los servicios emiten **eventos de dominio** (`EventEmitter2`) y un listener los persiste. Para **operaciones críticas** (caja, anulaciones, ajustes de stock, aceptación y entrega de pedidos) el registro se escribe **dentro de la misma transacción** que el cambio: nunca debe existir un cambio sin su huella.
- Si crece mucho, particionar por mes en PostgreSQL.

## Eventos a registrar
| Área | Eventos |
|---|---|
| **Mesas y clientes** | Apertura y cierre de mesa, comensal que se une, pedido creado o cancelado por el cliente, cambio de modo de cuenta, ítems movidos entre cuentas |
| **Empleados** | Pedido aceptado, liberado, reasignado, preparado, entregado, anulado (con motivo), entrega revertida |
| **Caja** | Apertura, cierre (esperado vs contado), ingresos, egresos, cuentas cobradas, diferencias |
| **Inventario** | Compras, ajustes, reversas, creación o edición de productos, cambios de precio |
| **Asistencia** | Entrada, salida, descanso, corrección, cierre automático |
| **Seguridad** | Login, intentos fallidos, cambios en roles y permisos, usuarios desactivados |

## Pantallas
- **Historial general** con filtros (fecha, usuario, tipo de evento, mesa, caja) y búsqueda.
- **Línea de tiempo por mesa o sesión:** todo lo ocurrido desde que se abrió hasta que se cerró.
- **Historial por caja o turno.**
- **Exportación** a Excel/CSV.
- Permisos: `historial.ver` (todo), `historial.ver_propio` (solo lo propio) y `historial.exportar`.

---

# MÓDULO 11: DASHBOARD

Gráficos estadísticos (permiso `dashboard.estadisticas.ver`):
- Productos más vendidos.
- Compras por periodo.
- Ventas por periodo (día, semana, mes), por hora y por mesa.
- Ingresos vs egresos.
- Alertas de stock mínimo.
- Ticket promedio, pedidos anulados y tiempo promedio de atención (pedido → aceptado → entregado).
- Filtros por rango de fechas.
- Las consultas pesadas se resuelven con agregaciones en SQL (no cargando datos en memoria) y se cachean cuando convenga.

---

# MÓDULO 12: GUÍAS Y AYUDA PASO A PASO EN EL FRONTEND

Objetivo: que cualquier persona (administrador, cajero, mesero, barman o cliente) sepa **qué hacer en cada pantalla y en qué orden**, sin necesitar capacitación presencial. Aplica al panel del personal (`apps/admin`) y a la app del cliente (`apps/customer`).

## Librería y principios
- Usar **`driver.js`** (ligera, sin dependencias, funciona bien en móvil) para los recorridos guiados. Alternativa aceptable: `react-joyride`.
- **La guía solo señala, nunca ejecuta acciones reales ni crea datos.** El usuario hace cada paso por sí mismo.
- **Siempre se puede omitir, pausar o repetir.** Nunca bloquear la pantalla de forma permanente.
- Los textos son cortos, en español claro y orientados a la acción ("Cuenta el efectivo con el que empiezas e ingrésalo aquí"). Máximo 5 a 7 pasos por guía; si hace falta más, dividir en varias guías.
- Accesibles: navegación por teclado, `aria-label` y sin depender solo del color.
- En móvil, tooltips que no tapen el elemento señalado y botones grandes ("Siguiente", "Omitir").

## Cómo se definen las guías
- Los elementos se señalan con atributos **`data-tour="nombre"`**, no con clases CSS ni IDs de estilo, para que rediseñar la interfaz no rompa las guías.
- Un único archivo de registro `guides.config.ts` (igual que `routes.config.tsx`), con textos separados del código para poder editarlos fácilmente:
```ts
export const guides: GuideDefinition[] = [
  {
    id: 'caja-apertura',
    version: 1,                          // al subir la versión, la guía vuelve a mostrarse
    route: '/caja',
    permission: 'caja.apertura.ejecutar',
    steps: [
      { target: '[data-tour="caja-monto-inicial"]', title: 'Monto inicial',
        body: 'Cuenta el efectivo con el que empiezas e ingrésalo aquí.' },
      { target: '[data-tour="caja-abrir"]', title: 'Abrir caja',
        body: 'Al confirmar, ya podrás registrar cobros y movimientos.' },
    ],
  },
];
```
- **Las guías respetan permisos:** un usuario solo ve guías de pantallas y acciones a las que tiene acceso (se reutilizan las mismas claves de permisos). Los pasos de una guía también se filtran si alguno apunta a una acción que el usuario no puede hacer.
- Si el elemento señalado no existe (por ejemplo, la lista está vacía), el paso se omite sin romper la guía.

## Cuándo aparecen
1. **Primera visita a cada pantalla:** se ofrece la guía automáticamente ("¿Quieres un recorrido rápido?"), con opciones "Empezar" y "Ahora no".
2. **Botón de ayuda "?" fijo en el encabezado:** "Ver guía de esta pantalla" y acceso al Centro de ayuda.
3. **Centro de ayuda:** lista de todas las guías disponibles para ese usuario (según sus permisos), con estado (pendiente, completada) y opción de repetirlas.
4. **Estados vacíos con pasos:** cuando una lista no tiene datos, mostrar qué hacer, por ejemplo "Aún no hay productos. Paso 1: crea una categoría. Paso 2: agrega tu primer producto", con botones directos.
5. **Prerrequisitos explicados:** si una acción no se puede hacer, explicar por qué y ofrecer el camino. Ejemplos: "No puedes cobrar porque la caja está cerrada. [Abrir caja]", "Para abrir caja, primero marca tu asistencia. [Iniciar turno]".
6. **Ayuda en campos complejos:** iconos de ayuda con una explicación breve (por ejemplo, "monto esperado" vs "monto contado" en el cierre de caja, o "cuenta compartida" vs "separada").

## Persistencia del progreso
- Personal: tabla `UserGuideProgress` (por usuario y guía), para que el avance se mantenga entre dispositivos.
- Clientes (sin cuenta): `localStorage` del dispositivo.
- Si se sube la `version` de una guía, vuelve a ofrecerse.
- Ajuste en la configuración del local para **activar o desactivar** las guías automáticas, y opción para cada usuario de "No mostrar guías automáticas".
```prisma
enum GuideStatus { COMPLETED SKIPPED }

model UserGuideProgress {
  userId    Int
  guideId   String
  version   Int
  status    GuideStatus
  updatedAt DateTime @updatedAt
  user      User @relation(fields: [userId], references: [id])
  @@id([userId, guideId])
}
```

## Asistente de primeros pasos (para el administrador)
Una **lista de verificación** que aparece al iniciar la primera vez y se mantiene visible hasta completarse. **El progreso se calcula con datos reales** (no con casillas manuales):
1. Configurar el local (nombre, IGV, ajustes básicos).
2. Crear categorías y productos (con stock inicial y stock mínimo).
3. Crear las mesas y **generar/imprimir sus QR**.
4. Crear roles con su árbol de permisos.
5. Crear usuarios y asignarles rol.
6. Programar turnos del personal.
7. Marcar asistencia y **abrir la primera caja**.
8. Hacer un pedido de prueba (abrir mesa → pedir → aceptar → entregar → cobrar).

## Guías incluidas (cada una debe existir antes de dar por terminado su módulo)
| Guía | Para quién | Pasos principales |
|---|---|---|
| Primeros pasos del local | Administrador | Lista de verificación de arriba |
| Roles y permisos | Administrador | Crear rol → marcar el árbol (padres e hijos) → guardar → asignarlo a un usuario |
| Inventario | Quien gestiona stock | Crear categoría → crear producto (área BARRA/COCINA) → definir stock mínimo → registrar una compra |
| Marcar asistencia | Todo el personal | Iniciar turno (QR/PIN) → salir a descanso → volver → terminar turno. Explicar que **solo se reciben avisos estando de turno** |
| Instalar la app y activar avisos | Todo el personal | Instalar la PWA → permitir notificaciones → probar. Versiones separadas para Android y iPhone (iOS 16.4+, PWA en pantalla de inicio) |
| Abrir caja | Cajero | Tener asistencia abierta → ingresar monto inicial → abrir |
| Abrir mesa y tomar pedido | Mesero / cajero | Elegir mesa → abrir sesión (modo de cuenta) → mostrar QR y PIN al cliente o registrar el pedido uno mismo |
| Atender pedidos | Barra / cocina / meseros | Bandeja de pendientes → **Aceptar** (el primero se queda con el pedido) → En preparación → Listo → **Entregar**. Explicar **Liberar** y **Rechazar** |
| Cuentas y cobro | Cajero / mesero | Ver cuenta → dividir o mover ítems entre cuentas → elegir medio de pago → cobrar → cerrar mesa |
| Cerrar caja | Cajero | Registrar egresos pendientes → contar efectivo → ingresar monto contado → revisar diferencia → cerrar |
| Historial | Supervisor / administrador | Usar filtros → abrir la línea de tiempo de una mesa → exportar |
| Dashboard | Administrador | Elegir rango de fechas → leer cada gráfico → exportar |

## Guía del cliente (app por QR)
Mínima y rápida, para no estorbar el pedido:
1. Mensaje inicial de 3 a 4 pantallas máximo: escanear → tu nombre/alias y declaración de mayoría de edad → elige productos → pide.
2. Ayuda breve sobre **cuentas compartidas vs separadas** y sobre la posibilidad de cancelar mientras el pedido siga pendiente.
3. Cada estado del pedido se explica con texto claro: **Pendiente** ("esperando que el personal lo acepte"), **Aceptado**, **En preparación**, **Entregado**, **Anulado** (con el motivo).
4. Mensajes de error claros: mesa no abierta ("Pide al personal que abra tu mesa"), caja cerrada, producto agotado, "Pronto te atenderemos".

## Criterio de terminado
**Ninguna pantalla se considera terminada sin:** su guía registrada en `guides.config.ts`, sus atributos `data-tour`, su estado vacío con pasos y los mensajes de prerrequisito de sus acciones.

---

# ÁRBOL DE PERMISOS INICIAL (consolidado)

```
Dashboard
 └─ dashboard.estadisticas.ver
Inventario
 ├─ Productos:      inventario.productos.{ver, crear, editar, eliminar}
 ├─ Categorías:     inventario.categorias.{ver, gestionar}
 ├─ Proveedores:    inventario.proveedores.{ver, gestionar}
 ├─ Compras:        inventario.compras.{ver, crear, anular}
 └─ Stock:          inventario.stock.ver, inventario.ajustes.{ver, crear}
Caja
 ├─ caja.apertura.ejecutar
 ├─ caja.cierre.ejecutar
 └─ Movimientos:    caja.movimientos.{ver, crear}
Mesas
 ├─ mesas.ver, mesas.gestionar
 ├─ Sesiones:       mesas.sesiones.{abrir, cerrar}
 ├─ QR:             mesas.qr.generar
 ├─ Pedidos:        mesas.pedidos.{registrar, confirmar, aceptar, liberar, reasignar,
 │                                 entregar, revertir_entrega, anular}
 └─ Cuentas:        mesas.cuentas.{dividir, mover_items, cobrar}
Notificaciones
 └─ notificaciones.pedidos.recibir        (el área de trabajo, que coincide por nombre con el área de preparación, sale del usuario o turno)
Asistencia y turnos
 ├─ asistencia.{marcar, ver_propia, ver_todos, corregir, exportar}
 └─ turnos.gestionar
Historial
 └─ historial.{ver, ver_propio, exportar}
Usuarios y roles
 ├─ usuarios.{ver, crear, editar, desactivar}
 └─ roles.{ver, crear, editar, eliminar}
Configuración
 └─ configuracion.local.editar
```

**Configuración del local (ajustable):** confirmación de pedidos de clientes (sí/no), ventana de cancelación del cliente, tiempo de escalamiento de pedidos pendientes, tolerancia de cierre automático de asistencia, métodos de marcación activos, radio de geolocalización, bloqueo de pedidos QR si no hay personal, guías automáticas activadas o no.

---

# MODELO DE DATOS (entidades mínimas para la Fase 1)

Diseña el esquema Prisma completo con **todas** estas entidades desde el inicio (aunque algunas funciones se implementen después, el modelo debe soportarlas):

- **Acceso:** `User`, `Role`, `Permission`, `RolePermission`.
- **Inventario:** `Category`, `Area` (área de preparación), `Product` (con `areaId`), `Supplier`, `Purchase`, `PurchaseItem`, `InventoryMovement`.
- **Caja:** `CashRegister` (apertura/cierre, montos esperado y contado, diferencia), `CashMovement`, `Payment` (medio de pago).
- **Mesas:** `Table` (con `qrToken`), `TableSession` (PIN, `accountMode`, `ageConfirmedAt`, `openedById`, `closedAt`), `Guest`, `Check`, `OrderItem`.
- **Asistencia:** `WorkShift` (con `workAreaId`), `WorkArea` (área de trabajo del personal), `Attendance`, `AttendanceBreak`.
- **Notificaciones:** `PushSubscription`.
- **Transversales:** `ActivityLog`, `IdempotencyKey`, `LocalSettings`, `UserGuideProgress`.

Todos los montos con `Decimal` (nunca `Float`). Fechas en UTC y visualización en `America/Lima`.

## Preparación para multi-local (sin implementarlo en el MVP)

Habrá más locales en el futuro, así que el modelo se diseña ahora para no tener que reescribirlo después:

- Entidad **`Branch`** (id, name, address, timezone, isActive) con **un solo registro sembrado** ("Local principal").
- **`branchId` obligatorio** en las tablas propias de cada local: `Table`, `CashRegister`, `CashMovement`, `Payment`, `Purchase`, `WorkShift`, `Attendance`, `InventoryMovement` y la configuración del local (`LocalSettings` pasa a ser **por `branchId`**). En `ActivityLog` y `TableSession`, `branchId` también va presente para poder filtrar.
- **Catálogo compartido:** `Product`, `Category` y `Supplier` son globales. El **stock es por local** en una tabla `StockLevel` (productId, branchId, quantity, minStock), que reemplaza al saldo dentro de `Product`. Las alertas de stock mínimo se calculan por local.
- **Usuarios:** relación `UserBranch` (un usuario puede trabajar en uno o varios locales). En el MVP los permisos son globales por rol; dejar abierta la posibilidad de roles por local más adelante.
- **Contexto de local:** todas las consultas y servicios reciben el local actual (`BranchContext`, tomado del usuario o token). En el MVP es siempre el local principal, pero **ningún endpoint ni consulta debe asumir que existe un único local**.
- El `qrToken` de mesa y el PIN de sesión se acotan al local de la mesa.
- **No construir** selector de local, reportes consolidados ni traslados entre locales en el MVP; solo dejar el modelo listo.

---

# REGLAS DE NEGOCIO CRÍTICAS

1. **Transacciones de base de datos.** Aceptar un pedido descuenta stock de forma atómica; cobrar una cuenta registra el ingreso en caja y cierra la cuenta de forma atómica (todo o nada).
2. **Registrar movimientos, no solo saldos.** Cada entrada y salida de inventario y de dinero es un registro **inmutable**. Nunca se edita un movimiento; se corrige con otro movimiento de ajuste o reversa. Así el cierre de caja y las auditorías siempre cuadran.
3. **No se pueden registrar ventas, cobros ni movimientos con la caja cerrada.**
4. **Alertas de stock mínimo** por producto.
5. **Auditoría total:** todas las operaciones sensibles (anulaciones, ajustes de stock, cierres de caja, correcciones de asistencia, cambios de permisos) quedan en el historial (quién, cuándo, qué, con motivo).
6. **Un pedido, un responsable:** aceptación atómica y entrega única, con idempotencia en todas las acciones.
7. **Solo se notifica al personal en turno** (asistencia abierta, sin descanso, con permiso y del área correcta).
8. **El servidor es la fuente de verdad** de precios, stock, totales y horas. Nunca se confía en lo que envía el celular.
9. Mantener el **módulo de ventas separado** para poder añadir facturación electrónica más adelante.
10. **Venta de alcohol:** declaración de mayoría de edad del cliente registrada en la sesión; el personal verifica al entregar.

---

# SEGURIDAD

- Contraseñas con hash (argon2 o bcrypt), política de intentos fallidos y bloqueo temporal.
- JWT de acceso de corta duración + refresh token; el JWT del cliente es de sesión de mesa y se invalida al cerrar la mesa.
- Rate limiting en endpoints públicos, CORS restringido, `helmet`, validación estricta de DTOs.
- Variables sensibles (claves VAPID, JWT secrets, base de datos) solo en `.env`, nunca en el repositorio.
- Nunca poner secretos ni lógica de negocio sensible en el frontend.

---

# FORMA DE TRABAJO (POR FASES)

**No generes todo de una vez.** Trabaja por fases y **espera mi confirmación entre ellas**. Antes de cada fase, resume qué vas a hacer; al terminar, indica qué falta y cómo probarlo.

1. **Fase 1: Base y modelo de datos.** Estructura de carpetas del monorepo y modelo **completo** en Prisma con todas las entidades listadas arriba (incluyendo mesas, sesiones, cuentas, QR, asistencia, push, historial e idempotencia). Configuración inicial (docker-compose con PostgreSQL, `.env.example`, `strict: true`).
2. **Fase 2: Árbol de permisos.** Árbol inicial completo, con la correspondencia de cada permiso con las rutas del frontend y los endpoints del backend, más el seed (incluye rol Administrador de sistema y usuario inicial).
3. **Fase 3: Backend núcleo.** Auth, módulo de roles y permisos (Guard + decorador + caché + evento `permissions.updated`), `ActivityLog` con listener de eventos de dominio, `IdempotencyKey`, y luego **asistencia y turnos** (antes de mesas y pedidos, porque las notificaciones dependen de saber quién está de turno).
4. **Fase 4: Backend de negocio, módulo por módulo.** Inventario → Caja → Mesas, sesiones y cuentas → Pedidos (estados, aceptación atómica, entrega, anulaciones, reversas). **Cada módulo nace escribiendo en el historial**, no se agrega después.
5. **Fase 5: Frontend del panel.** Layout, login, `ProtectedRoute`, menú filtrado, pantalla de roles con árbol, asistencia, y las pantallas de cada módulo (inventario, caja, mesas y pedidos, historial). **Incluye la infraestructura de guías (Módulo 12):** registro `guides.config.ts`, botón "?", Centro de ayuda, asistente de primeros pasos, estados vacíos con pasos y la guía de cada pantalla.
6. **Fase 6: Tiempo real y notificaciones.** Gateway WebSocket, `NotificationService` con canales intercambiables, Web Push (VAPID), reglas de destinatarios por asistencia, escalamiento, bandeja con sonido y contador, pantalla de ayuda iOS, monitor fijo con Wake Lock.
7. **Fase 7: App del cliente por QR.** `apps/customer`, sesión de mesa, carta, carrito, pedidos, cancelación, estados en vivo, rate limiting y validaciones públicas, más la **guía del cliente** y los mensajes claros de cada estado y error.
8. **Fase 8: Dashboard y cierre.** Gráficos, exportaciones a Excel/CSV, pruebas (unitarias de reglas críticas, e2e de flujos: abrir mesa → pedir → aceptar → entregar → cobrar → cerrar caja; prueba de concurrencia de aceptación y de última unidad de stock), y revisión de seguridad.

---

# ESTÁNDARES DE CÓDIGO

- TypeScript estricto (`strict: true`), **sin `any`**.
- Tipos, enums, claves de permisos y esquemas Zod compartidos en `packages/shared`.
- Código limpio, nombres descriptivos y comentarios en español donde aporten.
- DTOs validados en cada endpoint.
- Manejo de errores consistente con códigos HTTP correctos (`400`, `401`, `403`, `404`, `409`, `422`).
- Pruebas para las reglas críticas (caja, stock, aceptación atómica, idempotencia, permisos).
- Commits pequeños y descriptivos.
- **Ninguna pantalla del frontend está terminada sin su guía** (`guides.config.ts`), atributos `data-tour`, estado vacío con pasos y mensajes de prerrequisito (ver Módulo 12).
- Textos de interfaz y de las guías en español (Perú), claros y orientados a la acción, separados del código.

---

# EMPIEZA

Los supuestos ya están confirmados (un solo local en el MVP con modelo preparado para multi-local, PEN, IGV 18%, `America/Lima`, sin facturación electrónica en el MVP). Procede directamente con la **Fase 1** y espera mi confirmación. Pregúntame solo si algo cambia el modelo de datos.
