import { Body, Controller, Get, Put } from '@nestjs/common';
import { guideProgressInputSchema, type GuideProgressInput } from '@vintia/shared';
import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/idempotent.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  GuidesService,
  type GuideProgressListResponse,
  type GuideProgressResponse,
} from './guides.service';

/**
 * Progreso de las guías del panel. Solo exige JWT del personal (excepción EX-02
 * documentada en CONSTRAINTS.md): cada usuario lee y guarda únicamente lo suyo.
 */
@Controller('guias')
export class GuidesController {
  constructor(private readonly guides: GuidesService) {}

  @Get('progreso')
  getProgress(@CurrentUser() actor: AuthUser): Promise<GuideProgressListResponse> {
    return this.guides.getProgress(actor.id);
  }

  @Put('progreso')
  @Idempotent()
  saveProgress(
    @Body(new ZodValidationPipe(guideProgressInputSchema)) body: GuideProgressInput,
    @CurrentUser() actor: AuthUser,
  ): Promise<GuideProgressResponse> {
    return this.guides.saveProgress(actor.id, body);
  }
}
