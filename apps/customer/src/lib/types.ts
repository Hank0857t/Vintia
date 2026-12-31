import type { TaxAffectation } from '@vintia/shared';

export interface PublicBrand {
  id: number;
  name: string;
  logoUrl: string | null;
  primaryColor: string;
}

export interface PublicTableResponse {
  branch: PublicBrand;
  table: {
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
  };
  sessionOpen: boolean;
  accountMode: 'SHARED' | 'SPLIT' | null;
}

export interface GuestJoinResponse {
  token: string;
  tokenType: 'Bearer';
  expiresIn: number;
  guest: { id: number; alias: string };
  session: {
    id: number;
    tableId: number;
    tableNumber: string;
    tableName: string | null;
    zone: string | null;
    accountMode: 'SHARED' | 'SPLIT';
    checkId: number;
  };
  branch: PublicBrand;
}

export interface CartaProduct {
  id: number;
  name: string;
  description: string | null;
  categoryName: string;
  brandName: string | null;
  imageUrl: string | null;
  taxAffectation: TaxAffectation;
  area: { id: number; name: string; color: string };
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  unit: string;
  unitName: string;
  presentations: Array<{
    id: number;
    name: string;
    factor: string;
    salePrice: string;
    takeawayPrice: string;
    volumeDiscountMinQuantity: string | null;
    volumeDiscountPercent: string | null;
  }>;
  optionGroups: Array<{
    id: number;
    name: string;
    required: boolean;
    multiple: boolean;
    options: Array<{ id: number; name: string; priceDelta: string }>;
  }>;
  taxRate: string;
  priceIncludesIgv: boolean;
  availableStock: string;
}

export interface SelectedOptionSnapshot {
  optionId: number;
  groupName: string;
  optionName: string;
  priceDelta: string;
}

export interface RouletteSegment {
  id: number;
  name: string;
}

export interface RouletteStatusResponse {
  enabled: boolean;
  available: boolean;
  spun: boolean;
  segments: RouletteSegment[];
  result: {
    won: boolean;
    prizeName: string | null;
    orderItemId: number | null;
  } | null;
}

export interface RouletteSpinResponse {
  won: boolean;
  prizeId: number | null;
  prizeName: string | null;
  orderItemId: number | null;
  segmentIndex: number;
}

export interface PublicCartaResponse {
  branch: PublicBrand;
  table: {
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
  };
  sessionOpen: boolean;
  accountMode: 'SHARED' | 'SPLIT' | null;
  items: CartaProduct[];
  destacados: CartaProduct[];
  orderingEnabled: boolean;
  orderingMessage: string | null;
  requestOpenEnabled: boolean;
  requestOpenMessage: string | null;
  openRequest: {
    id: number;
    status: 'PENDIENTE' | 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA';
    alias: string;
  } | null;
  confirmationRequired: boolean;
  customerCancelWindowMinutes: number;
}

export interface TableOpenRequestResponse {
  id: number;
  status: 'PENDIENTE' | 'ACEPTADA' | 'RECHAZADA' | 'CANCELADA';
  tableNumber: string;
  itemCount: number;
  estimatedTotal: string;
}

export interface CartaResponse {
  items: CartaProduct[];
  destacados: CartaProduct[];
  orderingEnabled: boolean;
  orderingMessage: string | null;
  confirmationRequired: boolean;
  session: {
    id: number;
    tableId: number;
    tableNumber: string;
    tableName: string | null;
    zone: string | null;
    accountMode: 'SHARED' | 'SPLIT';
    guestAlias: string;
  };
}

export interface CreateGuestOrderResponse {
  sessionId: number;
  checkId: number;
  tableId: number;
  confirmationRequired: boolean;
}

export type GuestOrderStatus =
  | 'POR_CONFIRMAR'
  | 'PENDIENTE'
  | 'ACEPTADO'
  | 'EN_PREPARACION'
  | 'LISTO'
  | 'ENTREGADO'
  | 'ANULADO';

export interface GuestOrderItem {
  id: number;
  productId: number;
  productName: string;
  presentationName: string | null;
  saleChannel: 'LOCAL' | 'PARA_LLEVAR';
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  selectedOptions: SelectedOptionSnapshot[];
  notes: string | null;
  status: GuestOrderStatus;
  createdAt: string;
  acceptedAt: string | null;
  preparedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  canCancel: boolean;
}

export interface GuestOrderListResponse {
  items: GuestOrderItem[];
  cancelWindowMinutes: number;
}
