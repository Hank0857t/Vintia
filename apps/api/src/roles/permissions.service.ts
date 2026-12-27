import { Injectable, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../common/redis/redis.service';
import { PERMISSION_LEAF_KEYS, type PermissionKey } from '@vintia/shared';
import { PrismaService } from '../prisma/prisma.service';

interface RolePermissionCacheEntry {
  permissions: readonly PermissionKey[];
  expiresAt: number;
}

/** Tiempo de vida de la cache en memoria; ademas se invalida al editar un rol. */
const CACHE_TTL_MS = 60_000;
const PERMISSIONS_INVALIDATE_CHANNEL = 'vintia:permissions:invalidate';

/** Filtra y ordena claves segun el orden del arbol de permisos. */
export function sortLeafPermissionKeys(keys: Iterable<string>): PermissionKey[] {
  const granted = new Set(keys);
  return PERMISSION_LEAF_KEYS.filter((key) => granted.has(key));
}

/**
 * Cache de permisos por rol (en memoria, invalidada entre instancias via Redis).
 *
 * - Si el rol es de sistema (`isSystem`), siempre tiene todas las hojas.
 * - La cache se invalida al crear, editar o eliminar roles; con `REDIS_URL`
 *   configurada se publica el aviso para que todas las instancias limpien su
 *   copia local de inmediato.
 * - TTL corto como red de seguridad ante cambios hechos fuera de la API.
 */
@Injectable()
export class PermissionsService implements OnModuleInit {
  private readonly cache = new Map<number, RolePermissionCacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    this.redis.subscribe(PERMISSIONS_INVALIDATE_CHANNEL, (message) => {
      try {
        const parsed: unknown = JSON.parse(message);
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'roleId' in parsed &&
          typeof parsed.roleId === 'number'
        ) {
          this.cache.delete(parsed.roleId);
        } else {
          this.cache.clear();
        }
      } catch {
        this.cache.clear();
      }
    });
  }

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

  /** Invalida la cache de un rol en esta instancia y en las demas. */
  invalidateRole(roleId: number): void {
    this.cache.delete(roleId);
    void this.redis.publish(PERMISSIONS_INVALIDATE_CHANNEL, JSON.stringify({ roleId }));
  }

  /** Vacia toda la cache de permisos en esta instancia y en las demas. */
  invalidateAll(): void {
    this.cache.clear();
    void this.redis.publish(PERMISSIONS_INVALIDATE_CHANNEL, '{}');
  }
}
