import type {
  AccountMode,
  AreaRef,
  AttendanceStatus,
  CashMovementType,
  ClockMethod,
  CashRegisterStatus,
  CheckStatus,
  InventoryMovementType,
  OrderItemStatus,
  PaymentMethod,
  PermissionKey,
  PurchaseStatus,
  TableStatus,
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
    activeClockMethods: ClockMethod[];
    autoGuidesEnabled: boolean;
  };
}

export interface LocalSettingsResponse {
  branchId: number;
  businessName: string | null;
  tradeName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  logoUrl: string | null;
  primaryColor: string;
  taxRate: string;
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
  updatedAt: string;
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
  area: AreaRef;
  salePrice: string;
  priceIncludesIgv: boolean;
  taxRate: string;
  cost: string;
  unit: string;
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
  quantity: string;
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

export interface OpenRequestSummary {
  id: number;
  alias: string;
  itemCount: number;
  estimatedTotal: string;
  createdAt: string;
  items: Array<{
    productId: number;
    name: string;
    quantity: number;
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
  label: string | null;
  status: CheckStatus;
  total: string;
  paidAmount: string;
  remaining: string;
  itemCount: number;
  payments: PaymentSummaryResponse[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface OrderItemResponse {
  id: number;
  sessionId: number;
  checkId: number;
  table: { id: number; number: string; name: string | null };
  product: {
    id: number;
    name: string;
    sku: string | null;
    unit: string;
    area: AreaRef;
    isActive: boolean;
  };
  quantity: number;
  unitPrice: string;
  taxRate: string;
  priceIncludesIgv: boolean;
  taxableBase: string;
  igvAmount: string;
  lineTotal: string;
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
  createdAt: string;
  updatedAt: string;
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
