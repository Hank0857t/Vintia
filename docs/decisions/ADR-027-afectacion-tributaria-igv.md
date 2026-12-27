# ADR-027: Afectación tributaria del IGV y precio final del producto

## Status

Accepted

## Date

2026-12-26

## Context

Vintia solo calculaba IGV con un porcentaje por producto (`taxRate`) sin distinguir operaciones
gravadas, exoneradas o inafectas. El negocio opera en San Martín acogido a la exoneración de IGV
de la Amazonía (Ley N.° 27037, Ley de Promoción de la Inversión en la Amazonía) y necesita que
sus productos sean **Exonerados**: el precio que registra
es el precio final y no se le agrega IGV. También se requiere soporte futuro para Inafecto,
Exportación y Gratuito/cortesía.

## Decision

- Enum `TaxAffectation` (`GRAVADO`, `EXONERADO`, `INAFECTO`, `EXPORTACION`, `GRATUITO`) y
  migración `20261226000001_tax_affectation`:
  - `LocalSettings.defaultTaxAffectation` (predeterminado `EXONERADO`).
  - `Product.taxAffectation` (`EXONERADO` para los productos existentes, `taxRate = 0`).
  - `OrderItem.taxAffectation` (snapshot del pedido; los históricos quedan `GRAVADO`).
- Solo `GRAVADO` calcula IGV (`taxRate` representa la tasa total IGV + IPM, con `priceIncludesIgv`).
  `EXONERADO`, `INAFECTO` y `EXPORTACION` usan `salePrice` como precio final:
  `taxableBase = lineTotal`, `igvAmount = 0`. `GRATUITO` fuerza `salePrice = 0` y línea en cero.
- El panel permite configurar la afectación por defecto y por producto; Configuración avisa y
  oculta la tasa cuando la afectación no es gravada. La app del cliente sigue mostrando el precio
  final sin desglose de IGV.
- La carta pública expone `taxAffectation`; las respuestas de pedidos exponen el snapshot.
  Queda preparado el mapeo futuro a SUNAT catálogo 07 al implementar facturación electrónica.

## Consequences

- Migrar los productos existentes a Exonerado no requiere cambiar sus precios; los pedidos
  históricos conservan su snapshot y sus importes.
- Cambiar la afectación de un producto no altera pedidos pasados; si se cambia de Exonerado a
  Gravado, la tasa vuelve a la configurada en el local o a la ingresada.
- `Gratuito` a nivel de producto significa un producto siempre sin cobro. Si se requiere regalar
  ocasionalmente un producto normal, deberá agregarse una acción de cortesía a nivel de pedido.
- La exactitud legal de la exoneración (Ley N.° 27037) y las leyendas de futuros comprobantes son
  responsabilidad del negocio y su asesor tributario.
