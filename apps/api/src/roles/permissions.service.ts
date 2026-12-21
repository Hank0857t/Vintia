import { Injectable } from '@nestjs/common';
import { PERMISSION_LEAF_KEYS, type PermissionKey } from '@vintia/shared';
import { PrismaService } from '../prisma/prisma.service';

interface RolePermissionCacheEntry {
  permissions: readonly PermissionKey[];
  expiresAt: number;
}

/** Tiempo de vida de la caché en memoria; además se invalida al editar un rol. */
const CACHE_TTL_MS = 60_000;

/** Filtra y ordena claves según el orden del árbol de permisos. */
export function sortLeafPermissionKeys(keys: Iterable<string>): PermissionKey[] {
  const granted = new Set(keys);
  return PERMISSION_LEAF_KEYS.filter((key) => granted.has(key));
}

/**
 * Caché de permisos por rol (en memoria).
 *
 * - Si el rol es de sistema (`isSystem`), siempre tiene todas las hojas.
 * - La caché se invalida explícitamente al crear, editar o eliminar roles
 *   (y al cambiar el rol de un usuario no hace falta: la caché es por rol).
 * - TTL corto como red de seguridad ante cambios hechos fuera de la API.
 * - IMPORTANTE: la caché vive en memoria de cada proceso. La invalidación al
 *   editar/eliminar un rol solo afecta a la instancia que atiende la petición;
 *   con varias instancias de la API habría que usar una caché compartida
 *   (Redis) o invalidación entre procesos. En el MVP se asume una sola instancia
 *   (el TTL de 60 s acota el desfase si se escala horizontalmente).
 */
@Injectable()
export class PermissionsService {
  private readonly cache = new Map<number, RolePermissionCacheEntry>();

  constructor(private readonly prisma: PrismaService) {}

  async getPermissionsForRole(roleId: number): Promise<readonly PermissionKey[]> {
    const now = Date.now();
    const cached = this.cache.get(roleId);
    if (cached && cached.expiresAt > now) {
      return cached.permissions;
    }

    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: {
        isSystem: true,
        permissions: { select: { permission: { select: { key: true } } } },
      },
    });

    let permissions: readonly PermissionKey[];
    if (!role) {
      permissions = [];
    } else if (role.isSystem) {
      permissions = [...PERMISSION_LEAF_KEYS];
    } else {
      permissions = sortLeafPermissionKeys(role.permissions.map((rp) => rp.permission.key));
    }

    this.cache.set(roleId, { permissions, expiresAt: now + CACHE_TTL_MS });
    return permissions;
  }

  /** Invalida la caché de un rol (llamar tras editar/eliminar el rol). */
  invalidateRole(roleId: number): void {
    this.cache.delete(roleId);
  }

  /** Vacía toda la caché de permisos. */
  invalidateAll(): void {
    this.cache.clear();
  }
}
