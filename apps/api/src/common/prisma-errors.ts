import { Prisma } from '@prisma/client';

/** Indica si un error de Prisma corresponde a una violación de restricción única (P2002). */
export function isPrismaUniqueError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
