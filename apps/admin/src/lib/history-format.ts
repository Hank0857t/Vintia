import { formatDateTime, formatQty } from './format';
import type { HistoryItemResponse } from './types';

export interface HistoryDetailRow {
  label: string;
  value: string;
}

export interface HistoryDisplay {
  title: string;
  subject: string | null;
  summary: string | null;
  details: HistoryDetailRow[];
}

const ACTION_LABELS: Record<string, string> = {
  'area.created': 'Creó un área de preparación',
  'area.deactivated': 'Desactivó un área de preparación',
  'area.reactivated': 'Reactivó un área de preparación',
  'area.updated': 'Editó un área de preparación',
  'work_area.created': 'Creó un área de trabajo',
  'work_area.deactivated': 'Desactivó un área de trabajo',
  'work_area.reactivated': 'Reactivó un área de trabajo',
  'work_area.updated': 'Editó un área de trabajo',
  'attendance.auto_closed': 'Cerró asistencia automáticamente',
  'attendance.break_ended': 'Terminó su descanso',
  'attendance.break_started': 'Inició su descanso',
  'attendance.clock_in': 'Marcó entrada',
  'attendance.clock_out': 'Marcó salida',
  'attendance.corrected': 'Corrigió una asistencia',
  'attendance.duty.changed': 'Cambió su estado de turno',
  'attendance.manual_clock_in': 'Registró entrada manual',
  'attendance.manual_clock_out': 'Registró salida manual',
  'auth.login': 'Inició sesión',
  'auth.login.failed': 'Intento de inicio de sesión fallido',
  'auth.logout': 'Cerró sesión',
  'brand.created': 'Creó una marca',
  'brand.deactivated': 'Desactivó una marca',
  'brand.reactivated': 'Reactivó una marca',
  'brand.updated': 'Editó una marca',
  'cash.movement.created': 'Registró un movimiento de caja',
  'cash.register.closed': 'Cerró la caja',
  'cash.register.opened': 'Abrió la caja',
  'category.created': 'Creó una categoría',
  'category.deactivated': 'Desactivó una categoría',
  'category.reactivated': 'Reactivó una categoría',
  'category.updated': 'Editó una categoría',
  'check.items_moved': 'Movió productos entre cuentas',
  'check.paid': 'Pagó una cuenta',
  'check.payment': 'Registró un pago',
  'check.discount_applied': 'Aplico descuentos en una cuenta',
  'check.split': 'Dividió una cuenta',
  'config.local.updated': 'Actualizó la configuración',
  'guest.joined': 'Un cliente se unió a la mesa',
  'order.item.accepted': 'Aceptó un pedido',
  'order.item.cancelled': 'Canceló un pedido',
  'order.item.confirmation_requested': 'Pedido pendiente de confirmación',
  'order.item.confirmed': 'Confirmó un pedido',
  'order.item.created': 'Se creó un pedido',
  'order.item.delivered': 'Entregó un pedido',
  'order.item.delivery_reverted': 'Revirtió la entrega de un pedido',
  'order.item.escalated': 'Escaló un pedido pendiente',
  'order.item.preparing': 'Empezó a preparar un pedido',
  'order.item.ready': 'Marcó un pedido como listo',
  'order.item.reassigned': 'Reasignó un pedido',
  'order.item.released': 'Liberó un producto del pedido',
  'product.created': 'Creó un producto',
  'product.deactivated': 'Desactivó un producto',
  'product.image_removed': 'Quitó la foto de un producto',
  'product.image_updated': 'Cambió la foto de un producto',
  'product.options_updated': 'Actualizó opciones y adicionales',
  'product.reactivated': 'Reactivó un producto',
  'product.updated': 'Editó un producto',
  'roulette.spin': 'Giró la ruleta de una mesa',
  'purchase.annulled': 'Anuló una compra',
  'purchase.created': 'Registró una compra',
  'purchase.updated': 'Agregó productos a una compra',
  'role.created': 'Creó un rol',
  'role.deleted': 'Eliminó un rol',
  'role.updated': 'Editó un rol',
  'shift.created': 'Creó un turno',
  'shift.deleted': 'Eliminó un turno',
  'shift.updated': 'Editó un turno',
  'stock.adjusted': 'Ajustó el stock',
  'supplier.created': 'Creó un proveedor',
  'supplier.deactivated': 'Desactivó un proveedor',
  'supplier.reactivated': 'Reactivó un proveedor',
  'supplier.updated': 'Editó un proveedor',
  'table.created': 'Creó una mesa',
  'table.deactivated': 'Desactivó una mesa',
  'table.open_request.accepted': 'Aceptó abrir una mesa',
  'table.open_request.rejected': 'Rechazó abrir una mesa',
  'table.open_requested': 'Cliente solicitó abrir una mesa',
  'table.qr.regenerated': 'Regeneró el QR de una mesa',
  'table.reactivated': 'Reactivó una mesa',
  'table.session.closed': 'Cerró una mesa',
  'table.session.mode_changed': 'Cambió el tipo de cuenta',
  'table.session.opened': 'Abrió una mesa',
  'takeaway.sale.created': 'Registro una venta de mostrador',
  'table.updated': 'Editó una mesa',
  'user.avatar_removed': 'Quitó su foto de perfil',
  'user.avatar_updated': 'Cambió su foto de perfil',
  'user.created': 'Creó un usuario',
  'user.deactivated': 'Desactivó un usuario',
  'user.role.changed': 'Cambió el rol de un usuario',
  'user.updated': 'Editó un usuario',
};

const ENTITY_LABELS: Record<string, string> = {
  Area: 'Área de preparación',
  WorkArea: 'Área de trabajo',
  Attendance: 'Asistencia',
  AttendanceBreak: 'Descanso',
  Brand: 'Marca',
  CashMovement: 'Movimiento de caja',
  CashRegister: 'Caja',
  Category: 'Categoría',
  Check: 'Cuenta',
  Guest: 'Cliente',
  InventoryMovement: 'Movimiento de inventario',
  LocalSettings: 'Configuración del local',
  OrderItem: 'Pedido',
  Product: 'Producto',
  Purchase: 'Compra',
  Role: 'Rol',
  RouletteSpin: 'Giro de ruleta',
  Supplier: 'Proveedor',
  Table: 'Mesa',
  TableOpenRequest: 'Solicitud de mesa',
  TableSession: 'Mesa',
  User: 'Usuario',
  WorkShift: 'Turno',
};

const FIELD_LABELS: Record<string, string> = {
  acceptedByName: 'Aceptado por',
  activeClockMethods: 'Métodos de marcación',
  amount: 'Monto',
  area: 'Área de preparación',
  areaId: 'Área de preparación',
  areaName: 'Área de preparación',
  workAreaId: 'Área de trabajo',
  workAreaName: 'Área de trabajo',
  assignedWaiterId: 'Mozo asignado',
  attendanceQrRotationSeconds: 'Rotación del QR de asistencia',
  autoCloseToleranceMinutes: 'Tolerancia de cierre automático',
  avatarUrl: 'Foto de perfil',
  autoGuidesEnabled: 'Guías automáticas',
  automatic: 'Automático',
  barcode: 'Código de barras',
  branches: 'Locales',
  password: 'Contraseña',
  permissions: 'Permisos',
  role: 'Rol',
  blockQrOrdersWithoutStaff: 'Bloqueo de pedidos sin personal',
  brandId: 'Marca',
  businessName: 'Nombre del local',
  capacity: 'Capacidad',
  cashRegisterId: 'Caja',
  cashReceived: 'Efectivo recibido',
  categoryId: 'Categoría',
  changeAmount: 'Vuelto',
  checkId: 'Cuenta',
  checkLabel: 'Cuenta',
  checkStatus: 'Estado de la cuenta',
  clockInAt: 'Hora de entrada',
  clockOutAt: 'Hora de salida',
  closingNote: 'Nota de cierre',
  concept: 'Concepto',
  cost: 'Costo',
  countedAmount: 'Monto contado',
  crossesMidnight: 'Cruza medianoche',
  currency: 'Moneda',
  customerCancelWindowMinutes: 'Ventana de cancelación del cliente',
  customerDocumentNumber: 'Documento del cliente',
  customerId: 'Cliente',
  customerName: 'Cliente',
  customerPhone: 'Teléfono del cliente',
  debtId: 'Deuda',
  description: 'Descripción',
  difference: 'Diferencia',
  direction: 'Dirección',
  discountAmount: 'Monto de descuento',
  discountReason: 'Motivo del descuento',
  discountType: 'Tipo de descuento',
  documentId: 'Comprobante',
  documentNumber: 'Documento',
  documentType: 'Tipo de documento',
  dueDate: 'Vencimiento',
  durationMinutes: 'Duración (min)',
  email: 'Correo',
  endAt: 'Hora de fin',
  endTime: 'Hora de fin',
  factor: 'Factor',
  fiadoAmount: 'Monto fiado',
  fiscalAddress: 'Dirección fiscal',
  fromTotal: 'Total de la cuenta origen',
  igvAmount: 'IGV',
  initialAmount: 'Monto inicial',
  initialStock: 'Stock inicial',
  imageUrl: 'Foto',
  isActive: 'Activo',
  items: 'Productos',
  label: 'Etiqueta',
  lineTotal: 'Total de línea',
  logoUrl: 'Logo',
  loginImageUrl: 'Imagen del login',
  method: 'Método',
  minStock: 'Stock mínimo',
  movementType: 'Tipo de movimiento',
  name: 'Nombre',
  newAcceptedByName: 'Nuevo responsable',
  newQuantity: 'Stock nuevo',
  newRefunded: 'Reembolsado nuevo',
  newStatus: 'Estado nuevo',
  newTotal: 'Total nuevo',
  note: 'Nota',
  notes: 'Notas',
  number: 'Número',
  paidBefore: 'Abonado antes',
  paidTotal: 'Total pagado',
  presentationName: 'Presentación',
  previousRefunded: 'Reembolsado anterior',
  previousTotal: 'Total anterior',
  returnedAmount: 'Monto devuelto',
  saleChannel: 'Canal de venta',
  serie: 'Serie',
  tableNumber: 'Mesa',
  taxAffectation: 'Afectación de IGV',
  taxableBase: 'Base imponible',
  unitPrice: 'Precio unitario',
  paymentMethod: 'Método de pago',
  pendingEscalationMinutes: 'Escalamiento de pendientes',
  pendingOrderTtlMinutes: 'Vencimiento de pedidos',
  passwordReset: 'Contraseña restablecida',
  permissionsAdded: 'Permisos agregados',
  permissionsRemoved: 'Permisos quitados',
  permissionCount: 'Cantidad de permisos',
  permissionsCount: 'Cantidad de permisos',
  preparationArea: 'Área de preparación',
  productId: 'Producto',
  previousAcceptedByName: 'Responsable anterior',
  previousDeliveredByName: 'Entregado antes por',
  previousMode: 'Tipo de cuenta anterior',
  previousName: 'Nombre anterior',
  previousQuantity: 'Stock anterior',
  previousStatus: 'Estado anterior',
  priceChangeReason: 'Motivo del cambio de precio',
  priceChanged: 'Precio modificado',
  priceIncludesIgv: 'El precio incluye IGV',
  primaryColor: 'Color de marca',
  quantity: 'Cantidad',
  reason: 'Motivo',
  reference: 'Referencia',
  remaining: 'Saldo pendiente',
  requireOrderConfirmation: 'Confirmación del personal',
  roleId: 'Rol',
  roleName: 'Rol',
  salePrice: 'Precio de venta',
  sessionId: 'Sesión',
  shiftId: 'Turno',
  scheduledEndAt: 'Fin programado',
  sku: 'SKU',
  startAt: 'Hora de inicio',
  startTime: 'Hora de inicio',
  status: 'Estado',
  toleranceMinutes: 'Tolerancia (min)',
  stockAfter: 'Stock después',
  stockBefore: 'Stock antes',
  stockReversed: 'Stock revertido',
  subtotal: 'Subtotal',
  supplierId: 'Proveedor',
  tableId: 'Mesa',
  taxId: 'RUC',
  taxRate: 'IGV',
  toTotal: 'Total de la cuenta destino',
  total: 'Total',
  tradeName: 'Nombre comercial',
  ttlMinutes: 'Minutos de vencimiento',
  unit: 'Unidad',
  unitCost: 'Costo unitario',
  userId: 'Usuario',
  workDate: 'Fecha de trabajo',
  zone: 'Zona',
};

const VALUE_LABELS: Record<string, string> = {
  ABIERTA: 'Abierta',
  ACEPTADO: 'Aceptado',
  ANULADA: 'Anulada',
  ANULADO: 'Anulado',
  AJUSTE: 'Ajuste',
  APP: 'App',
  BARRA: 'Barra',
  CLOSED: 'Cerrada',
  COCINA: 'Cocina',
  COMPRA: 'Compra',
  EFECTIVO: 'Efectivo',
  EGRESO: 'Egreso',
  ENTRADA: 'Entrada',
  EN_PREPARACION: 'En preparación',
  ENTREGADO: 'Entregado',
  FIXED: 'Monto fijo',
  GRAVADO: 'Gravado',
  EXONERADO: 'Exonerado',
  INAFECTO: 'Inafecto',
  EXPORTACION: 'Exportación',
  GRATUITO: 'Gratuito',
  GUEST: 'Cliente',
  INGRESO: 'Ingreso',
  LISTO: 'Listo',
  LOCAL: 'En local',
  PARA_LLEVAR: 'Para llevar',
  PERCENT: 'Porcentaje',
  MANUAL: 'Manual',
  MERMA: 'Merma',
  OPEN: 'Abierta',
  OTRO: 'Otro',
  PAGADA: 'Pagada',
  PENDING_REVIEW: 'Pendiente de revisión',
  PENDIENTE: 'Pendiente',
  POR_CONFIRMAR: 'Por confirmar',
  QR: 'QR del local',
  RECIBIDA: 'Recibida',
  SALIDA: 'Salida',
  SHARED: 'Compartida',
  SPLIT: 'Separada',
  SYSTEM: 'Sistema',
  TARJETA: 'Tarjeta',
  USER: 'Personal',
  YAPE_PLIN: 'Yape / Plin',
};

const MONEY_FIELDS = new Set([
  'salePrice',
  'cost',
  'total',
  'amount',
  'initialAmount',
  'countedAmount',
  'difference',
  'fromTotal',
  'toTotal',
  'paidTotal',
  'remaining',
  'unitCost',
  'subtotal',
  'lineTotal',
  'unitPrice',
  'taxableBase',
  'igvAmount',
  'discountAmount',
  'returnedAmount',
  'fiadoAmount',
  'paidBefore',
  'previousTotal',
  'newTotal',
  'newRefunded',
  'previousRefunded',
  'changeAmount',
  'cashReceived',
]);

const PERCENT_FIELDS = new Set(['taxRate']);

const QUANTITY_FIELDS = new Set([
  'quantity',
  'minStock',
  'previousQuantity',
  'newQuantity',
  'stockBefore',
  'stockAfter',
  'initialStock',
  'baseQuantity',
  'returnedBase',
  'discountQuantity',
  'volumeDiscountMinQuantity',
  'quantityMoved',
  'fromQuantity',
  'toQuantity',
  'requestedQuantity',
  'approvedQuantity',
  'factor',
]);

const HIDDEN_DETAIL_KEYS = new Set([
  'alias',
  'areaId',
  'areaName',
  'workAreaId',
  'workAreaName',
  'assignedWaiterId',
  'attendanceId',
  'before',
  'branchIds',
  'brandId',
  'cashMovementId',
  'categoryId',
  'changedFields',
  'changes',
  'checkId',
  'closedBreakIds',
  'createdBy',
  'createdItemIds',
  'email',
  'fromCheckId',
  'avatarUrl',
  'imageUrl',
  'items',
  'lastPaymentId',
  'name',
  'newCheckId',
  'number',
  'orderItemIds',
  'paymentId',
  'permissions',
  'priceChanged',
  'productId',
  'productName',
  'previousRole',
  'label',
  'registeredBy',
  'requesterAlias',
  'result',
  'role',
  'roleId',
  'sessionId',
  'shiftId',
  'source',
  'sourceCheckId',
  'supplierId',
  'supplierName',
  'tableId',
  'tableNumber',
  'toCheckId',
  'userId',
  'userName',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? humanizeKey(key);
}

function formatMoneyValue(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? `S/ ${number.toFixed(2)}` : `S/ ${String(value)}`;
}

function formatQuantityValue(value: unknown): string {
  const number = Number(value);
  return Number.isFinite(number) ? formatQty(number) : String(value);
}

function formatDateOnly(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
    .format(new Date(year, month - 1, day))
    .replace('.', '');
}

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number') {
    if (MONEY_FIELDS.has(key)) return formatMoneyValue(value);
    if (PERCENT_FIELDS.has(key)) return `${value}%`;
    if (QUANTITY_FIELDS.has(key)) return formatQuantityValue(value);
    return String(value);
  }
  if (typeof value === 'string') {
    if (key === 'logoUrl') return 'Logo personalizado';
    if (key === 'loginImageUrl') return 'Imagen del login personalizada';
    if (VALUE_LABELS[value]) return VALUE_LABELS[value];
    if (MONEY_FIELDS.has(key)) return formatMoneyValue(value);
    if (PERCENT_FIELDS.has(key)) return `${value}%`;
    if (QUANTITY_FIELDS.has(key)) return formatQuantityValue(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDateTime(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDateOnly(value);
    return value;
  }
  if (Array.isArray(value)) {
    if (key === 'activeClockMethods') {
      return value.map((item) => VALUE_LABELS[String(item)] ?? String(item)).join(', ');
    }
    return `${value.length} elemento${value.length === 1 ? '' : 's'}`;
  }
  if (isRecord(value)) {
    const name = asString(value.name);
    return name ?? '—';
  }
  return String(value);
}

function getStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function subjectFor(item: HistoryItemResponse, meta: Record<string, unknown>): string | null {
  if (item.action.startsWith('auth.')) return null;
  const tableNumber = meta.tableNumber;
  if (tableNumber !== undefined && tableNumber !== null) return `Mesa ${String(tableNumber)}`;
  const productName = asString(meta.productName);
  if (productName) return productName;
  const name = asString(meta.name);
  const alias = asString(meta.alias) ?? asString(meta.requesterAlias);

  switch (item.entityType) {
    case 'Check':
      return `Cuenta N.° ${item.entityId}`;
    case 'CashRegister':
      return `Caja N.° ${item.entityId}`;
    case 'Product':
    case 'Category':
    case 'Brand':
    case 'Supplier':
    case 'Role':
    case 'User':
      return name ?? `${ENTITY_LABELS[item.entityType] ?? 'Registro'} N.° ${item.entityId}`;
    case 'Table':
      return meta.number !== undefined && meta.number !== null
        ? `Mesa ${String(meta.number)}`
        : `Mesa N.° ${item.entityId}`;
    case 'TableOpenRequest':
      return alias ? `Cliente ${alias}` : `Solicitud N.° ${item.entityId}`;
    case 'OrderItem':
      return productName ?? `Pedido N.° ${item.entityId}`;
    case 'WorkShift':
      return asString(meta.userName) ?? `Turno N.° ${item.entityId}`;
    case 'Purchase':
      return `Compra N.° ${item.entityId}`;
    case 'Guest':
      return alias ? `Cliente ${alias}` : null;
    case 'Attendance':
    case 'AttendanceBreak':
    case 'LocalSettings':
      return null;
    default:
      return alias ? `Cliente ${alias}` : null;
  }
}

function buildDetails(meta: Record<string, unknown>): HistoryDetailRow[] {
  const rows: HistoryDetailRow[] = [];
  const handledKeys = new Set<string>();

  // Configuración del local: { changes: { campo: { from, to } } }
  if (isRecord(meta.changes)) {
    for (const [key, raw] of Object.entries(meta.changes)) {
      if (!isRecord(raw)) continue;
      if (JSON.stringify(raw.from) === JSON.stringify(raw.to)) continue;
      const value =
        key === 'logoUrl' || key === 'loginImageUrl'
          ? raw.to
            ? raw.from
              ? key === 'logoUrl'
                ? 'Logo actualizado'
                : 'Imagen del login actualizada'
              : key === 'logoUrl'
                ? 'Logo agregado'
                : 'Imagen del login agregada'
            : key === 'logoUrl'
              ? 'Logo quitado'
              : 'Imagen del login quitada'
          : `${formatValue(key, raw.from)} → ${formatValue(key, raw.to)}`;
      rows.push({ label: fieldLabel(key), value });
    }
    return rows;
  }

  // Cambios con before/after + changedFields
  const changedFields = getStringArray(meta.changedFields);
  const before = isRecord(meta.before) ? meta.before : null;
  for (const field of changedFields) {
    handledKeys.add(field);
    if (field.endsWith('Id') || field === 'priceChanged') continue;
    if (!before || !(field in before)) continue;
    const beforeValue = before[field];
    const afterValue = meta[field];
    if (afterValue === undefined) continue;
    if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue;
    const from = formatValue(field, beforeValue);
    const to = formatValue(field, afterValue);
    rows.push({
      label: fieldLabel(field),
      value: from === to ? to : `${from} → ${to}`,
    });
  }
  if (isRecord(meta.previousRole) && isRecord(meta.role)) {
    const previousName = asString(meta.previousRole.name);
    const nextName = asString(meta.role.name);
    if (previousName && nextName && previousName !== nextName) {
      rows.push({ label: 'Rol', value: `${previousName} → ${nextName}` });
    } else if (nextName) {
      rows.push({ label: 'Rol', value: nextName });
    }
  }
  const added = getStringArray(meta.permissionsAdded);
  const removed = getStringArray(meta.permissionsRemoved);
  if (added.length > 0) {
    rows.push({ label: 'Permisos agregados', value: `${added.length}` });
  }
  if (removed.length > 0) {
    rows.push({ label: 'Permisos quitados', value: `${removed.length}` });
  }
  if (Array.isArray(meta.items)) {
    const list = meta.items
      .map((entry) => {
        if (!isRecord(entry)) return null;
        const productName = asString(entry.productName) ?? 'Producto';
        const quantity = entry.quantity;
        const quantityText =
          quantity === undefined || quantity === null
            ? ''
            : ` × ${formatQuantityValue(quantity)}`;
        return `${productName}${quantityText}`;
      })
      .filter((value): value is string => value !== null);
    if (list.length > 0) rows.push({ label: 'Productos', value: list.join(', ') });
  }
  if (changedFields.length > 0 && before) return rows.slice(0, 10);

  for (const [key, value] of Object.entries(meta)) {
    if (HIDDEN_DETAIL_KEYS.has(key) || handledKeys.has(key)) continue;
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value)) continue;
    if (isRecord(value)) {
      if (key === 'previousRole' || key === 'role') {
        const name = asString(value.name);
        if (name) rows.push({ label: key === 'previousRole' ? 'Rol anterior' : 'Rol', value: name });
      }
      continue;
    }
    if (key === 'createdBy' || key === 'branchIds') continue;
    rows.push({ label: fieldLabel(key), value: formatValue(key, value) });
  }

  return rows.slice(0, 10);
}

function summaryFor(
  action: string,
  meta: Record<string, unknown>,
  details: HistoryDetailRow[],
): string | null {
  const changedFields = getStringArray(meta.changedFields);
  if (action === 'config.local.updated') {
    const labels = details.map((row) => row.label);
    return labels.length > 0 ? `Cambió: ${labels.join(', ')}` : null;
  }
  if (changedFields.length > 0) {
    return `Cambió: ${changedFields.map(fieldLabel).join(', ')}`;
  }
  switch (action) {
    case 'stock.adjusted': {
      const before = formatQuantityValue(meta.previousQuantity ?? '');
      const after = formatQuantityValue(meta.newQuantity ?? '');
      const reason = asString(meta.reason);
      const parts = [`Stock: ${before} → ${after}`];
      if (reason) parts.push(`Motivo: ${reason}`);
      return parts.join(' · ');
    }
    case 'purchase.created': {
      const supplier = asString(meta.supplierName);
      const total = formatMoneyValue(meta.total ?? 0);
      const count = Array.isArray(meta.items) ? meta.items.length : 0;
      return [supplier, `${count} producto${count === 1 ? '' : 's'}`, total]
        .filter(Boolean)
        .join(' · ');
    }
    case 'purchase.updated': {
      const supplier = asString(meta.supplierName);
      const total = formatMoneyValue(meta.total ?? 0);
      const added = formatMoneyValue(meta.addedTotal ?? 0);
      const count = Array.isArray(meta.items) ? meta.items.length : 0;
      return [
        supplier,
        `${count} producto${count === 1 ? '' : 's'} agregado${count === 1 ? '' : 's'}`,
        `+${added}`,
        `Total ${total}`,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'purchase.annulled': {
      const supplier = asString(meta.supplierName);
      const reason = asString(meta.reason);
      return [supplier, `Total ${formatMoneyValue(meta.total ?? 0)}`, reason ? `Motivo: ${reason}` : null]
        .filter(Boolean)
        .join(' · ');
    }
    case 'cash.register.opened':
      return `Monto inicial ${formatMoneyValue(meta.initialAmount ?? 0)}`;
    case 'cash.register.closed':
      return `Contado ${formatMoneyValue(meta.countedAmount ?? 0)} · Diferencia ${formatMoneyValue(meta.difference ?? 0)}`;
    case 'cash.movement.created': {
      const type = formatValue('type', meta.type);
      const amount = formatMoneyValue(meta.amount ?? 0);
      const concept = asString(meta.concept);
      return [type, amount, concept].filter(Boolean).join(' · ');
    }
    case 'check.discount_applied': {
      const reason = asString(meta.reason);
      const before = formatMoneyValue(meta.beforeTotal ?? 0);
      const after = formatMoneyValue(meta.afterTotal ?? 0);
      return [reason, `${before} -> ${after}`].filter(Boolean).join(' - ');
    }
    case 'check.payment': {
      const method = formatValue('method', meta.method);
      const amount = formatMoneyValue(meta.amount ?? 0);
      const remaining = meta.remaining !== undefined ? `Saldo ${formatMoneyValue(meta.remaining)}` : null;
      return [method, amount, remaining].filter(Boolean).join(' · ');
    }
    case 'takeaway.sale.created': {
      const total = formatMoneyValue(meta.total ?? 0);
      const method = formatValue('method', meta.method);
      return [total, method].filter(Boolean).join(' - ');
    }
    case 'check.paid': {
      const method = formatValue('method', meta.method);
      return [formatMoneyValue(meta.total ?? 0), method].filter(Boolean).join(' · ');
    }
    case 'check.split':
      return asString(meta.label) ?? null;
    case 'table.session.opened': {
      const mode = formatValue('accountMode', meta.accountMode);
      return meta.source === 'open_request' ? `Solicitud del cliente · Cuenta ${mode}` : `Cuenta ${mode}`;
    }
    case 'table.session.mode_changed':
      return `${formatValue('previousMode', meta.previousMode)} → ${formatValue('accountMode', meta.accountMode)}`;
    case 'table.session.closed': {
      const reason = asString(meta.reason);
      return reason ? `Motivo: ${reason}` : null;
    }
    case 'table.qr.regenerated':
      return meta.qrGeneratedAt ? `QR actualizado el ${formatDateTime(String(meta.qrGeneratedAt))}` : null;
    case 'table.open_requested':
    case 'table.open_request.accepted':
    case 'table.open_request.rejected': {
      const alias = asString(meta.alias);
      return alias ? `Cliente: ${alias}` : null;
    }
    case 'role.created':
    case 'role.updated':
    case 'role.deleted': {
      const count = Number(meta.permissionCount ?? 0);
      return count > 0 ? `${count} permiso${count === 1 ? '' : 's'}` : null;
    }
    case 'shift.created':
    case 'shift.updated':
    case 'shift.deleted': {
      const date = asString(meta.workDate);
      const start = asString(meta.startTime);
      const end = asString(meta.endTime);
      const area =
        asString(meta.workAreaName) ??
        asString(meta.areaName) ??
        asString(meta.workArea) ??
        asString(meta.area);
      return [
        date,
        start && end ? `${start}–${end}` : null,
        area ? formatValue('area', area) : null,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'product.created': {
      const price = formatMoneyValue(meta.salePrice ?? 0);
      const stock = formatQuantityValue(meta.initialStock ?? 0);
      const area = asString(meta.areaName);
      return [
        area ? `Área de preparación: ${area}` : null,
        `Precio ${price} · Stock inicial ${stock}`,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'product.image_updated':
      return 'Foto del producto actualizada';
    case 'product.image_removed':
      return 'Foto del producto quitada';
    case 'user.avatar_updated':
      return 'Foto de perfil actualizada';
    case 'user.avatar_removed':
      return 'Foto de perfil quitada';
    case 'user.created': {
      const email = asString(meta.email);
      const role = asString(meta.roleName);
      const area = asString(meta.workAreaName) ?? asString(meta.areaName);
      return [email, role ? `Rol: ${role}` : null, area ? `Área de trabajo: ${area}` : null]
        .filter(Boolean)
        .join(' · ');
    }
    default:
      break;
  }
  if (action.startsWith('order.item.')) {
    const productName = asString(meta.productName);
    const quantity = meta.quantity !== undefined ? formatQuantityValue(meta.quantity) : null;
    const checkId = meta.checkId !== undefined ? `Cuenta N.° ${String(meta.checkId)}` : null;
    const reason = asString(meta.reason);
    return [
      productName ? `${productName}${quantity ? ` × ${quantity}` : ''}` : null,
      checkId,
      reason ? `Motivo: ${reason}` : null,
    ]
      .filter(Boolean)
      .join(' · ') || null;
  }
  return null;
}

export function describeHistoryItem(item: HistoryItemResponse): HistoryDisplay {
  const meta = isRecord(item.metadata) ? item.metadata : {};
  let title = ACTION_LABELS[item.action] ?? 'Actividad registrada';
  if (item.action === 'stock.adjusted' && meta.movementType === 'MERMA') {
    title = 'Registró una merma';
  }
  if (item.action === 'order.item.created') {
    title = meta.createdBy === 'staff' ? 'Registró un pedido' : 'Cliente creó un pedido';
  }
  const details = buildDetails(meta);
  return {
    title,
    subject: subjectFor(item, meta),
    summary: summaryFor(item.action, meta, details),
    details,
  };
}

export function friendlyIp(ip: string | null): string {
  if (!ip) return '—';
  if (ip === '::1' || ip === '127.0.0.1') return 'Equipo local';
  return ip;
}

export function technicalMetadata(metadata: unknown): string {
  if (metadata === null || metadata === undefined) return '';
  try {
    return JSON.stringify(metadata, null, 2);
  } catch {
    return String(metadata);
  }
}
