import { z } from 'zod';
import {
  AccountMode,
  ActorType,
  AttendanceStatus,
  CashMovementType,
  ClockMethod,
  GuideStatus,
  InventoryMovementType,
  OrderItemStatus,
  PaymentMethod,
  PurchaseStatus,
} from './enums';
import { isPermissionKey } from './permissions';

/**
 * Esquemas Zod compartidos entre la API (validación de DTOs) y los frontends
 * (formularios con React Hook Form + Zod). Las fechas viajan como ISO 8601 en
 * UTC y los días de negocio como `YYYY-MM-DD` en la zona horaria del local.
 */

// ---------- Helpers ----------

/** Valida que una cadena `YYYY-MM-DD` sea una fecha real del calendario. */
export function isValidDateOnly(value: string): boolean {
  const parts = value.split('-');
  if (parts.length !== 3) return false;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato YYYY-MM-DD.')
  .refine(isValidDateOnly, 'La fecha no existe en el calendario.');

/** Hora local en formato 24 h: "18:00", "02:30". */
export const hourMinuteSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Usa el formato HH:mm (24 horas).');

const isoDateTimeSchema = z
  .string()
  .datetime({ offset: true, message: 'Usa una fecha ISO 8601 válida (por ejemplo 2026-12-19T23:00:00.000Z).' });

/** Identificador numérico positivo que llega como string en rutas o query. */
export const positiveIntIdSchema = z.coerce.number().int().positive();

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const booleanQuerySchema = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

/** Clave de permiso hoja conocida (validada contra `@vintia/shared`). */
export const permissionKeySchema = z
  .string()
  .refine(isPermissionKey, { message: 'La clave de permiso no existe en el árbol de permisos.' });

// ---------- Autenticación ----------

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'Ingresa tu correo electrónico.')
    .email('Correo electrónico inválido.')
    .max(150),
  password: z.string().min(1, 'Ingresa tu contraseña.').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20, 'Token de refresco inválido.').max(4096),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const logoutSchema = z
  .object({
    refreshToken: z.string().min(20).max(4096).optional(),
  })
  .default({});
export type LogoutInput = z.infer<typeof logoutSchema>;

// ---------- Roles y permisos ----------

const roleDescriptionSchema = z
  .string()
  .trim()
  .max(250, 'La descripción no puede superar los 250 caracteres.')
  .nullable()
  .optional();

const rolePermissionsSchema = z
  .array(permissionKeySchema)
  .max(500)
  .transform((keys) => Array.from(new Set(keys)));

export const createRoleSchema = z.object({
  name: z.string().trim().min(2, 'El nombre del rol es obligatorio.').max(60),
  description: roleDescriptionSchema,
  permissions: rolePermissionsSchema.default([]),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre del rol es obligatorio.').max(60).optional(),
    description: roleDescriptionSchema,
    permissions: rolePermissionsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar.',
  });
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

// ---------- Usuarios ----------

const userEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Ingresa el correo electrónico.')
  .email('Correo electrónico inválido.')
  .max(150);

const userPasswordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres.')
  .max(100, 'La contraseña no puede superar los 100 caracteres.');

const branchIdsSchema = z
  .array(z.number().int().positive())
  .min(1, 'Selecciona al menos un local.')
  .max(50)
  .transform((ids) => Array.from(new Set(ids)));

export const createUserSchema = z.object({
  email: userEmailSchema,
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80),
  password: userPasswordSchema,
  roleId: z.number().int().positive(),
  workAreaId: z.number().int().positive().nullable().optional(),
  branchIds: branchIdsSchema.optional(),
  autoGuidesEnabled: z.boolean().optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    email: userEmailSchema.optional(),
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80).optional(),
    password: userPasswordSchema.optional(),
    roleId: z.number().int().positive().optional(),
    workAreaId: z.number().int().positive().nullable().optional(),
    branchIds: branchIdsSchema.optional(),
    autoGuidesEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar.',
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listUsersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  roleId: z.coerce.number().int().positive().optional(),
  isActive: booleanQuerySchema.optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

// ---------- Asistencia ----------

/**
 * Métodos que un usuario puede declarar al marcar. `AUTO` solo lo usa el
 * cierre automático del servidor; `MANUAL` es la marcación de un supervisor
 * por otro empleado y exige `userId` + motivo.
 */
export const attendanceClockMethodSchema = z.enum([
  ClockMethod.APP,
  ClockMethod.QR,
  ClockMethod.MANUAL,
]);

export const attendanceActionSchema = z
  .object({
    method: attendanceClockMethodSchema.default(ClockMethod.APP),
    qrCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'El código QR del local tiene 6 dígitos.')
      .optional(),
    userId: z.number().int().positive().optional(),
    note: z.string().trim().min(3, 'Indica un motivo (mínimo 3 caracteres).').max(300).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.method === ClockMethod.QR && !value.qrCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['qrCode'],
        message: 'Ingresa el código QR que se muestra en el local.',
      });
    }
    if (value.method === ClockMethod.MANUAL) {
      if (!value.userId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['userId'],
          message: 'Indica el usuario por el que realizas la marcación manual.',
        });
      }
      if (!value.note) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['note'],
          message: 'La marcación manual requiere un motivo.',
        });
      }
    } else if (value.userId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['userId'],
        message: 'Solo la marcación manual puede indicar otro usuario.',
      });
    }
  })
  // Permite llamar a los endpoints de marcación sin cuerpo (se asume APP).
  .default({ method: ClockMethod.APP });
export type AttendanceActionInput = z.infer<typeof attendanceActionSchema>;

export const correctAttendanceSchema = z
  .object({
    clockInAt: isoDateTimeSchema.optional(),
    clockOutAt: isoDateTimeSchema.nullable().optional(),
    status: z.nativeEnum(AttendanceStatus).optional(),
    note: z.string().trim().min(3, 'Indica el motivo de la corrección.').max(300),
  })
  .refine(
    (value) =>
      value.clockInAt !== undefined ||
      value.clockOutAt !== undefined ||
      value.status !== undefined,
    { message: 'Indica al menos un cambio: clockInAt, clockOutAt o status.' },
  );
export type CorrectAttendanceInput = z.infer<typeof correctAttendanceSchema>;

export const attendanceListQuerySchema = paginationQuerySchema.extend({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  userId: z.coerce.number().int().positive().optional(),
  status: z.nativeEnum(AttendanceStatus).optional(),
});
export type AttendanceListQuery = z.infer<typeof attendanceListQuerySchema>;

export const attendanceReportQuerySchema = z
  .object({
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type AttendanceReportQuery = z.infer<typeof attendanceReportQuerySchema>;

export const attendanceExportQuerySchema = z
  .object({
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    userId: z.coerce.number().int().positive().optional(),
    status: z.nativeEnum(AttendanceStatus).optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type AttendanceExportQuery = z.infer<typeof attendanceExportQuerySchema>;

// ---------- Turnos programados ----------

export const createShiftSchema = z
  .object({
    userId: z.number().int().positive(),
    workDate: dateOnlySchema,
    startTime: hourMinuteSchema,
    endTime: hourMinuteSchema,
    workAreaId: z.number().int().positive().nullable().optional(),
  })
  .refine((value) => value.startTime !== value.endTime, {
    message: 'La hora de inicio y la hora de fin no pueden ser iguales.',
  });
export type CreateShiftInput = z.infer<typeof createShiftSchema>;

export const createRecurringShiftsSchema = z
  .object({
    userId: z.number().int().positive(),
    from: dateOnlySchema,
    to: dateOnlySchema,
    daysOfWeek: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length, {
        message: 'No repitas días de la semana.',
      }),
    startTime: hourMinuteSchema,
    endTime: hourMinuteSchema,
    workAreaId: z.number().int().positive().nullable().optional(),
  })
  .refine((value) => value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  })
  .refine((value) => value.startTime !== value.endTime, {
    message: 'La hora de inicio y la hora de fin no pueden ser iguales.',
  });
export type CreateRecurringShiftsInput = z.infer<typeof createRecurringShiftsSchema>;

export const updateShiftSchema = z
  .object({
    userId: z.number().int().positive().optional(),
    workDate: dateOnlySchema.optional(),
    startTime: hourMinuteSchema.optional(),
    endTime: hourMinuteSchema.optional(),
    workAreaId: z.number().int().positive().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar.',
  });
export type UpdateShiftInput = z.infer<typeof updateShiftSchema>;

export const listShiftsQuerySchema = z
  .object({
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    userId: z.coerce.number().int().positive().optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type ListShiftsQuery = z.infer<typeof listShiftsQuerySchema>;

// ---------- Helpers de negocio (Fase 4) ----------

const MAX_MONEY = 999_999_999.99;
const MAX_QUANTITY = 99_999_999.999;

function hasAtMostDecimals(value: number, decimals: number): boolean {
  const factor = 10 ** decimals;
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-6;
}

/** Monto no negativo con hasta 2 decimales. */
const nonNegativeMoneySchema = z
  .number()
  .finite()
  .min(0, 'El monto no puede ser negativo.')
  .max(MAX_MONEY, 'El monto es demasiado grande.')
  .refine((value) => hasAtMostDecimals(value, 2), 'Usa como máximo 2 decimales.');

const positiveMoneySchema = nonNegativeMoneySchema.refine(
  (value) => value > 0,
  'El monto debe ser mayor a cero.',
);

/** Cantidad de stock no negativa con hasta 3 decimales. */
const nonNegativeQuantitySchema = z
  .number()
  .finite()
  .min(0, 'La cantidad no puede ser negativa.')
  .max(MAX_QUANTITY, 'La cantidad es demasiado grande.')
  .refine((value) => hasAtMostDecimals(value, 3), 'Usa como máximo 3 decimales.');

const positiveQuantitySchema = nonNegativeQuantitySchema.refine(
  (value) => value > 0,
  'La cantidad debe ser mayor a cero.',
);

const taxRateSchema = z
  .number()
  .finite()
  .min(0, 'La tasa no puede ser negativa.')
  .max(100, 'La tasa no puede superar 100 %.')
  .refine((value) => hasAtMostDecimals(value, 2), 'Usa como máximo 2 decimales.');

/** Texto opcional que se normaliza a `null` cuando llega vacío. */
function nullableText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `No puede superar los ${max} caracteres.`)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();
}

const optionalPositiveIdSchema = z.number().int().positive().nullable().optional();

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Indica un motivo (mínimo 3 caracteres).')
  .max(300, 'El motivo no puede superar los 300 caracteres.');

function hasAtLeastOneKey(value: Record<string, unknown>): boolean {
  return Object.keys(value).length > 0;
}

// ---------- Inventario: categorías, marcas y proveedores ----------

export const catalogListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  isActive: booleanQuerySchema.optional(),
});
export type CatalogListQuery = z.infer<typeof catalogListQuerySchema>;

export const createCategorySchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80),
  description: nullableText(250),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80).optional(),
    description: nullableText(250),
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const createBrandSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80),
});
export type CreateBrandInput = z.infer<typeof createBrandSchema>;

export const updateBrandSchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(80).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(120),
  taxId: nullableText(20),
  contactName: nullableText(120),
  phone: nullableText(30),
  email: z
    .string()
    .trim()
    .email('Correo electrónico inválido.')
    .max(150)
    .nullable()
    .optional(),
  address: nullableText(250),
});
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

export const updateSupplierSchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(120).optional(),
    taxId: nullableText(20),
    contactName: nullableText(120),
    phone: nullableText(30),
    email: z
      .string()
      .trim()
      .email('Correo electrónico inválido.')
      .max(150)
      .nullable()
      .optional(),
    address: nullableText(250),
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

// ---------- Inventario: áreas de preparación ----------

export const areaColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'El color debe ser hexadecimal (#RRGGBB).');

export const createAreaSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(60),
  color: areaColorSchema.optional(),
});
export type CreateAreaInput = z.infer<typeof createAreaSchema>;

export const updateAreaSchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(60).optional(),
    color: areaColorSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateAreaInput = z.infer<typeof updateAreaSchema>;

// ---------- Personal: áreas de trabajo ----------

export const createWorkAreaSchema = z.object({
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(60),
});
export type CreateWorkAreaInput = z.infer<typeof createWorkAreaSchema>;

export const updateWorkAreaSchema = z
  .object({
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(60).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateWorkAreaInput = z.infer<typeof updateWorkAreaSchema>;

// ---------- Inventario: productos ----------

export const createProductSchema = z.object({
  categoryId: z.number().int().positive(),
  brandId: optionalPositiveIdSchema,
  name: z.string().trim().min(2, 'El nombre es obligatorio.').max(120),
  sku: nullableText(50),
  barcode: nullableText(60),
  description: nullableText(500),
  areaId: z.number().int().positive(),
  salePrice: nonNegativeMoneySchema,
  priceIncludesIgv: z.boolean().default(true),
  /** Si se omite, se usa el IGV configurado en el local (`LocalSettings.taxRate`). */
  taxRate: taxRateSchema.optional(),
  cost: nonNegativeMoneySchema.default(0),
  unit: z.string().trim().min(1).max(20).default('UNIDAD'),
  /** Stock mínimo en el local de la petición. */
  minStock: nonNegativeQuantitySchema.default(0),
  /** Stock inicial en el local de la petición (genera un movimiento AJUSTE). */
  initialStock: nonNegativeQuantitySchema.default(0),
  initialStockReason: z.string().trim().min(3).max(200).optional(),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({
    categoryId: z.number().int().positive().optional(),
    brandId: optionalPositiveIdSchema,
    name: z.string().trim().min(2, 'El nombre es obligatorio.').max(120).optional(),
    sku: nullableText(50),
    barcode: nullableText(60),
    description: nullableText(500),
    areaId: z.number().int().positive().optional(),
    salePrice: nonNegativeMoneySchema.optional(),
    priceIncludesIgv: z.boolean().optional(),
    taxRate: taxRateSchema.optional(),
    cost: nonNegativeMoneySchema.optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    /** Stock mínimo en el local de la petición. */
    minStock: nonNegativeQuantitySchema.optional(),
    isActive: z.boolean().optional(),
    priceChangeReason: z.string().trim().min(3).max(200).optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const listProductsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  brandId: z.coerce.number().int().positive().optional(),
  areaId: z.coerce.number().int().positive().optional(),
  isActive: booleanQuerySchema.optional(),
});
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

// ---------- Inventario: compras ----------

const purchaseItemSchema = z.object({
  productId: z.number().int().positive(),
  quantity: positiveQuantitySchema,
  unitCost: nonNegativeMoneySchema,
});

export const createPurchaseSchema = z.object({
  supplierId: z.number().int().positive(),
  documentNumber: nullableText(60),
  notes: nullableText(500),
  items: z
    .array(purchaseItemSchema)
    .min(1, 'Agrega al menos un producto a la compra.')
    .max(200)
    .refine(
      (items) => new Set(items.map((item) => item.productId)).size === items.length,
      'Un producto no puede repetirse en la misma compra.',
    ),
});
export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;

export const listPurchasesQuerySchema = paginationQuerySchema
  .extend({
    supplierId: z.coerce.number().int().positive().optional(),
    status: z.nativeEnum(PurchaseStatus).optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>;

export const annulPurchaseSchema = z.object({
  reason: reasonSchema,
});
export type AnnulPurchaseInput = z.infer<typeof annulPurchaseSchema>;

// ---------- Inventario: stock y ajustes ----------

export const listStockQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  isActive: booleanQuerySchema.optional(),
  onlyLow: booleanQuerySchema.optional(),
});
export type ListStockQuery = z.infer<typeof listStockQuerySchema>;

export const adjustStockSchema = z
  .object({
    productId: z.number().int().positive(),
    movementType: z.enum([InventoryMovementType.AJUSTE, InventoryMovementType.MERMA]),
    direction: z.enum(['ENTRADA', 'SALIDA']).optional(),
    quantity: positiveQuantitySchema,
    reason: reasonSchema,
  })
  .superRefine((value, ctx) => {
    if (value.movementType === InventoryMovementType.AJUSTE && !value.direction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['direction'],
        message: 'Indica si el ajuste aumenta (ENTRADA) o reduce (SALIDA) el stock.',
      });
    }
    if (value.movementType === InventoryMovementType.MERMA && value.direction === 'ENTRADA') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['direction'],
        message: 'Una merma siempre reduce el stock.',
      });
    }
  });
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

export const listAdjustmentsQuerySchema = paginationQuerySchema
  .extend({
    productId: z.coerce.number().int().positive().optional(),
    type: z.enum(['AJUSTE', 'MERMA']).optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type ListAdjustmentsQuery = z.infer<typeof listAdjustmentsQuerySchema>;

// ---------- Caja ----------

export const openCashRegisterSchema = z.object({
  initialAmount: nonNegativeMoneySchema,
});
export type OpenCashRegisterInput = z.infer<typeof openCashRegisterSchema>;

export const closeCashRegisterSchema = z.object({
  countedAmount: nonNegativeMoneySchema,
  closingNote: nullableText(300),
});
export type CloseCashRegisterInput = z.infer<typeof closeCashRegisterSchema>;

export const createCashMovementSchema = z.object({
  type: z.nativeEnum(CashMovementType),
  amount: positiveMoneySchema,
  concept: z.string().trim().min(3, 'Indica el concepto (mínimo 3 caracteres).').max(120),
  reason: reasonSchema,
});
export type CreateCashMovementInput = z.infer<typeof createCashMovementSchema>;

export const listCashMovementsQuerySchema = paginationQuerySchema
  .extend({
    cashRegisterId: z.coerce.number().int().positive().optional(),
    type: z.nativeEnum(CashMovementType).optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type ListCashMovementsQuery = z.infer<typeof listCashMovementsQuerySchema>;

// ---------- Mesas, sesiones y cuentas ----------

export const createTableSchema = z.object({
  number: z.string().trim().min(1, 'El número de mesa es obligatorio.').max(20),
  name: nullableText(80),
  zone: nullableText(60),
  capacity: z.number().int().positive().max(100).nullable().optional(),
  assignedWaiterId: optionalPositiveIdSchema,
});
export type CreateTableInput = z.infer<typeof createTableSchema>;

export const updateTableSchema = z
  .object({
    number: z.string().trim().min(1, 'El número de mesa es obligatorio.').max(20).optional(),
    name: nullableText(80),
    zone: nullableText(60),
    capacity: z.number().int().positive().max(100).nullable().optional(),
    assignedWaiterId: optionalPositiveIdSchema,
    isActive: z.boolean().optional(),
  })
  .refine(hasAtLeastOneKey, { message: 'Envía al menos un campo para actualizar.' });
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

export const openSessionSchema = z
  .object({
    accountMode: z.nativeEnum(AccountMode).default(AccountMode.SHARED),
  })
  .default({ accountMode: AccountMode.SHARED });
export type OpenSessionInput = z.infer<typeof openSessionSchema>;

export const updateSessionSchema = z.object({
  accountMode: z.nativeEnum(AccountMode),
});
export type UpdateSessionInput = z.infer<typeof updateSessionSchema>;

export const closeSessionSchema = z
  .object({
    reason: nullableText(300),
  })
  .default({});
export type CloseSessionInput = z.infer<typeof closeSessionSchema>;

export const splitCheckSchema = z
  .object({
    label: nullableText(80),
  })
  .default({});
export type SplitCheckInput = z.infer<typeof splitCheckSchema>;

export const moveItemsSchema = z
  .object({
    fromCheckId: z.number().int().positive(),
    toCheckId: z.number().int().positive(),
    orderItemIds: z
      .array(z.number().int().positive())
      .min(1, 'Selecciona al menos un ítem.')
      .max(200)
      .transform((ids) => Array.from(new Set(ids))),
  })
  .refine((value) => value.fromCheckId !== value.toCheckId, {
    message: 'Las cuentas de origen y destino deben ser distintas.',
  });
export type MoveItemsInput = z.infer<typeof moveItemsSchema>;

export const chargeCheckSchema = z.object({
  method: z.nativeEnum(PaymentMethod),
  amount: positiveMoneySchema.optional(),
  reference: nullableText(100),
});
export type ChargeCheckInput = z.infer<typeof chargeCheckSchema>;

// ---------- Pedidos ----------

const orderItemInputSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().int().min(1, 'La cantidad mínima es 1.').max(999),
  notes: nullableText(300),
});

export const createOrderSchema = z.object({
  checkId: z.number().int().positive().optional(),
  items: z
    .array(orderItemInputSchema)
    .min(1, 'Agrega al menos un producto al pedido.')
    .max(100),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const listOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.nativeEnum(OrderItemStatus).optional(),
  sessionId: z.coerce.number().int().positive().optional(),
  checkId: z.coerce.number().int().positive().optional(),
  tableId: z.coerce.number().int().positive().optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

export const reassignOrderSchema = z.object({
  userId: z.number().int().positive(),
});
export type ReassignOrderInput = z.infer<typeof reassignOrderSchema>;

export const orderReasonSchema = z.object({
  reason: reasonSchema,
});
export type OrderReasonInput = z.infer<typeof orderReasonSchema>;

// ---------- App del cliente (endpoints públicos / invitados) ----------

export const guestJoinSchema = z.object({
  alias: z
    .string()
    .trim()
    .min(2, 'Escribe tu nombre o alias (mínimo 2 caracteres).')
    .max(40, 'El alias no puede superar los 40 caracteres.'),
  /** Opcional: el QR identifica la mesa; si se envía, se valida contra la sesión abierta. */
  pin: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'El PIN de la mesa tiene 4 dígitos.')
    .optional(),
  deviceId: z
    .string()
    .trim()
    .min(8, 'Identificador de dispositivo inválido.')
    .max(100, 'Identificador de dispositivo inválido.'),
  ageConfirmed: z.boolean().refine((value) => value, {
    message: 'Debes declarar que eres mayor de 18 años.',
  }),
});
export type GuestJoinInput = z.infer<typeof guestJoinSchema>;

export const createGuestOrderSchema = z.object({
  items: createOrderSchema.shape.items,
});
export type CreateGuestOrderInput = z.infer<typeof createGuestOrderSchema>;

/** Solicitud de un cliente para que el personal abra una mesa libre desde el QR. */
export const tableOpenRequestSchema = z.object({
  alias: guestJoinSchema.shape.alias,
  deviceId: guestJoinSchema.shape.deviceId,
  ageConfirmed: z.boolean().refine((value) => value, {
    message: 'Debes declarar que eres mayor de 18 años.',
  }),
  items: createOrderSchema.shape.items,
});
export type TableOpenRequestInput = z.infer<typeof tableOpenRequestSchema>;

// ---------- Notificaciones (personal) ----------

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url('La suscripción Push no es válida.').max(2000),
  keys: z.object({
    p256dh: z.string().min(1).max(500),
    auth: z.string().min(1).max(500),
  }),
  deviceId: z.string().trim().min(4).max(120),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url('La suscripción Push no es válida.').max(2000),
});
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>;

// ---------- Configuración del local ----------

export const activeClockMethodSchema = z.enum([
  ClockMethod.APP,
  ClockMethod.QR,
  ClockMethod.MANUAL,
]);

export const primaryColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Usa un color hexadecimal de 6 dígitos (#RRGGBB).');

export const brandLogoUrlSchema = z
  .string()
  .trim()
  .max(500, 'La URL del logo es demasiado larga.')
  .regex(
    /^(\/api\/uploads\/branding\/[A-Za-z0-9._-]+|https?:\/\/[^\s"'<>]+)$/,
    'El logo debe ser un archivo subido al local o una URL http(s) válida.',
  )
  .nullable();

export const uploadBrandLogoSchema = z.object({
  dataUrl: z
    .string()
    .min(30, 'El archivo del logo es inválido.')
    .max(3_000_000, 'El logo supera el tamaño máximo permitido (2 MB).'),
});
export type UploadBrandLogoInput = z.infer<typeof uploadBrandLogoSchema>;

export const updateLocalSettingsSchema = z
  .object({
    businessName: nullableText(120),
    tradeName: nullableText(120),
    taxId: nullableText(20),
    fiscalAddress: nullableText(250),
    logoUrl: brandLogoUrlSchema.optional(),
    primaryColor: primaryColorSchema.optional(),
    taxRate: taxRateSchema.optional(),
    requireOrderConfirmation: z.boolean().optional(),
    customerCancelWindowMinutes: z
      .number()
      .int('Usa un número entero de minutos.')
      .min(0, 'No puede ser negativo.')
      .max(60, 'Máximo 60 minutos.')
      .optional(),
    pendingEscalationMinutes: z
      .number()
      .int('Usa un número entero de minutos.')
      .min(0, 'Usa 0 para desactivar el escalamiento.')
      .max(1440, 'Máximo 1440 minutos.')
      .optional(),
    pendingOrderTtlMinutes: z
      .number()
      .int('Usa un número entero de minutos.')
      .min(0, 'Usa 0 para desactivar el vencimiento de pedidos.')
      .max(1440, 'Máximo 1440 minutos.')
      .optional(),
    autoCloseToleranceMinutes: z
      .number()
      .int('Usa un número entero de minutos.')
      .min(0, 'No puede ser negativo.')
      .max(240, 'Máximo 240 minutos.')
      .optional(),
    activeClockMethods: z
      .array(activeClockMethodSchema)
      .min(1, 'Selecciona al menos un método de marcación.')
      .max(3)
      .transform((methods) => Array.from(new Set(methods)))
      .optional(),
    blockQrOrdersWithoutStaff: z.boolean().optional(),
    autoGuidesEnabled: z.boolean().optional(),
    attendanceQrRotationSeconds: z
      .number()
      .int('Usa un número entero de segundos.')
      .min(5, 'Mínimo 5 segundos.')
      .max(300, 'Máximo 300 segundos.')
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Envía al menos un campo para actualizar.',
  });
export type UpdateLocalSettingsInput = z.infer<typeof updateLocalSettingsSchema>;

// ---------- Historial (Módulo 10) ----------

const historyRangeFields = {
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
};

const historyFilterFields = {
  ...historyRangeFields,
  userId: z.coerce.number().int().positive().optional(),
  actorType: z.nativeEnum(ActorType).optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(100).optional(),
  tableId: z.coerce.number().int().positive().optional(),
  sessionId: z.coerce.number().int().positive().optional(),
  cashRegisterId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(100).optional(),
};

export const historyListQuerySchema = z
  .object({
    ...historyFilterFields,
    ...paginationQuerySchema.shape,
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type HistoryListQuery = z.infer<typeof historyListQuerySchema>;

export const historyExportQuerySchema = z
  .object({
    ...historyFilterFields,
    /** `mine` fuerza la exportación al usuario autenticado (pantalla Mi historial). */
    scope: z.enum(['all', 'mine']).optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type HistoryExportQuery = z.infer<typeof historyExportQuerySchema>;

// ---------- Dashboard (Módulo 11) ----------

export const dashboardRangeQuerySchema = z
  .object(historyRangeFields)
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type DashboardRangeQuery = z.infer<typeof dashboardRangeQuerySchema>;

export const dashboardSalesGroupBySchema = z.enum(['day', 'week', 'month', 'hour', 'table']);
export type DashboardSalesGroupBy = z.infer<typeof dashboardSalesGroupBySchema>;

export const dashboardSalesQuerySchema = z
  .object({
    ...historyRangeFields,
    groupBy: dashboardSalesGroupBySchema.default('day'),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type DashboardSalesQuery = z.infer<typeof dashboardSalesQuerySchema>;

export const dashboardPurchasesQuerySchema = z
  .object({
    ...historyRangeFields,
    groupBy: z.enum(['day', 'week', 'month']).default('day'),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type DashboardPurchasesQuery = z.infer<typeof dashboardPurchasesQuerySchema>;

export const dashboardTopProductsQuerySchema = z
  .object({
    ...historyRangeFields,
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'La fecha "desde" no puede ser posterior a la fecha "hasta".',
  });
export type DashboardTopProductsQuery = z.infer<typeof dashboardTopProductsQuerySchema>;

// ---------- Guías (Módulo 12) ----------

export const guideProgressInputSchema = z.object({
  guideId: z
    .string()
    .trim()
    .min(1, 'El identificador de la guía es obligatorio.')
    .max(100, 'Identificador de guía demasiado largo.')
    .regex(/^[a-z0-9-]+$/, 'Usa solo minúsculas, números y guiones.'),
  version: z.number().int().positive('La versión debe ser un entero positivo.'),
  status: z.enum([GuideStatus.COMPLETED, GuideStatus.SKIPPED]),
});
export type GuideProgressInput = z.infer<typeof guideProgressInputSchema>;
