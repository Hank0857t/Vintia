# Pendientes funcionales (evaluar antes de implementar)

Lista viva de ideas solicitadas por el negocio. Las secciones 1 a 3 siguen sin implementar y
cada una requiere decision de alcance, cambios de modelo/migracion y pruebas antes de tocar
codigo; lo ya implementado se indica al inicio y en la seccion de extras.

Implementado el 2026-12-26:
- Precios de consumo en local vs para llevar y venta de mostrador con cobro inmediato
  (ADR-032).
- Descuentos manuales por producto, cantidad y cuenta en cuentas de mesa (ADR-033).
- Mejoras opcionales: volumen automatico, vuelto, anulacion de Mostrador, ticket y
  cantidades fraccionarias (ADR-034).
- Fiados / deudores MVP (ADR-035).

Implementado el 2026-12-27:
- Fiados / deudores MVP (ADR-035): clientes con DNI/RUC/contacto/limite de credito, fiar
  cuenta de mesa o venta de Mostrador, deuda por cliente con abonos parciales en caja,
  anulacion de venta fiada sin abonos, permisos `fiados.*`, ruta `/fiados` y auditoria.
  Sin consulta externa Reniec/RUC ni vencimiento automatico.
- Devolucion parcial de Mostrador (`POST /api/mostrador/ventas/:id/devolver`), anulacion
  con reembolso neto, conciliacion por medio de pago (`PaymentRefund`, `byPaymentMethod`
  neto, efectivo esperado solo afectado por reembolsos de pagos en efectivo), descuentos por
  volumen configurables por presentacion y permisos demo del rol `Cajero`
  (`mostrador.vender`, `mostrador.anular`, `descuentos.aplicar`). Ver ADR-036.
- Mejoras tecnicas/UX (ADR-037): vista previa del descuento por volumen en la carta publica,
  guias de `/mostrador`, `/fiados` y `/perfil`, indice unico parcial de caja abierta por local,
  outbox de eventos de dominio, Redis opcional para rate limit/cache/intentos/cron/Socket.IO,
  limite de login repetible y tests de integracion incluidos en `tsc`.
- Imagenes (ADR-038): limite de cuerpo JSON `8mb`/`12MB` en Caddy (imagenes hasta 5 MB), normalizacion con
  `sharp` (producto 800x800, logo 512x512, avatar 512x512) y recorte interactivo con
  `react-easy-crop` en el panel.

## 1. Fiados / deudores (implementado 2026-12-27, ADR-039)

Implementado segun `docs/superpowers/specs/2026-12-27-fiados-posteriores-design.md`:
- Consulta DNI/RUC con Apisperu (`APISPERU_TOKEN`; cache 24 h; fallback manual si no hay
  token o el proveedor falla).
- Vencimiento con avisos unicos `PROXIMA`/`VENCIDA` por outbox + notificacion, filtros en
  `/fiados` y bloqueo configurable de nuevos fiados con deuda vencida.
- Devolucion parcial de ventas fiadas con abonos, limite al saldo fiado y reembolso del
  excedente en caja por el mismo medio (FIFO inverso).
- Reparto de cuenta compartida en subcuentas fiadas por comensal (`Check.parentCheckId`).

Pendiente para el negocio: definir consentimiento/aviso de privacidad de la consulta
Reniec/RUC, validar el token real de Apisperu en produccion y probar el reparto con
comensales reales del QR en dispositivo fisico.

## 2. Boletas y facturas electronicas (implementado 2026-12-27, ADR-040)

Implementado con Apisperu Facturacion (`POST /invoice/send`, `/invoice/status`,
`/invoice/pdf`, token de empresa o login), boleta consumidor final/factura con RUC,
bandeja `/comprobantes` por dia/semana/mes con filtro por producto, correlativo atomico,
reintentos y descarte de rechazados, y ticket interno 58/80 mm con autoimpresion.

Queda para una siguiente fase:
- Notas de credito/debito y comunicacion de bajas SUNAT (hoy anular/devolver con
  comprobante vigente responde `409`).
- Impresion silenciosa ESC/POS (la actual usa el dialogo del navegador salvo
  `--kiosk-printing`), formato A4 del comprobante y pruebas con credenciales reales de
  Apisperu beta/produccion.
- Multi-local con RUC distinto (una cuenta Apisperu por despliegue en esta fase).

## 3. Pagos con tarjeta, Yape y Plin

- Hoy el cobro registra `PaymentMethod` (`EFECTIVO`, `TARJETA`, `YAPE_PLIN`, `OTRO`) solo como
  medio informativo, sin integracion con pasarela ni verificacion automatica.
- Para tarjeta: evaluar POS fisico o pasarela en linea (Niubiz, Izipay, Mercado Pago, etc.) y
  si el cajero ingresa el voucher/referencia. Para Yape/Plin: evaluar QR de cobro dinamico o
  API de comercios o conciliacion manual por codigo/referencia.
- Requiere definir comisiones, conciliacion de caja por medio de pago (ya existe
  `byPaymentMethod`), webhooks/idempotencia de confirmacion, devoluciones y estado de la cuenta
  pendiente hasta confirmar el pago.

## Extras tecnicos/funcionales sugeridos

Implementado el 2026-12-27 (ADR-036):
- Devolucion parcial de ventas de Mostrador por producto/cantidad con ticket actualizado,
  anulacion del saldo restante y conciliacion por medio de pago en caja/dashboard.
- Descuento automatico por volumen propio en presentaciones (ej. Six Pack) con fallback al
  descuento del producto por unidades base.
- Permisos demo de Mostrador y descuentos asignados al rol existente `Cajero`.

Implementado el 2026-12-26 (ADR-034):
- Descuentos automaticos por volumen configurados en Productos (`volumeDiscountMinQuantity`
  y `volumeDiscountPercent`, sobre unidades base y sin descuento manual en la linea).
- Anulacion/devolucion de ventas de mostrador (`POST /api/mostrador/ventas/:id/anular`,
  permiso `mostrador.anular`, devuelve stock y registra egreso en caja).
- Vuelto en efectivo en Mostrador y cobro de cuentas (`cashReceived`/`changeAmount` en
  `Payment`, visible en el ticket y el detalle de cobros).
- Ticket imprimible de Mostrador (80 mm, con marca local, items, descuentos y vuelto).
- Cantidades fraccionarias (hasta 3 decimales) en pedidos, division/movimiento y descuentos.

Pendiente:
- Despliegue real en VPS (dominio/accesos) y validacion en dispositivo fisico PWA/Web Push.
