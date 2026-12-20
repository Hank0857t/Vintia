import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import argon2 from 'argon2';
import type {
  CreateUserInput,
  ListUsersQuery,
  UpdateUserInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  DOMAIN_EVENTS,
  type ManagementEvent,
  type PermissionsUpdatedEvent,
} from '../common/events/domain-events';
import { isPrismaUniqueError } from '../common/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';

export interface UserResponse {
  id: number;
  email: string;
  name: string;
  roleId: number;
  role: { id: number; name: string; isSystem: boolean };
  preparationArea: 'BARRA' | 'COCINA' | null;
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
  roleId: true,
  preparationArea: true,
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

interface TargetUserSnapshot {
  id: number;
  email: string;
  name: string;
  roleId: number;
  isActive: boolean;
  preparationArea: 'BARRA' | 'COCINA' | null;
  autoGuidesEnabled: boolean;
  role: { id: number; name: string; isSystem: boolean };
}

/**
 * Gestión de usuarios del personal.
 *
 * - Los usuarios nunca se eliminan: se desactivan (y se revocan sus sesiones).
 * - No se puede cambiar el rol ni desactivar la propia cuenta (evita que un
 *   administrador se bloquee a sí mismo).
 * - Siempre debe quedar al menos un usuario activo con rol de sistema.
 * - Cambiar la contraseña revoca todas las sesiones activas del usuario.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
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

    const role = await this.prisma.role.findUnique({
      where: { id: input.roleId },
      select: { id: true, name: true },
    });
    if (!role) {
      throw new BadRequestException('El rol indicado no existe.');
    }

    const branchIds = await this.resolveBranchIds(input.branchIds ?? [actor.branchId]);

    const existing = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
    }

    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const defaultBranchId = branchIds.includes(actor.branchId)
      ? actor.branchId
      : (branchIds[0] ?? actor.branchId);

    let createdId: number;
    try {
      createdId = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email,
            name,
            passwordHash,
            roleId: role.id,
            preparationArea: input.preparationArea ?? null,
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
        return created.id;
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
      }
      throw error;
    }

    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: createdId,
      metadata: {
        email,
        name,
        roleId: role.id,
        roleName: role.name,
        branchIds,
        preparationArea: input.preparationArea ?? null,
        autoGuidesEnabled: input.autoGuidesEnabled ?? true,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.USER_CREATED, event);

    return this.getById(createdId);
  }

  async update(
    id: number,
    input: UpdateUserInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponse> {
    const target = await this.findTarget(id);
    const isSelf = target.id === actor.id;

    if (isSelf && input.roleId !== undefined && input.roleId !== target.roleId) {
      throw new BadRequestException('No puedes cambiar tu propio rol.');
    }

    let newRole: { id: number; name: string; isSystem: boolean } | null = null;
    if (input.roleId !== undefined && input.roleId !== target.roleId) {
      newRole = await this.prisma.role.findUnique({
        where: { id: input.roleId },
        select: { id: true, name: true, isSystem: true },
      });
      if (!newRole) {
        throw new BadRequestException('El rol indicado no existe.');
      }
      if (target.isActive && target.role.isSystem && !newRole.isSystem) {
        const remaining = await this.prisma.user.count({
          where: {
            id: { not: target.id },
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
    }

    const email =
      input.email !== undefined ? input.email.trim().toLowerCase() : target.email;
    if (email !== target.email) {
      const duplicate = await this.prisma.user.findFirst({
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

    let branchIds: number[] | undefined;
    if (input.branchIds !== undefined) {
      branchIds = await this.resolveBranchIds(input.branchIds);
      if (isSelf && !branchIds.includes(actor.branchId)) {
        throw new BadRequestException(
          'No puedes quitarte el local con el que estás trabajando.',
        );
      }
    }

    const preparationArea = input.preparationArea;
    const autoGuidesEnabled = input.autoGuidesEnabled;
    const newName = input.name !== undefined ? input.name.trim() : undefined;

    const changedFields: string[] = [];
    if (newName !== undefined && newName !== target.name) changedFields.push('name');
    if (email !== target.email) changedFields.push('email');
    if (newRole) changedFields.push('role');
    if (
      preparationArea !== undefined &&
      (preparationArea ?? null) !== target.preparationArea
    ) {
      changedFields.push('preparationArea');
    }
    if (
      autoGuidesEnabled !== undefined &&
      autoGuidesEnabled !== target.autoGuidesEnabled
    ) {
      changedFields.push('autoGuidesEnabled');
    }
    if (branchIds) changedFields.push('branches');
    if (input.password !== undefined) changedFields.push('password');

    if (changedFields.length === 0) {
      return this.getById(id);
    }

    const passwordHash =
      input.password !== undefined
        ? await argon2.hash(input.password, { type: argon2.argon2id })
        : undefined;
    const defaultBranchId = branchIds
      ? branchIds.includes(actor.branchId)
        ? actor.branchId
        : branchIds[0]
      : undefined;

    try {
      await this.prisma.$transaction(async (tx) => {
        const data: Prisma.UserUpdateInput = {};
        if (newName !== undefined) data.name = newName;
        if (email !== target.email) data.email = email;
        if (newRole) data.role = { connect: { id: newRole.id } };
        if (preparationArea !== undefined) data.preparationArea = preparationArea;
        if (autoGuidesEnabled !== undefined) data.autoGuidesEnabled = autoGuidesEnabled;
        if (passwordHash) data.passwordHash = passwordHash;

        await tx.user.update({ where: { id }, data });

        if (branchIds && defaultBranchId !== undefined) {
          await tx.userBranch.deleteMany({ where: { userId: id } });
          await tx.userBranch.createMany({
            data: branchIds.map((branchId) => ({
              userId: id,
              branchId,
              isDefault: branchId === defaultBranchId,
            })),
          });
        }

        if (passwordHash) {
          // Un cambio de contraseña invalida todas las sesiones abiertas del usuario.
          await tx.refreshToken.updateMany({
            where: { userId: id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }
      });
    } catch (error: unknown) {
      if (isPrismaUniqueError(error)) {
        throw new ConflictException('Ya existe un usuario con ese correo electrónico.');
      }
      throw error;
    }

    if (newRole) {
      const permissionsEvent: PermissionsUpdatedEvent = {
        userId: id,
        roleId: newRole.id,
        reason: 'user.role.changed',
        updatedAt: new Date().toISOString(),
      };
      this.eventEmitter.emit(DOMAIN_EVENTS.PERMISSIONS_UPDATED, permissionsEvent);
    }

    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: id,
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
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.USER_UPDATED, event);

    return this.getById(id);
  }

  async deactivate(
    id: number,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<UserResponse> {
    const target = await this.findTarget(id);
    if (target.id === actor.id) {
      throw new BadRequestException('No puedes desactivar tu propia cuenta.');
    }
    if (!target.isActive) {
      return this.getById(id);
    }

    if (target.role.isSystem) {
      const remaining = await this.prisma.user.count({
        where: {
          id: { not: target.id },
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

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { isActive: false } });
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    const event: ManagementEvent = {
      branchId: actor.branchId,
      actorId: actor.id,
      actorName: actor.name,
      entityId: id,
      metadata: {
        email: target.email,
        name: target.name,
        roleId: target.role.id,
        roleName: target.role.name,
      },
      ip: meta.ip,
      deviceInfo: meta.deviceInfo,
    };
    this.eventEmitter.emit(DOMAIN_EVENTS.USER_DEACTIVATED, event);

    return this.getById(id);
  }

  private async findTarget(id: number): Promise<TargetUserSnapshot> {
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        roleId: true,
        isActive: true,
        preparationArea: true,
        autoGuidesEnabled: true,
        role: { select: { id: true, name: true, isSystem: true } },
      },
    });
    if (!target) {
      throw new NotFoundException('El usuario no existe.');
    }
    return target;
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
      roleId: user.roleId,
      role: user.role,
      preparationArea: user.preparationArea,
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
