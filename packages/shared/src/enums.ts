/**
 * Enums compartidos entre API, panel del personal y app del cliente.
 * Deben mantenerse alineados con los enums de `apps/api/prisma/schema.prisma`.
 */

export const AttendanceStatus = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  PENDING_REVIEW: 'PENDING_REVIEW',
} as const;
export type AttendanceStatus = (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

export const ClockMethod = {
  APP: 'APP',
  QR: 'QR',
  MANUAL: 'MANUAL',
  AUTO: 'AUTO',
} as const;
export type ClockMethod = (typeof ClockMethod)[keyof typeof ClockMethod];

export const ActorType = {
  USER: 'USER',
  GUEST: 'GUEST',
  SYSTEM: 'SYSTEM',
} as const;
export type ActorType = (typeof ActorType)[keyof typeof ActorType];

export const GuideStatus = {
  COMPLETED: 'COMPLETED',
  SKIPPED: 'SKIPPED',
} as const;
export type GuideStatus = (typeof GuideStatus)[keyof typeof GuideStatus];

export const TableStatus = {
  LIBRE: 'LIBRE',
  OCUPADA: 'OCUPADA',
  POR_COBRAR: 'POR_COBRAR',
  INACTIVA: 'INACTIVA',
} as const;
export type TableStatus = (typeof TableStatus)[keyof typeof TableStatus];

export const AccountMode = {
  SHARED: 'SHARED',
  SPLIT: 'SPLIT',
} as const;
export type AccountMode = (typeof AccountMode)[keyof typeof AccountMode];

/** Canal de venta: consumo en local o para llevar. */
export const SaleChannel = {
  LOCAL: 'LOCAL',
  PARA_LLEVAR: 'PARA_LLEVAR',
} as const;
export type SaleChannel = (typeof SaleChannel)[keyof typeof SaleChannel];

/** Tipo de descuento manual: porcentaje o monto fijo. */
export const DiscountType = {
  PERCENT: 'PERCENT',
  FIXED: 'FIXED',
} as const;
export type DiscountType = (typeof DiscountType)[keyof typeof DiscountType];

export const CheckStatus = {
  ABIERTA: 'ABIERTA',
  PAGADA: 'PAGADA',
  ANULADA: 'ANULADA',
} as const;
export type CheckStatus = (typeof CheckStatus)[keyof typeof CheckStatus];

export const OrderItemStatus = {
  POR_CONFIRMAR: 'POR_CONFIRMAR',
  PENDIENTE: 'PENDIENTE',
  ACEPTADO: 'ACEPTADO',
  EN_PREPARACION: 'EN_PREPARACION',
  LISTO: 'LISTO',
  ENTREGADO: 'ENTREGADO',
  ANULADO: 'ANULADO',
} as const;
export type OrderItemStatus = (typeof OrderItemStatus)[keyof typeof OrderItemStatus];

export const CashRegisterStatus = {
  ABIERTA: 'ABIERTA',
  CERRADA: 'CERRADA',
} as const;
export type CashRegisterStatus = (typeof CashRegisterStatus)[keyof typeof CashRegisterStatus];

export const CashMovementType = {
  INGRESO: 'INGRESO',
  EGRESO: 'EGRESO',
} as const;
export type CashMovementType = (typeof CashMovementType)[keyof typeof CashMovementType];

export const PaymentMethod = {
  EFECTIVO: 'EFECTIVO',
  TARJETA: 'TARJETA',
  YAPE_PLIN: 'YAPE_PLIN',
  OTRO: 'OTRO',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

/** Estado de una cuenta por cobrar (fiado). */
export const CustomerDebtStatus = {
  PENDIENTE: 'PENDIENTE',
  PARCIAL: 'PARCIAL',
  PAGADA: 'PAGADA',
  ANULADA: 'ANULADA',
} as const;
export type CustomerDebtStatus = (typeof CustomerDebtStatus)[keyof typeof CustomerDebtStatus];

/** Fase del aviso de vencimiento enviado por deuda. */
export const DebtReminderKind = {
  PROXIMA: 'PROXIMA',
  VENCIDA: 'VENCIDA',
} as const;
export type DebtReminderKind = (typeof DebtReminderKind)[keyof typeof DebtReminderKind];

/** Urgencia visible de una deuda abierta con vencimiento. */
export const CustomerDebtUrgency = {
  POR_VENCER: 'POR_VENCER',
  VENCIDA: 'VENCIDA',
} as const;
export type CustomerDebtUrgency =
  (typeof CustomerDebtUrgency)[keyof typeof CustomerDebtUrgency];

export const InventoryMovementType = {
  COMPRA: 'COMPRA',
  VENTA: 'VENTA',
  AJUSTE: 'AJUSTE',
  REVERSA: 'REVERSA',
  MERMA: 'MERMA',
} as const;
export type InventoryMovementType = (typeof InventoryMovementType)[keyof typeof InventoryMovementType];

export const PurchaseStatus = {
  RECIBIDA: 'RECIBIDA',
  ANULADA: 'ANULADA',
} as const;
export type PurchaseStatus = (typeof PurchaseStatus)[keyof typeof PurchaseStatus];

/** Afectación del IGV de un producto o línea de pedido. */
export const TaxAffectation = {
  GRAVADO: 'GRAVADO',
  EXONERADO: 'EXONERADO',
  INAFECTO: 'INAFECTO',
  EXPORTACION: 'EXPORTACION',
  GRATUITO: 'GRATUITO',
} as const;
export type TaxAffectation = (typeof TaxAffectation)[keyof typeof TaxAffectation];

/** Tipo de documento de identidad o fiscal (personas y empresas). */
export const DocumentType = {
  DNI: 'DNI',
  RUC: 'RUC',
  CE: 'CE',
  PASAPORTE: 'PASAPORTE',
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

/** Tipo de comprobante electrónico que emitirá el módulo de facturación. */
export const BillingDocumentType = {
  BOLETA: 'BOLETA',
  FACTURA: 'FACTURA',
  NOTA_CREDITO: 'NOTA_CREDITO',
  NOTA_DEBITO: 'NOTA_DEBITO',
} as const;
export type BillingDocumentType = (typeof BillingDocumentType)[keyof typeof BillingDocumentType];

/** Ciclo de vida de un comprobante electrónico. */
export const BillingDocumentStatus = {
  PENDIENTE: 'PENDIENTE',
  EN_PROCESO: 'EN_PROCESO',
  ACEPTADO: 'ACEPTADO',
  RECHAZADO: 'RECHAZADO',
  ANULADO: 'ANULADO',
} as const;
export type BillingDocumentStatus = (typeof BillingDocumentStatus)[keyof typeof BillingDocumentStatus];
