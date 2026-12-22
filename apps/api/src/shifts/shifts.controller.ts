import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  PERMISSIONS,
  createRecurringShiftsSchema,
  createShiftSchema,
  listShiftsQuerySchema,
  updateShiftSchema,
  type CreateRecurringShiftsInput,
  type CreateShiftInput,
  type ListShiftsQuery,
  type UpdateShiftInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ShiftsService,
  type RecurringShiftsResponse,
  type ShiftResponse,
} from './shifts.service';

@Controller('turnos')
@RequirePermissions(PERMISSIONS.turnos.gestionar)
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(listShiftsQuerySchema)) query: ListShiftsQuery,
  ): Promise<ShiftResponse[]> {
    return this.shifts.list(actor, query);
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ShiftResponse> {
    return this.shifts.getById(actor, id);
  }

  @Post()
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createShiftSchema)) body: CreateShiftInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ShiftResponse> {
    return this.shifts.create(body, actor, meta);
  }

  @Post('recurrentes')
  @Idempotent()
  createRecurring(
    @Body(new ZodValidationPipe(createRecurringShiftsSchema))
    body: CreateRecurringShiftsInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<RecurringShiftsResponse> {
    return this.shifts.createRecurring(body, actor, meta);
  }

  @Patch(':id')
  @Idempotent()
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateShiftSchema)) body: UpdateShiftInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<ShiftResponse> {
    return this.shifts.update(id, body, actor, meta);
  }

  @Delete(':id')
  @Idempotent()
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<{ success: true; id: number }> {
    return this.shifts.remove(id, actor, meta);
  }
}
