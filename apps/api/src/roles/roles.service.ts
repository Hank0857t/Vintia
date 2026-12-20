import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import {
  PERMISSION_LEAF_KEYS,
  type CreateRoleInput,
  type PermissionKey,
  type UpdateRoleInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type ManagementEvent,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';
import { isPrismaUniqueError } from '../common/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService, sortLeafPermissionKeys } from './permissions.service';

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
 * - Toda edición invalida la caché de permisos y emite `permissions.updated`.
 * - Cada cambio queda en `ActivityLog` vía evento de dominio.
 */
@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
    private readonly eventEmitter: EventEmitter2,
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
    await this.assertNameAvailable(name);

    const permissionKeys = sortLeafPermissionKeys(input.permissions);

    let roleId: number;
    try {
      roleId = await this.prisma.$transaction(async (tx) => {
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
        return role.id;
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un rol con ese nombre.');
      }
      throw error;
    }

    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: roleId,
      metadata: {
        name,
        description,
        permissionCount: permissionKeys.length,
        permissions: permissionKeys,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.ROLE_CREATED, event);

    return this.getById(roleId);
  }

  async update(
    id: number,
    input: UpdateRoleInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<RoleResponse> {
    const role = await this.prisma.role.findUnique({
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

    if (name !== role.name) {
      await this.assertNameAvailable(name, role.id);
    }

    const previousKeys = sortLeafPermissionKeys(
      role.permissions.map((rp) => rp.permission.key),
    );
    const permissionsChanged = input.permissions !== undefined;
    const nextKeys = permissionsChanged
      ? sortLeafPermissionKeys(input.permissions ?? [])
      : previousKeys;

    const changedFields: string[] = [];
    if (name !== role.name) changedFields.push('name');
    if (description !== role.description) changedFields.push('description');
    if (permissionsChanged) changedFields.push('permissions');

    if (changedFields.length === 0) {
      return this.toRoleResponse(role);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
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
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un rol con ese nombre.');
      }
      throw error;
    }

    // La caché se invalida antes de avisar a los clientes.
    this.permissionsService.invalidateRole(id);

    const previousSet = new Set(previousKeys);
    const nextSet = new Set(nextKeys);
    const permissionsAdded = nextKeys.filter((key) => !previousSet.has(key));
    const permissionsRemoved = previousKeys.filter((key) => !nextSet.has(key));

    const permissionsEvent: PermissionsUpdatedEvent = {
      roleId: id,
      reason: 'role.updated',
      updatedAt: new Date().toISOString(),
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);

    const auditEvent: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: id,
      metadata: {
        name,
        previousName: role.name,
        changedFields,
        permissionsAdded,
        permissionsRemoved,
        permissionsCount: nextKeys.length,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.ROLE_UPDATED, auditEvent);

    return this.getById(id);
  }

  async remove(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: roleInclude,
    });
    if (!role) {
      throw new NotFoundException('El rol no existe.');
    }
    if (role.isSystem) {
      throw new ForbiddenException('El rol de sistema no se puede eliminar.');
    }
    if (role._count.users > 0) {
      throw new ConflictException(
        'No se puede eliminar un rol que tiene usuarios asignados. Cámbiales el rol primero.',
      );
    }

    await this.prisma.role.delete({ where: { id } });
    this.permissionsService.invalidateRole(id);

    const permissionsEvent: PermissionsUpdatedEvent = {
      roleId: id,
      reason: 'role.deleted',
      updatedAt: new Date().toISOString(),
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);

    const auditEvent: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: id,
      metadata: {
        name: role.name,
        description: role.description,
        permissionCount: role.permissions.length,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.ROLE_DELETED, auditEvent);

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

  private async assertNameAvailable(name: string, excludeId?: number): Promise<void> {
    const where: Prisma.RoleWhereInput = {
      name: { equals: name, mode: 'insensitive' },
    };
    if (excludeId !== undefined) {
      where.id = { not: excludeId };
    }
    const existing = await this.prisma.role.findFirst({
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
