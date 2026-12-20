import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  type CreateUserInput,
  type ListUsersQuery,
  type UpdateUserInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  UsersService,
  type UserListResponse,
  type UserResponse,
} from './users.service';

@Controller('usuarios')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.usuarios.ver)
  list(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery,
  ): Promise<UserListResponse> {
    return this.users.list(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.usuarios.ver)
  getById(@Param('id', ParseIntPipe) id: number): Promise<UserResponse> {
    return this.users.getById(id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.usuarios.crear)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<UserResponse> {
    return this.users.create(body, actor, meta);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.usuarios.editar)
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<UserResponse> {
    return this.users.update(id, body, actor, meta);
  }

  @Patch(':id/desactivar')
  @RequirePermissions(PERMISSIONS.usuarios.desactivar)
  @Idempotent()
  deactivate(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<UserResponse> {
    return this.users.deactivate(id, actor, meta);
  }
}
