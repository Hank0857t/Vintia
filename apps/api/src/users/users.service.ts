import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import argon2 from 'argon2';
import {
  PERMISSION_LEAF_KEYS,
  type WorkAreaRef,
  type CreateUserInput,
  type ListUsersQuery,
  type PermissionKey,
  type UpdateUserInput,
} from '@vintia/shared';
import { ActivityService } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { missingPermissions } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';
import { isPrismaUniqueError } from '../common/prisma-errors';
import { lockAdminInvariant, lockRoleRow } from '../common/prisma-locks';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../common/outbox/outbox.service';

export interface UserResponse {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  workArea: WorkAreaRef | null;
  isActive: boolean;
  autoGuidesEnabled: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  branches: Array<{ id: number; name: string; isDefault: boolean }>;
}

export interface UserListResponse {
  items: UserResponse[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const userSelect = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  roleId: true,
  workArea: { select: { id: true, name: true } },
  isActive: true,
  autoGuidesEnabled: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  role: { select: { id: true, name: true, isSystem: true } },
  branches: {
    select: {
      branchId: true,
      isDefault: true,
      branch: { select: { id: true, name: true } },
    },
    orderBy: [{ isDefault: 'desc' }, { branchId: 'asc' }],
  },
} satisfies Prisma.UserSelect;

type UserWithRelations = Prisma.UserGetPayload<{ select: typeof userSelect }>;

const targetUserSelect = {
  id: true,
  email: true,
  name: true,
  roleId: true,
  workAreaId: true,
  isActive: true,
  autoGuidesEnabled: true,
  role: { select: { id: true, name: true, isSystem: true } },
} satisfies Prisma.UserSelect;

type TargetUserSnapshot = Prisma.UserGetPayload<{ select: typeof targetUserSelect }>;

const roleWithPermissionsSelect = {
  id: true,
  name: true,
  isSystem: true,
  permissions: { select: { permission: { select: { key: true } } } },
} satisfies Prisma.RoleSelect;

type RoleWithPermissions = Prisma.RoleGetPayload<{
  select: typeof roleWithPermissionsSelect;
}>;

function rolePermissionKeys(role: {
  isSystem: boolean;
  permissions?: ReadonlyArray<{ permission: { key: string } }>;
}): PermissionKey[] {
  if (role.isSystem) return [...PERMISSION_LEAF_KEYS];
  return (role.permissions ?? []).map((item) => item.permission.key as PermissionKey);
}

/**
 * Gestión de usuarios del personal.
 *
 * - Los usuarios nunca se eliminan: se desactivan (y se invalidan sus tokens).
 * - No se puede cambiar el rol ni desactivar la propia cuenta (evita que un
 *   administrador se bloquee a sí mismo).
 * - Solo un actor de rol de sistema puede tocar usuarios con rol de sistema, y
 *   nadie puede asignar un rol con permisos que no posee (evita escalada).
 * - Siempre debe quedar al menos un usuario activo con rol de sistema; la
 *   comprobación se hace dentro de la transacción bajo un lock dedicado.
 * - Cambiar la contraseña o desactivar al usuario revoca sus sesiones activas
 *   (`RefreshToken.revokedAt` y `User.tokensValidAfter`).
 * - Cada cambio y su fila en `ActivityLog` se confirman en la misma transacción.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly activity: ActivityService,
  ) {}

  async list(query: ListUsersQuery): Promise<UserListResponse> {
    const where: Prisma.UserWhereInput = {};
    if (query.roleId !== undefined) where.roleId = query.roleId;
    if (query.isActive !== undefined) where.isActive = query.isActive;

    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.pageSize;
    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
        skip,
        take: query.pageSize,
      }),
    ]);

    return {
      items: users.map((user) => this.toUserResponse(user)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async getById(id: number): Promise<UserResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: userSelect,
    });
    if (!user) {
      throw new NotFoundException('El usuario no existe.');
    }
    return this.toUserResponse(user);
  }

  async create(
    input: CreateUserInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponse> {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const branchIds = await this.resolveBranchIds(input.branchIds ?? [actor.branchId]);
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const defaultBranchId = branchIds.includes(actor.branchId)
      ? actor.branchId
      : (branchIds[0] ?? actor.branchId);

    let createdId: number;
    try {
      createdId = await this.prisma.$transaction(async (tx) => {
        // Serializa con ediciones/borrados del rol para que no desaparezca a mitad.
        if (!(await lockRoleRow(tx, input.roleId))) {
          throw new BadRequestException('El rol indicado no existe.');
        }
        const role = await tx.role.findUniqueOrThrow({
          where: { id: input.roleId },
          select: roleWithPermissionsSelect,
        });
        this.assertCanAssignRole(actor, role);
        const workAreaName =
          input.workAreaId !== undefined && input.workAreaId !== null
            ? await this.assertWorkAreaUsable(tx, input.workAreaId)
            : null;

        const duplicate = await tx.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
          select: { id: true },
        });
        if (duplicate) {
          throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
        }

        const created = await tx.user.create({
          data: {
            email,
            name,
            passwordHash,
            roleId: role.id,
            workAreaId: input.workAreaId ?? null,
            autoGuidesEnabled: input.autoGuidesEnabled ?? true,
          },
          select: { id: true },
        });
        await tx.userBranch.createMany({
          data: branchIds.map((branchId) => ({
            userId: created.id,
            branchId,
            isDefault: branchId === defaultBranchId,
          })),
        });

        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'user.created',
            entityType: 'User',
            entityId: String(created.id),
            metadata: {
              email,
              name,
              roleId: role.id,
              roleName: role.name,
              branchIds,
              workAreaId: input.workAreaId ?? null,
              workAreaName,
              autoGuidesEnabled: input.autoGuidesEnabled ?? true,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
        return created.id;
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
      }
      throw error;
    }

    return this.getById(createdId);
  }

  async update(
    id: number,
    input: UpdateUserInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponse> {
    // Lectura temprana para validaciones que no dependen del estado exacto de la fila.
    const preview = await this.loadTarget(this.prisma, id);
    if (preview.id === actor.id && input.roleId !== undefined && input.roleId !== preview.roleId) {
      throw new BadRequestException('No puedes cambiar tu propio rol.');
    }

    let branchIds: number[] | undefined;
    if (input.branchIds !== undefined) {
      branchIds = await this.resolveBranchIds(input.branchIds);
      if (preview.id === actor.id && !branchIds.includes(actor.branchId)) {
        throw new BadRequestException(
          'No puedes quitarte el local con el que estás trabajando.',
        );
      }
    }

    const passwordHash =
      input.password !== undefined
        ? await argon2.hash(input.password, { type: argon2.argon2id })
        : undefined;

    const result = await this.runUpdateTransaction(id, input, actor, meta, branchIds, passwordHash);

    if (!result.changed) {
      return this.getById(id);
    }

    if (result.roleChanged && result.newRole) {
      const permissionsEvent: PermissionsUpdatedEvent = {
        userId: id,
        roleId: result.newRole.id,
        reason: 'user.role.changed',
        updatedAt: new Date().toISOString(),
      };
      await this.outbox.enqueue(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);
    }

    return this.getById(id);
  }

  private async runUpdateTransaction(
    id: number,
    input: UpdateUserInput,
    actor: AuthUser,
    meta: RequestMeta,
    branchIds: number[] | undefined,
    passwordHash: string | undefined,
  ): Promise<{
    changed: boolean;
    roleChanged: boolean;
    newRole: { id: number; name: string } | null;
  }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serializa con desactivaciones/degradaciones para preservar el último administrador.
        await lockAdminInvariant(tx);

        const target = await this.loadTarget(tx, id);
        const isSelf = target.id === actor.id;

        this.assertCanManageTarget(actor, target.role);

        if (isSelf && input.roleId !== undefined && input.roleId !== target.roleId) {
          throw new BadRequestException('No puedes cambiar tu propio rol.');
        }

        let newRole: RoleWithPermissions | null = null;
        if (input.roleId !== undefined && input.roleId !== target.roleId) {
          if (!(await lockRoleRow(tx, input.roleId))) {
            throw new BadRequestException('El rol indicado no existe.');
          }
          newRole = await tx.role.findUnique({
            where: { id: input.roleId },
            select: roleWithPermissionsSelect,
          });
          if (!newRole) {
            throw new BadRequestException('El rol indicado no existe.');
          }
          this.assertCanAssignRole(actor, newRole);

          if (target.isActive && target.role.isSystem && !newRole.isSystem) {
            await this.assertAnotherActiveSystemUser(tx, target.id);
          }
        }

        const email =
          input.email !== undefined ? input.email.trim().toLowerCase() : target.email;
        if (email !== target.email) {
          const duplicate = await tx.user.findFirst({
            where: {
              email: { equals: email, mode: 'insensitive' },
              id: { not: target.id },
            },
            select: { id: true },
          });
          if (duplicate) {
            throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
          }
        }

        const workAreaId = input.workAreaId;
        const autoGuidesEnabled = input.autoGuidesEnabled;
        const newName = input.name !== undefined ? input.name.trim() : undefined;

        const changedFields: string[] = [];
        if (newName !== undefined && newName !== target.name) changedFields.push('name');
        if (email !== target.email) changedFields.push('email');
        if (newRole) changedFields.push('role');
        if (workAreaId !== undefined && (workAreaId ?? null) !== target.workAreaId) {
          changedFields.push('workAreaId');
        }
        let workAreaName: string | null = null;
        if (workAreaId !== undefined && workAreaId !== null) {
          workAreaName = await this.assertWorkAreaUsable(tx, workAreaId);
        }
        if (
          autoGuidesEnabled !== undefined &&
          autoGuidesEnabled !== target.autoGuidesEnabled
        ) {
          changedFields.push('autoGuidesEnabled');
        }
        if (branchIds) changedFields.push('branches');
        if (passwordHash !== undefined) changedFields.push('password');

        if (changedFields.length === 0) {
          return { changed: false, roleChanged: false, newRole: null };
        }

        const now = new Date();
        const defaultBranchId = branchIds
          ? branchIds.includes(actor.branchId)
            ? actor.branchId
            : branchIds[0]
          : undefined;

        const data: Prisma.UserUpdateInput = {};
        if (newName !== undefined) data.name = newName;
        if (email !== target.email) data.email = email;
        if (newRole) data.role = { connect: { id: newRole.id } };
        if (workAreaId !== undefined) {
          data.workArea =
            workAreaId === null ? { disconnect: true } : { connect: { id: workAreaId } };
        }
        if (autoGuidesEnabled !== undefined) data.autoGuidesEnabled = autoGuidesEnabled;
        if (passwordHash !== undefined) {
          data.passwordHash = passwordHash;
          // Invalida los access tokens ya emitidos y todos los refresh vigentes.
          data.tokensValidAfter = now;
        }

        await tx.user.update({ where: { id: target.id }, data });

        if (branchIds && defaultBranchId !== undefined) {
          await tx.userBranch.deleteMany({ where: { userId: target.id } });
          await tx.userBranch.createMany({
            data: branchIds.map((branchId) => ({
              userId: target.id,
              branchId,
              isDefault: branchId === defaultBranchId,
            })),
          });
        }

        if (passwordHash !== undefined) {
          await tx.refreshToken.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: now },
          });
        }

        await this.activity.record(
          {
            branchId: actor.branchId,
            actorType: 'USER',
            actorId: String(actor.id),
            actorName: actor.name,
            action: 'user.updated',
            entityType: 'User',
            entityId: String(target.id),
            metadata: {
              email,
              name: newName ?? target.name,
              changedFields,
              previousRole: { id: target.role.id, name: target.role.name },
              role: newRole
                ? { id: newRole.id, name: newRole.name }
                : { id: target.role.id, name: target.role.name },
              passwordReset: passwordHash !== undefined,
              branchIds: branchIds ?? null,
              ...(workAreaId !== undefined ? { workAreaId, workAreaName } : {}),
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );

        return {
          changed: true,
          roleChanged: newRole !== null,
          newRole: newRole ? { id: newRole.id, name: newRole.name } : null,
        };
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
      }
      throw error;
    }
  }

  async deactivate(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponse> {
    const preview = await this.loadTarget(this.prisma, id);
    if (preview.id === actor.id) {
      throw new BadRequestException('No puedes desactivar tu propia cuenta.');
    }
    if (!preview.isActive) {
      return this.getById(id);
    }

    await this.prisma.$transaction(async (tx) => {
      await lockAdminInvariant(tx);

      const target = await this.loadTarget(tx, id);
      if (!target.isActive) return;
      if (target.id === actor.id) {
        throw new BadRequestException('No puedes desactivar tu propia cuenta.');
      }
      this.assertCanManageTarget(actor, target.role);

      if (target.role.isSystem) {
        await this.assertAnotherActiveSystemUser(tx, target.id);
      }

      const now = new Date();
      await tx.user.update({
        where: { id: target.id },
        data: { isActive: false, tokensValidAfter: now },
      });
      await tx.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });

      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'user.deactivated',
          entityType: 'User',
          entityId: String(target.id),
          metadata: {
            email: target.email,
            name: target.name,
            roleId: target.role.id,
            roleName: target.role.name,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
    });

    return this.getById(id);
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  /** Rechaza asignar roles fuera del alcance del actor (anti escalada de privilegios). */
  private assertCanAssignRole(actor: AuthUser, role: RoleWithPermissions): void {
    if (role.isSystem && !actor.isSystemRole) {
      throw new ForbiddenException(
        'Solo un usuario con rol de sistema puede asignar el rol de sistema.',
      );
    }
    const missing = missingPermissions(actor, rolePermissionKeys(role));
    if (missing.length > 0) {
      throw new ForbiddenException(
        `No puedes asignar un rol con permisos que no tienes: ${missing.join(', ')}.`,
      );
    }
  }

  /** Rechaza editar o desactivar usuarios con un rol de mayor alcance que el del actor. */
  private assertCanManageTarget(
    actor: AuthUser,
    targetRole: { isSystem: boolean; permissions?: ReadonlyArray<{ permission: { key: string } }> },
  ): void {
    if (targetRole.isSystem && !actor.isSystemRole) {
      throw new ForbiddenException(
        'Solo un usuario con rol de sistema puede gestionar a otro administrador.',
      );
    }
    const missing = missingPermissions(actor, rolePermissionKeys(targetRole));
    if (missing.length > 0) {
      throw new ForbiddenException(
        `No puedes gestionar un usuario con un rol de mayor alcance (permisos que no tienes: ${missing.join(', ')}).`,
      );
    }
  }

  private async assertAnotherActiveSystemUser(
    tx: Prisma.TransactionClient,
    excludeUserId: number,
  ): Promise<void> {
    const remaining = await tx.user.count({
      where: {
        id: { not: excludeUserId },
        isActive: true,
        role: { isSystem: true },
      },
    });
    if (remaining === 0) {
      throw new ConflictException(
        'Debe existir al menos un usuario activo con rol de sistema.',
      );
    }
  }

  private async loadTarget(
    client: Prisma.TransactionClient,
    id: number,
  ): Promise<TargetUserSnapshot> {
    const target = await client.user.findUnique({
      where: { id },
      select: targetUserSelect,
    });
    if (!target) {
      throw new NotFoundException('El usuario no existe.');
    }
    return target;
  }

  private async assertWorkAreaUsable(
    tx: Prisma.TransactionClient,
    workAreaId: number,
  ): Promise<string> {
    const area = await tx.workArea.findUnique({ where: { id: workAreaId } });
    if (!area) throw new BadRequestException('El área de trabajo indicada no existe.');
    if (!area.isActive) {
      throw new BadRequestException('El área de trabajo indicada está inactiva.');
    }
    return area.name;
  }

  private async resolveBranchIds(ids: readonly number[]): Promise<number[]> {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) {
      throw new BadRequestException('Selecciona al menos un local.');
    }
    const branches = await this.prisma.branch.findMany({
      where: { id: { in: unique }, isActive: true },
      select: { id: true },
    });
    if (branches.length !== unique.length) {
      throw new BadRequestException(
        'Uno de los locales seleccionados no existe o está inactivo.',
      );
    }
    return unique;
  }

  private toUserResponse(user: UserWithRelations): UserResponse {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      roleId: user.roleId,
      role: user.role,
      workArea: user.workArea,
      isActive: user.isActive,
      autoGuidesEnabled: user.autoGuidesEnabled,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      branches: user.branches.map((membership) => ({
        id: membership.branch.id,
        name: membership.branch.name,
        isDefault: membership.isDefault,
      })),
    };
  }
}
