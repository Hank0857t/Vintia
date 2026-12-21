import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  PERMISSIONS,
  attendanceActionSchema,
  attendanceExportQuerySchema,
  attendanceListQuerySchema,
  attendanceReportQuerySchema,
  correctAttendanceSchema,
  type AttendanceActionInput,
  type AttendanceExportQuery,
  type AttendanceListQuery,
  type AttendanceReportQuery,
  type CorrectAttendanceInput,
} from '@vintia/shared';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { RequestMetaParam } from '../common/decorators/request-meta.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  AttendanceQrService,
  type AttendanceQrCodeResponse,
} from './attendance-qr.service';
import {
  AttendanceService,
  type AttendanceListResponse,
  type AttendanceReportResponse,
  type AttendanceResponse,
  type OnDutyResponse,
} from './attendance.service';

@Controller('asistencia')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly qr: AttendanceQrService,
  ) {}

  // ---------- Marcación (idempotente) ----------

  @Post('entrada')
  @RequirePermissions(PERMISSIONS.asistencia.marcar)
  @Idempotent()
  clockIn(
    @Body(new ZodValidationPipe(attendanceActionSchema)) body: AttendanceActionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    return this.attendance.clockIn(body, actor, meta);
  }

  @Post('descanso/iniciar')
  @RequirePermissions(PERMISSIONS.asistencia.marcar)
  @Idempotent()
  startBreak(
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    return this.attendance.startBreak(actor, meta);
  }

  @Post('descanso/terminar')
  @RequirePermissions(PERMISSIONS.asistencia.marcar)
  @Idempotent()
  endBreak(
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    return this.attendance.endBreak(actor, meta);
  }

  @Post('salida')
  @RequirePermissions(PERMISSIONS.asistencia.marcar)
  @Idempotent()
  clockOut(
    @Body(new ZodValidationPipe(attendanceActionSchema)) body: AttendanceActionInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    return this.attendance.clockOut(body, actor, meta);
  }

  // ---------- Consultas ----------

  /** Historial propio del empleado autenticado. */
  @Get('mia')
  @RequirePermissions(PERMISSIONS.asistencia.verPropia)
  listMine(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(attendanceListQuerySchema)) query: AttendanceListQuery,
  ): Promise<AttendanceListResponse> {
    return this.attendance.listMine(actor, query);
  }

  /** Estado en vivo: quién está de turno y quién está en descanso. */
  @Get('en-turno')
  @RequirePermissions(PERMISSIONS.asistencia.verTodos)
  getOnDuty(@CurrentUser() actor: AuthUser): Promise<OnDutyResponse> {
    return this.attendance.getOnDuty(actor);
  }

  /** Reporte por empleado: turnos, faltas, tardanzas, horas y pendientes de revisión. */
  @Get('reporte')
  @RequirePermissions(PERMISSIONS.asistencia.verTodos)
  getReport(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(attendanceReportQuerySchema)) query: AttendanceReportQuery,
  ): Promise<AttendanceReportResponse> {
    return this.attendance.getReport(actor, query);
  }

  /** Código QR rotativo que se muestra en la pantalla del local. */
  @Get('qr')
  @RequirePermissions(PERMISSIONS.asistencia.qrPantalla)
  getQrCode(@CurrentUser() actor: AuthUser): Promise<AttendanceQrCodeResponse> {
    return this.qr.getCurrentCode(actor.branchId);
  }

  /** Exporta las asistencias filtradas a CSV. */
  @Get('exportar')
  @RequirePermissions(PERMISSIONS.asistencia.exportar)
  async exportCsv(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(attendanceExportQuerySchema)) query: AttendanceExportQuery,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.attendance.exportCsv(actor, query);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    if (file.truncated) {
      response.setHeader('X-Export-Truncated', 'true');
    }
    response.send(file.content);
  }

  /** Asistencias de todo el personal del local con filtros y paginación. */
  @Get()
  @RequirePermissions(PERMISSIONS.asistencia.verTodos)
  listAll(
    @CurrentUser() actor: AuthUser,
    @Query(new ZodValidationPipe(attendanceListQuerySchema)) query: AttendanceListQuery,
  ): Promise<AttendanceListResponse> {
    return this.attendance.listAll(actor, query);
  }

  // ---------- Corrección ----------

  /** Corrige una asistencia con motivo obligatorio; queda en `ActivityLog`. */
  @Patch(':id/corregir')
  @RequirePermissions(PERMISSIONS.asistencia.corregir)
  @Idempotent()
  correct(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(correctAttendanceSchema)) body: CorrectAttendanceInput,
    @CurrentUser() actor: AuthUser,
    @RequestMetaParam() meta: RequestMeta,
  ): Promise<AttendanceResponse> {
    return this.attendance.correctAttendance(id, body, actor, meta);
  }
}
