import { Prisma } from '@prisma/client';

/** Indica si un error de Prisma corresponde a una violación de restricción única (P2002). */
export function isPrismaUniqueError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Indica si un error de Prisma corresponde a una llave foránea inválida (P2003). */
export function isPrismaForeignKeyError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003';
}
