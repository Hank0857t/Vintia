import type {
  AccountMode,
  AreaRef,
  AttendanceStatus,
  BillingDocumentStatus,
  BillingDocumentType,
  CashMovementType,
  ClockMethod,
  CashRegisterStatus,
  CheckStatus,
  CustomerDebtStatus,
  CustomerDebtUrgency,
  DocumentType,
  InventoryMovementType,
  OrderItemStatus,
  PaymentMethod,
  PermissionKey,
  PurchaseStatus,
  SaleChannel,
  TableStatus,
  TaxAffectation,
  WorkAreaRef,
} from '@vintia/shared';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface MeResponse {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  workArea: WorkAreaRef | null;
  isActive: boolean;
  autoGuidesEnabled: boolean;
  branchId: number;
  branches: Array<{ id: number; name: string; isDefault: boolean }>;
  permissions: PermissionKey[];
  settings: {
    brandName: string;
    logoUrl: string | null;
    primaryColor: string;
    taxRate: string;
    defaultTaxAffectation: TaxAffectation;
    activeClockMethods: ClockMethod[];
    autoGuidesEnabled: boolean;
    ticketPaperWidth: number;
    autoPrintTicket: boolean;
  };
}

export interface LocalSettingsResponse {
  branchId: number;
  businessName: string | null;
  tradeName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  logoUrl: string | null;
  loginImageUrl: string | null;
  primaryColor: string;
  taxRate: string;
  defaultTaxAffectation: TaxAffectation;
  currency: string;
  requireOrderConfirmation: boolean;
  customerCancelWindowMinutes: number;
  pendingEscalationMinutes: number;
  pendingOrderTtlMinutes: number;
  autoCloseToleranceMinutes: number;
  activeClockMethods: ClockMethod[];
  blockQrOrdersWithoutStaff: boolean;
  autoGuidesEnabled: boolean;
  attendanceQrRotationSeconds: number;
  debtReminderDaysBefore: number;
  debtOverdueGraceDays: number;
  blockNewDebtsWhenOverdue: boolean;
  ticketPaperWidth: number;
  autoPrintTicket: boolean;
  useTakeawayPriceForBilling: boolean;
  rouletteEnabled: boolean;
  roulettePrizes: RoulettePrizeResponse[];
  updatedAt: string;
}

export interface RoulettePrizeResponse {
  id: number;
  productId: number;
  productName: string;
  presentationId: number | null;
  presentationName: string | null;
  probabilityPercent: string;
  isActive: boolean;
}

export interface BillingDocumentSummary {
  id: number;
  documentType: BillingDocumentType;
  serie: string;
  number: number;
  fullNumber: string;
  status: BillingDocumentStatus;
  total: string;
  cdrCode: string | null;
  cdrDescription: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface BillingDocumentItemResponse {
  id: number;
  orderItemId: number | null;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: string;
  taxAffectation: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
}

export interface BillingDocumentResponse extends BillingDocumentSummary {
  branchId: number;
  checkId: number | null;
  issueDate: string;
  currency: string;
  customerId: number | null;
  customerDocumentType: DocumentType | null;
  customerDocumentNumber: string | null;
  customerName: string;
  customerAddress: string | null;
  customerEmail: string | null;
  issuerName: string | null;
  issuerTradeName: string | null;
  issuerTaxId: string | null;
  issuerAddress: string | null;
  taxableBase: string;
  exemptAmount: string;
  igvAmount: string;
  acceptedAt: string | null;
  retryCount: number;
  xmlUrl: string | null;
  pdfUrl: string | null;
  items: BillingDocumentItemResponse[];
}

export interface BillingDocumentListResponse {
  items: BillingDocumentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BillingSaleRow {
  checkId: number;
  sessionId: number;
  label: string | null;
  table: { id: number; number: string; name: string | null; isVirtual: boolean };
  saleDate: string | null;
  collectedAt: string;
  total: string;
  billingTotal: string;
  items: Array<{
    id: number;
    productId: number;
    productName: string;
    presentationName: string | null;
    quantity: number;
    lineTotal: string;
  }>;
  saleItems: Array<{
    id: number;
    productName: string;
    presentationName: string | null;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  payments: Array<{ id: number; method: PaymentMethod; amount: string; createdAt: string }>;
  customer: { id: number; documentType: DocumentType; documentNumber: string; name: string } | null;
  billingDocument: BillingDocumentSummary | null;
  billingStatus: 'con_comprobante' | 'sin_comprobante';
}

export interface BillingSalesResponse {
  items: BillingSaleRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface EmitBillingResponse {
  documents: BillingDocumentSummary[];
}

export interface RoleResponse {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
  permissions: PermissionKey[];
  createdAt: string;
  updatedAt: string;
}

export interface AreaResponse {
  id: number;
  name: string;
  color: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UnitResponse {
  id: number;
  name: string;
  abbreviation: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkAreaResponse {
  id: number;
  name: string;
  isActive: boolean;
  userCount: number;
  shiftCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserResponse {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  workArea: WorkAreaRef | null;
  isActive: boolean;
  autoGuidesEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  branches: Array<{ id: number; name: string; isDefault: boolean }>;
}

export interface UserListResponse {
  items: UserResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ShiftResponse {
  id: number;
  branchId: number;
  userId: number;
  user: {
    id: number;
    name: string;
    email: string;
    workArea: WorkAreaRef | null;
  };
  workDate: string;
  startTime: string;
  endTime: string;
  workArea: WorkAreaRef | null;
  crossesMidnight: boolean;
  attendanceCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringShiftsResponse {
  created: number;
  skipped: Array<{ workDate: string; reason: string }>;
}

export interface AttendanceBreakResponse {
  id: number;
  startAt: string;
  endAt: string | null;
  durationMinutes: number | null;
  open: boolean;
}

export interface AttendanceResponse {
  id: number;
  userId: number;
  user: { id: number; name: string; email: string };
  branchId: number;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  status: AttendanceStatus;
  inMethod: 'APP' | 'QR' | 'MANUAL' | 'AUTO';
  outMethod: 'APP' | 'QR' | 'MANUAL' | 'AUTO' | null;
  shiftId: number | null;
  shift: { id: number; startTime: string; endTime: string; workArea: WorkAreaRef | null } | null;
  breaks: AttendanceBreakResponse[];
  workedMinutes: number;
  correctedById: number | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceListResponse {
  items: AttendanceResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface OnDutyItem {
  attendanceId: number;
  userId: number;
  name: string;
  email: string;
  workArea: WorkAreaRef | null;
  clockInAt: string;
  shift: { id: number; startTime: string; endTime: string; workArea: WorkAreaRef | null } | null;
  onDuty: boolean;
  onBreak: boolean;
  breakStartedAt: string | null;
}

export interface OnDutyResponse {
  generatedAt: string;
  timezone: string;
  totalOpen: number;
  onDuty: number;
  onBreak: number;
  items: OnDutyItem[];
}

export interface QrCodeResponse {
  code: string;
  rotationSeconds: number;
  validForSeconds: number;
  generatedAt: string;
}

export interface CategoryResponse {
  id: number;
  name: string;
  description: string | null;
  isActive: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BrandResponse {
  id: number;
  name: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierResponse {
  id: number;
  name: string;
  taxId: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  purchaseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPresentationResponse {
  id: number;
  productId: number;
  name: string;
  factor: string;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductOptionResponse {
  id: number;
  name: string;
  priceDelta: string;
}

export interface ProductOptionGroupResponse {
  id: number;
  name: string;
  required: boolean;
  multiple: boolean;
  options: ProductOptionResponse[];
}

export interface ProductResponse {
  id: number;
  categoryId: number;
  category: { id: number; name: string; isActive: boolean };
  brandId: number | null;
  brand: { id: number; name: string; isActive: boolean } | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  imageUrl: string | null;
  taxAffectation: TaxAffectation;
  area: AreaRef;
  salePrice: string;
  takeawayPrice: string;
  volumeDiscountMinQuantity: string | null;
  volumeDiscountPercent: string | null;
  priceIncludesIgv: boolean;
  taxRate: string;
  cost: string;
  unitId: number;
  unit: string;
  presentations: ProductPresentationResponse[];
  optionGroups: ProductOptionGroupResponse[];
  isActive: boolean;
  stock: { quantity: string; minStock: string; lowStock: boolean; updatedAt: string | null };
  createdAt: string;
  updatedAt: string;
}

export interface ProductListResponse {
  items: ProductResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StockItemResponse {
  productId: number;
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
    category: { id: number; name: string };
  };
  quantity: string;
  minStock: string;
  lowStock: boolean;
  updatedAt: string;
}

export interface PurchaseItemResponse {
  id: number;
  productId: number;
  product: { id: number; name: string; sku: string | null; unit: string };
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  quantity: string;
  baseQuantity: string;
  unitCost: string;
  subtotal: string;
}

export interface PurchaseResponse {
  id: number;
  branchId: number;
  supplierId: number;
  supplier: { id: number; name: string; taxId: string | null; isActive: boolean };
  documentNumber: string | null;
  status: PurchaseStatus;
  total: string;
  notes: string | null;
  receivedAt: string;
  createdById: number;
  createdBy: { id: number; name: string };
  annulledAt: string | null;
  annulledById: number | null;
  annulledBy: { id: number; name: string } | null;
  annulReason: string | null;
  createdAt: string;
  updatedAt: string;
  items: PurchaseItemResponse[];
}

export interface PurchaseListResponse {
  items: PurchaseResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface InventoryMovementResponse {
  id: number;
  branchId: number;
  productId: number;
  product: { id: number; name: string; sku: string | null; unit: string };
  type: InventoryMovementType;
  quantity: string;
  unitCost: string | null;
  reason: string | null;
  createdById: number | null;
  createdBy: { id: number; name: string } | null;
  createdAt: string;
}

export interface AdjustmentListResponse {
  items: InventoryMovementResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CashTotalsResponse {
  income: string;
  expense: string;
  expectedNow: string;
  manualIncome: string;
  cashIncome: string;
  byPaymentMethod: Record<PaymentMethod, string>;
  incomeByMethod: Record<PaymentMethod, string>;
}

export interface CashRegisterResponse {
  id: number;
  branchId: number;
  status: CashRegisterStatus;
  initialAmount: string;
  openedById: number;
  openedBy: { id: number; name: string };
  openedAt: string;
  closedById: number | null;
  closedBy: { id: number; name: string } | null;
  closedAt: string | null;
  expectedAmount: string | null;
  countedAmount: string | null;
  difference: string | null;
  closingNote: string | null;
  totals: CashTotalsResponse;
}

export interface CashMovementResponse {
  id: number;
  branchId: number;
  cashRegisterId: number;
  type: CashMovementType;
  amount: string;
  concept: string;
  reason: string | null;
  createdById: number;
  createdBy: { id: number; name: string };
  createdAt: string;
  payment: {
    id: number;
    checkId: number;
    method: PaymentMethod;
    reference: string | null;
  } | null;
}

export interface CashCurrentResponse {
  open: boolean;
  register: CashRegisterResponse | null;
  movements: CashMovementResponse[];
}

export interface CashMovementListResponse {
  items: CashMovementResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CashMovementSaleDetailResponse {
  kind: 'MESA' | 'MOSTRADOR' | 'FIADO';
  checkId: number;
  checkLabel: string;
  tableNumber: string | null;
  items: Array<{
    key: string;
    label: string;
    optionsLabel: string | null;
    notes: string | null;
    saleChannel: SaleChannel;
    quantity: number;
    unitPrice: string | null;
    lineTotal: string;
    discountTotal: string;
  }>;
  total: string;
  paymentAmount: string;
}

export interface CashMovementDetailResponse {
  movement: CashMovementResponse;
  sale: CashMovementSaleDetailResponse | null;
}

export interface OpenRequestSummary {
  id: number;
  alias: string;
  itemCount: number;
  estimatedTotal: string;
  createdAt: string;
  items: Array<{
    productId: number;
    name: string;
    presentationId: number | null;
    presentationName: string | null;
    quantity: number;
    saleChannel?: 'LOCAL' | 'PARA_LLEVAR';
    notes: string | null;
    lineTotal: string;
  }>;
}

export interface TableResponse {
  id: number;
  branchId: number;
  number: string;
  name: string | null;
  zone: string | null;
  capacity: number | null;
  status: TableStatus;
  assignedWaiterId: number | null;
  assignedWaiter: { id: number; name: string } | null;
  isActive: boolean;
  qrGeneratedAt: string;
  openRequest: OpenRequestSummary | null;
  activeSession: {
    id: number;
    pin: string;
    accountMode: AccountMode;
    openedAt: string;
    openedById: number;
    openedBy: { id: number; name: string };
    checks: Array<{
      id: number;
      label: string | null;
      guestId: number | null;
      status: CheckStatus;
      total: string;
    }>;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface TableQrImageResponse extends TableQrResponse {
  svg: string;
}

export interface TableQrResponse {
  tableId: number;
  number: string;
  qrToken: string;
  qrGeneratedAt: string;
  qrUrl: string;
}

export interface PaymentSummaryResponse {
  id: number;
  method: PaymentMethod;
  amount: string;
  cashReceived: string | null;
  changeAmount: string | null;
  reference: string | null;
  createdAt: string;
  createdById: number;
}

export interface CheckResponse {
  id: number;
  sessionId: number;
  guestId: number | null;
  guest: { id: number; alias: string } | null;
  customerId: number | null;
  customer: {
    id: number;
    documentType: DocumentType;
    documentNumber: string;
    name: string;
  } | null;
  customerDebt: {
    id: number;
    totalAmount: string;
    paidAmount: string;
    balance: string;
    status: CustomerDebtStatus;
  } | null;
  label: string | null;
  status: CheckStatus;
  total: string;
  discountType: 'PERCENT' | 'FIXED' | null;
  discountValue: string | null;
  discountAmount: string;
  discountReason: string | null;
  paidAmount: string;
  remaining: string;
  itemCount: number;
  payments: PaymentSummaryResponse[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  billing?: BillingDocumentSummary | null;
}

export interface SelectedOptionResponse {
  optionId: number;
  groupName: string;
  optionName: string;
  priceDelta: string;
}

export interface OrderItemResponse {
  id: number;
  sessionId: number;
  checkId: number;
  table: { id: number; number: string; name: string | null; isVirtual: boolean };
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
  };
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  baseQuantity: string;
  quantity: number;
  unitPrice: string;
  saleChannel: 'LOCAL' | 'PARA_LLEVAR';
  discountType: 'PERCENT' | 'FIXED' | null;
  discountValue: string | null;
  discountQuantity: number | null;
  discountAmount: string;
  accountDiscountAmount: string;
  discountReason: string | null;
  taxAffectation: TaxAffectation;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
  selectedOptions: SelectedOptionResponse[];
  notes: string | null;
  status: OrderItemStatus;
  createdByGuestId: number | null;
  createdByGuest: { id: number; alias: string } | null;
  createdByUserId: number | null;
  createdByUser: { id: number; name: string } | null;
  confirmedById: number | null;
  confirmedBy: { id: number; name: string } | null;
  confirmedAt: string | null;
  acceptedById: number | null;
  acceptedBy: { id: number; name: string } | null;
  acceptedAt: string | null;
  preparedById: number | null;
  preparedBy: { id: number; name: string } | null;
  preparedAt: string | null;
  readyAt: string | null;
  deliveredById: number | null;
  deliveredBy: { id: number; name: string } | null;
  deliveredAt: string | null;
  cancelledById: number | null;
  cancelledBy: { id: number; name: string } | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  stockDeductedAt: string | null;
  splitFromId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TakeawaySaleItemResponse {
  id: number;
  productId: number;
  productName: string;
  presentationId: number | null;
  presentationName: string | null;
  factor: string;
  baseQuantity: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  accountDiscountAmount: string;
  lineTotal: string;
  selectedOptions: SelectedOptionResponse[];
  notes: string | null;
  status: OrderItemStatus;
}

export interface TakeawaySaleDebtResponse {
  id: number;
  totalAmount: string;
  paidAmount: string;
  balance: string;
  status: CustomerDebtStatus;
}

export interface TakeawaySaleResponse {
  id: number;
  checkId: number;
  sessionId: number;
  status: 'ABIERTA' | 'PAGADA' | 'ANULADA';
  total: string;
  netTotal: string;
  refundedAmount: string;
  paymentMethod: PaymentMethod | null;
  reference: string | null;
  cashReceived: string | null;
  changeAmount: string | null;
  paidAt: string;
  customer: { id: number; name: string; documentNumber: string } | null;
  debt: TakeawaySaleDebtResponse | null;
  billing: BillingDocumentSummary | null;
  items: TakeawaySaleItemResponse[];
}

export interface TakeawaySaleListResponse {
  items: TakeawaySaleResponse[];
  total: number;
  page: number;
  pageSize: number;
}


export interface CustomerResponse {
  id: number;
  documentType: DocumentType;
  documentNumber: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  creditLimit: string | null;
  isActive: boolean;
  totalDebt: string;
  openDebts: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerListResponse {
  items: CustomerResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CustomerDebtPaymentResponse {
  id: number;
  amount: string;
  method: PaymentMethod;
  reference: string | null;
  createdByName: string;
  createdAt: string;
}

export interface CustomerDebtItemResponse {
  id: number;
  productName: string;
  presentationName: string | null;
  quantity: number;
  lineTotal: string;
  status: OrderItemStatus;
}

export interface CustomerDebtResponse {
  id: number;
  branchId: number;
  customer: {
    id: number;
    documentType: DocumentType;
    documentNumber: string;
    name: string;
    phone: string | null;
  };
  checkId: number;
  checkLabel: string | null;
  tableNumber: string;
  totalAmount: string;
  paidAmount: string;
  refundedAmount: string;
  balance: string;
  status: CustomerDebtStatus;
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: CustomerDebtUrgency | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  payments: CustomerDebtPaymentResponse[];
  items: CustomerDebtItemResponse[];
}

export interface DocumentLookupResponse {
  documentType: DocumentType;
  documentNumber: string;
  name: string;
  address: string | null;
  commercialName: string | null;
  status: string | null;
  condition: string | null;
  cached: boolean;
}

export interface SplitFiadoResponse {
  parent: CheckResponse;
  checks: CheckResponse[];
}

export interface CustomerDebtListResponse {
  items: CustomerDebtResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface OrderListResponse {
  items: OrderItemResponse[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DashboardSummaryResponse {
  from: string;
  to: string;
  timezone: string;
  generatedAt: string;
  salesTotal: string;
  deliveredItems: number;
  tickets: number;
  averageTicket: string;
  cancelledCount: number;
  cancelledTotal: string;
  cashIncome: string;
  cashExpense: string;
  lowStockCount: number;
  openTables: number;
  averageAcceptSeconds: number;
  averageServiceSeconds: number;
}

export interface DashboardSeriesPoint {
  bucket: string;
  label: string;
  total: string;
  items: number;
}

export interface DashboardSalesResponse {
  from: string;
  to: string;
  timezone: string;
  groupBy: 'day' | 'week' | 'month' | 'hour' | 'table';
  series: DashboardSeriesPoint[];
}

export interface DashboardTopProductsResponse {
  from: string;
  to: string;
  timezone: string;
  items: Array<{
    productId: number;
    name: string;
    quantity: number;
    revenue: string;
    lines: number;
  }>;
}

export interface DashboardPurchasesResponse {
  from: string;
  to: string;
  timezone: string;
  groupBy: 'day' | 'week' | 'month';
  total: string;
  count: number;
  series: Array<{ bucket: string; label: string; total: string; count: number }>;
}

export interface DashboardCashResponse {
  from: string;
  to: string;
  timezone: string;
  totalIncome: string;
  totalExpense: string;
  byPaymentMethod: Record<PaymentMethod, string>;
  series: Array<{ bucket: string; income: string; expense: string }>;
}

export interface DashboardLowStockResponse {
  generatedAt: string;
  total: number;
  items: Array<{
    productId: number;
    name: string;
    sku: string | null;
    unit: string;
    categoryName: string;
    quantity: string;
    minStock: string;
  }>;
}

export interface DashboardTimesResponse {
  from: string;
  to: string;
  timezone: string;
  avgToAcceptSeconds: number;
  avgToDeliverSeconds: number;
  avgAcceptToDeliverSeconds: number;
  acceptedSamples: number;
  deliveredSamples: number;
}

export interface HistoryItemResponse {
  id: string;
  occurredAt: string;
  branchId: number;
  actorType: 'USER' | 'GUEST' | 'SYSTEM';
  actorId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  tableId: number | null;
  sessionId: number | null;
  cashRegisterId: number | null;
  metadata: unknown;
  ip: string | null;
  deviceInfo: string | null;
}

export interface HistoryListResponse {
  items: HistoryItemResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface SessionResponse {
  id: number;
  branchId: number;
  tableId: number;
  table: {
    id: number;
    branchId: number;
    number: string;
    name: string | null;
    zone: string | null;
    capacity: number | null;
    status: TableStatus;
    isActive: boolean;
  };
  pin: string;
  accountMode: AccountMode;
  ageConfirmedAt: string | null;
  openedById: number;
  openedBy: { id: number; name: string };
  openedAt: string;
  closedById: number | null;
  closedBy: { id: number; name: string } | null;
  closedAt: string | null;
  closeReason: string | null;
  guests: Array<{
    id: number;
    alias: string;
    deviceId: string;
    ageConfirmedAt: string | null;
    createdAt: string;
    lastSeenAt: string;
  }>;
  checks: CheckResponse[];
  orderItems: OrderItemResponse[];
}
