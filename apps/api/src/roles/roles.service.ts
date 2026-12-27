import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PERMISSION_LEAF_KEYS,
  type CreateRoleInput,
  type PermissionKey,
  type UpdateRoleInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { missingPermissions } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';
import { isPrismaForeignKeyError, isPrismaUniqueError } from '../common/prisma-errors';
import { lockRoleName, lockRoleRow } from '../common/prisma-locks';
import { ActivityService } from '../activity/activity.service';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService, sortLeafPermissionKeys } from './permissions.service';
import { OutboxService } from '../common/outbox/outbox.service';

export interface RoleResponse {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
  permissions: PermissionKey[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PermissionNodeResponse {
  id: number;
  key: string;
  name: string;
  sortOrder: number;
  isLeaf: boolean;
  children: PermissionNodeResponse[];
}

type RoleWithRelations = Prisma.RoleGetPayload<{
  include: {
    permissions: { select: { permission: { select: { key: true } } } };
    _count: { select: { users: true } };
  };
}>;

const roleInclude = {
  permissions: { select: { permission: { select: { key: true } } } },
  _count: { select: { users: true } },
} satisfies Prisma.RoleInclude;

function normalizeDescription(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reglas de roles:
 * - El rol de sistema (Administrador) no se puede editar ni eliminar.
 * - Solo se guardan permisos hoja en `RolePermission` (validados contra el
 *   árbol de `@vintia/shared`).
 * - Solo un actor con los permisos necesarios puede otorgar permisos (no se
 *   puede conceder lo que no se tiene) ni tocar roles de mayor alcance.
 * - El nombre es único sin distinguir mayúsculas (lock por nombre + índice
 *   único funcional en la base).
 * - Toda edición invalida la caché de permisos y emite `permissions.updated`.
 * - Cada cambio y su fila en `ActivityLog` se confirman en la misma transacción.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
    private readonly outbox: OutboxService,
    private readonly activity: ActivityService,
  ) {}

  async list(): Promise<RoleResponse[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: roleInclude,
    });
    return roles.map((role) => this.toRoleResponse(role));
  }

  async getById(id: number): Promise<RoleResponse> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: roleInclude,
    });
    if (!role) {
      throw new NotFoundException('El rol no existe.');
    }
    return this.toRoleResponse(role);
  }

  async create(
    input: CreateRoleInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<RoleResponse> {
    const name = input.name.trim();
    const description = normalizeDescription(input.description);
    const permissionKeys = sortLeafPermissionKeys(input.permissions);
    this.assertCanGrantPermissions(actor, permissionKeys);

    let roleId: number;
    try {
      roleId = await this.prisma.$transaction(async (tx) => {
        await lockRoleName(tx, name);
        await this.assertNameAvailable(tx, name);
        const permissionIds = await this.resolvePermissionIds(permissionKeys, tx);
        const role = await tx.role.create({
          data: { name, description, isSystem: false },
          select: { id: true },
        });
        if (permissionIds.length > 0) {
          await tx.rolePermission.createMany({
            data: permissionIds.map((permissionId) => ({
              roleId: role.id,
              permissionId,
            })),
            skipDuplicates: true,
          });
        }
        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'role.created',
            entityType: 'Role',
            entityId: String(role.id),
            metadata: {
              name,
              description,
              permissionCount: permissionKeys.length,
              permissions: permissionKeys,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
        return role.id;
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un rol con ese nombre.');
      }
      throw error;
    }

    return this.getById(roleId);
  }

  async update(
    id: number,
    input: UpdateRoleInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<RoleResponse> {
    let result: { changed: boolean; role: RoleWithRelations };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        if (!(await lockRoleRow(tx, id))) {
          throw new NotFoundException('El rol no existe.');
        }
        const role = await tx.role.findUnique({
          where: { id },
          include: roleInclude,
        });
        if (!role) {
          throw new NotFoundException('El rol no existe.');
        }
        if (role.isSystem) {
          throw new ForbiddenException('El rol de sistema no se puede editar.');
        }

        const name = input.name !== undefined ? input.name.trim() : role.name;
        const description =
          input.description !== undefined
            ? normalizeDescription(input.description)
            : role.description;

        const previousKeys = sortLeafPermissionKeys(
          role.permissions.map((rp) => rp.permission.key),
        );
        const permissionsChanged = input.permissions !== undefined;
        const nextKeys = permissionsChanged
          ? sortLeafPermissionKeys(input.permissions ?? [])
          : previousKeys;

        // Un actor no puede tocar roles con permisos que él no tiene ni conceder permisos nuevos.
        this.assertCanGrantPermissions(actor, previousKeys);
        this.assertCanGrantPermissions(actor, nextKeys);

        const changedFields: string[] = [];
        if (name !== role.name) changedFields.push('name');
        if (description !== role.description) changedFields.push('description');
        if (permissionsChanged) changedFields.push('permissions');

        if (changedFields.length === 0) {
          return { changed: false, role };
        }

        if (name !== role.name) {
          await lockRoleName(tx, name);
          await this.assertNameAvailable(tx, name, role.id);
        }

        await tx.role.update({
          where: { id },
          data: { name, description },
        });

        if (permissionsChanged) {
          const permissionIds = await this.resolvePermissionIds(nextKeys, tx);
          await tx.rolePermission.deleteMany({ where: { roleId: id } });
          if (permissionIds.length > 0) {
            await tx.rolePermission.createMany({
              data: permissionIds.map((permissionId) => ({
                roleId: id,
                permissionId,
              })),
              skipDuplicates: true,
            });
          }
        }

        const previousSet = new Set(previousKeys);
        const nextSet = new Set(nextKeys);
        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'role.updated',
            entityType: 'Role',
            entityId: String(id),
            metadata: {
              name,
              previousName: role.name,
              changedFields,
              permissionsAdded: nextKeys.filter((key) => !previousSet.has(key)),
              permissionsRemoved: previousKeys.filter((key) => !nextSet.has(key)),
              permissionsCount: nextKeys.length,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );

        const updated = await tx.role.findUniqueOrThrow({
          where: { id },
          include: roleInclude,
        });
        return { changed: true, role: updated };
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un rol con ese nombre.');
      }
      throw error;
    }

    if (!result.changed) {
      return this.toRoleResponse(result.role);
    }

    // La caché se invalida antes de avisar a los clientes.
    this.permissionsService.invalidateRole(id);

    const permissionsEvent: PermissionsUpdatedEvent = {
      roleId: id,
      reason: 'role.updated',
      updatedAt: new Date().toISOString(),
    };
    await this.outbox.enqueue(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);

    return this.toRoleResponse(result.role);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    try {
      await this.prisma.$transaction(async (tx) => {
        if (!(await lockRoleRow(tx, id))) {
          throw new NotFoundException('El rol no existe.');
        }
        const role = await tx.role.findUnique({
          where: { id },
          include: roleInclude,
        });
        if (!role) {
          throw new NotFoundException('El rol no existe.');
        }
        if (role.isSystem) {
          throw new ForbiddenException('El rol de sistema no se puede eliminar.');
        }
        this.assertCanGrantPermissions(
          actor,
          sortLeafPermissionKeys(role.permissions.map((rp) => rp.permission.key)),
        );
        if (role._count.users > 0) {
          throw new ConflictException(
            'No se puede eliminar un rol que tiene usuarios asignados. Cámbiales el rol primero.',
          );
        }

        await tx.role.delete({ where: { id } });
        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'role.deleted',
            entityType: 'Role',
            entityId: String(id),
            metadata: {
              name: role.name,
              description: role.description,
              permissionCount: role.permissions.length,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
      });
    } catch (error: unknown) {
      if (isPrismaForeignKeyError(error)) {
        throw new ConflictException(
          'No se puede eliminar un rol que tiene usuarios asignados. Cámbiales el rol primero.',
        );
      }
      throw error;
    }
    this.permissionsService.invalidateRole(id);

    const permissionsEvent: PermissionsUpdatedEvent = {
      roleId: id,
      reason: 'role.deleted',
      updatedAt: new Date().toISOString(),
    };
    await this.outbox.enqueue(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);

    return { success: true, id };
  }

  /** Árbol completo de permisos para la pantalla de roles y la caché del frontend. */
  async getPermissionTree(): Promise<PermissionNodeResponse[]> {
    const rows = await this.prisma.permission.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, key: true, name: true, parentId: true, sortOrder: true },
    });

    const nodes = new Map<number, PermissionNodeResponse>();
    for (const row of rows) {
      nodes.set(row.id, {
        id: row.id,
        key: row.key,
        name: row.name,
        sortOrder: row.sortOrder,
        isLeaf: true,
        children: [],
      });
    }

    const roots: PermissionNodeResponse[] = [];
    for (const row of rows) {
      const node = nodes.get(row.id);
      if (!node) continue;
      if (row.parentId === null) {
        roots.push(node);
        continue;
      }
      const parent = nodes.get(row.parentId);
      if (parent) {
        parent.isLeaf = false;
        parent.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  private toRoleResponse(role: RoleWithRelations): RoleResponse {
    const permissions: PermissionKey[] = role.isSystem
      ? [...PERMISSION_LEAF_KEYS]
      : sortLeafPermissionKeys(role.permissions.map((rp) => rp.permission.key));

    return {
      id: role.id,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      userCount: role._count.users,
      permissionCount: permissions.length,
      permissions,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    };
  }

  private assertCanGrantPermissions(actor: AuthUser, keys: readonly PermissionKey[]): void {
    const missing = missingPermissions(actor, keys);
    if (missing.length > 0) {
      throw new ForbiddenException(
        `No puedes gestionar permisos que no tienes: ${missing.join(', ')}.`,
      );
    }
  }

  private async assertNameAvailable(
    client: Prisma.TransactionClient,
    name: string,
    excludeId?: number,
  ): Promise<void> {
    const where: Prisma.RoleWhereInput = {
      name: { equals: name, mode: 'insensitive' },
    };
    if (excludeId !== undefined) {
      where.id = { not: excludeId };
    }
    const existing = await client.role.findFirst({
      where,
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Ya existe un rol con ese nombre.');
    }
  }

  private async resolvePermissionIds(
    keys: readonly PermissionKey[],
    client: Prisma.TransactionClient,
  ): Promise<number[]> {
    if (keys.length === 0) return [];

    const rows = await client.permission.findMany({
      where: { key: { in: [...keys] } },
      select: { id: true, key: true },
    });
    const found = new Set(rows.map((row) => row.key));
    const missing = keys.filter((key) => !found.has(key));
    if (missing.length > 0) {
      throw new BadRequestException(
        `El árbol de permisos está desactualizado; faltan estas claves en la base: ${missing.join(', ')}. Ejecuta el seed de permisos.`,
      );
    }
    return rows.map((row) => row.id);
  }
}
