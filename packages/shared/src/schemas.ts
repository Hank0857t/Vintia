import { z } from 'zod';
import {
  AttendanceStatus,
  ClockMethod,
  PreparationArea,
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
  preparationArea: z.nativeEnum(PreparationArea).nullable().optional(),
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
    preparationArea: z.nativeEnum(PreparationArea).nullable().optional(),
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
    area: z.nativeEnum(PreparationArea).nullable().optional(),
  })
  .refine((value) => value.startTime !== value.endTime, {
    message: 'La hora de inicio y la hora de fin no pueden ser iguales.',
  });
export type CreateShiftInput = z.infer<typeof createShiftSchema>;

export const updateShiftSchema = z
  .object({
    userId: z.number().int().positive().optional(),
    workDate: dateOnlySchema.optional(),
    startTime: hourMinuteSchema.optional(),
    endTime: hourMinuteSchema.optional(),
    area: z.nativeEnum(PreparationArea).nullable().optional(),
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
