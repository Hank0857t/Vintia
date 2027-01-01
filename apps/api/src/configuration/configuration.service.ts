import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LocalSettings } from '@prisma/client';
import type {
  ClockMethod,
  TaxAffectation,
  UpdateLocalSettingsInput,
  UploadBrandLogoInput,
  UploadLoginImageInput,
} from '@vintia/shared';
import { ActivityService } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import {
  imageContentTypeForFilename,
  parseImageDataUrl,
} from '../common/image-data-url';
import { normalizeImage } from '../common/image-processor';
import { dec, formatRate } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

export const BRAND_LOGO_URL_PREFIX = '/api/uploads/branding/';

function brandingDir(): string {
  return join(process.cwd(), 'storage', 'branding');
}

export interface RoulettePrizeResponse {
  id: number;
  productId: number;
  productName: string;
  presentationId: number | null;
  presentationName: string | null;
  probabilityPercent: string;
  isActive: boolean;
}

export interface LocalSettingsResponse {
  branchId: number;
  businessName: string | null;
  tradeName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  logoUrl: string | null;
  loginImageUrl: string | null;
  primaryColor: string;
  taxRate: string;
  defaultTaxAffectation: TaxAffectation;
  currency: string;
  requireOrderConfirmation: boolean;
  customerCancelWindowMinutes: number;
  pendingEscalationMinutes: number;
  pendingOrderTtlMinutes: number;
  autoCloseToleranceMinutes: number;
  activeClockMethods: ClockMethod[];
  blockQrOrdersWithoutStaff: boolean;
  autoGuidesEnabled: boolean;
  attendanceQrRotationSeconds: number;
  debtReminderDaysBefore: number;
  debtOverdueGraceDays: number;
  blockNewDebtsWhenOverdue: boolean;
  ticketPaperWidth: number;
  autoPrintTicket: boolean;
  useTakeawayPriceForBilling: boolean;
  rouletteEnabled: boolean;
  roulettePrizes: RoulettePrizeResponse[];
  updatedAt: string;
}

function toResponse(
  settings: LocalSettings,
  roulettePrizes: RoulettePrizeResponse[],
): LocalSettingsResponse {
  return {
    branchId: settings.branchId,
    businessName: settings.businessName,
    tradeName: settings.tradeName,
    taxId: settings.taxId,
    fiscalAddress: settings.fiscalAddress,
    logoUrl: settings.logoUrl,
    loginImageUrl: settings.loginImageUrl,
    primaryColor: settings.primaryColor,
    taxRate: formatRate(settings.taxRate),
    defaultTaxAffectation: settings.defaultTaxAffectation,
    currency: settings.currency,
    requireOrderConfirmation: settings.requireOrderConfirmation,
    customerCancelWindowMinutes: settings.customerCancelWindowMinutes,
    pendingEscalationMinutes: settings.pendingEscalationMinutes,
    pendingOrderTtlMinutes: settings.pendingOrderTtlMinutes,
    autoCloseToleranceMinutes: settings.autoCloseToleranceMinutes,
    activeClockMethods: settings.activeClockMethods,
    blockQrOrdersWithoutStaff: settings.blockQrOrdersWithoutStaff,
    autoGuidesEnabled: settings.autoGuidesEnabled,
    attendanceQrRotationSeconds: settings.attendanceQrRotationSeconds,
    debtReminderDaysBefore: settings.debtReminderDaysBefore,
    debtOverdueGraceDays: settings.debtOverdueGraceDays,
    blockNewDebtsWhenOverdue: settings.blockNewDebtsWhenOverdue,
    ticketPaperWidth: settings.ticketPaperWidth,
    autoPrintTicket: settings.autoPrintTicket,
    useTakeawayPriceForBilling: settings.useTakeawayPriceForBilling,
    rouletteEnabled: settings.rouletteEnabled,
    roulettePrizes,
    updatedAt: settings.updatedAt.toISOString(),
  };
}

type PrizeWithNames = Prisma.RoulettePrizeGetPayload<{
  include: {
    product: { select: { name: true } };
    presentation: { select: { name: true } };
  };
}>;

function toRoulettePrizeResponse(prize: PrizeWithNames): RoulettePrizeResponse {
  return {
    id: prize.id,
    productId: prize.productId,
    productName: prize.product.name,
    presentationId: prize.presentationId,
    presentationName: prize.presentation?.name ?? null,
    probabilityPercent: formatRate(prize.probabilityPercent),
    isActive: prize.isActive,
  };
}

function serializeValue(field: string, value: unknown): unknown {
  if (field === 'taxRate' && value !== null && value !== undefined) {
    return formatRate(dec(value as Prisma.Decimal | number | string));
  }
  if (value instanceof Prisma.Decimal) return value.toString();
  return value;
}

/**
 * Configuración del local (`LocalSettings`): lectura/edición de los ajustes
 * operativos del local del actor. Los cambios quedan auditados en
 * `ActivityLog` dentro de la misma transacción que la actualización.
 */
@Injectable()
export class ConfigurationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  async getLocal(actor: AuthUser): Promise<LocalSettingsResponse> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: actor.branchId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('El local no existe.');
    const settings = await this.prisma.localSettings.upsert({
      where: { branchId: actor.branchId },
      update: {},
      create: { branchId: actor.branchId },
    });
    const prizes = await this.loadRoulettePrizes(this.prisma, actor.branchId);
    return toResponse(settings, prizes);
  }

  private async loadRoulettePrizes(
    client: PrismaService | Prisma.TransactionClient,
    branchId: number,
  ): Promise<RoulettePrizeResponse[]> {
    const prizes = await client.roulettePrize.findMany({
      where: { branchId },
      include: {
        product: { select: { name: true } },
        presentation: { select: { name: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return prizes.map(toRoulettePrizeResponse);
  }

  async uploadLogo(
    input: UploadBrandLogoInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    const parsed = parseImageDataUrl(input.dataUrl, 'logo');
    const { extension } = parsed;
    const bytes = await normalizeImage(parsed.bytes, parsed.format, 'logo', input.crop ?? null);
    const dir = brandingDir();
    await mkdir(dir, { recursive: true });
    const filename = `${actor.branchId}-${randomBytes(8).toString('hex')}.${extension}`;
    const target = join(dir, filename);
    await writeFile(target, bytes);
    try {
      return await this.updateLocal(
        { logoUrl: `${BRAND_LOGO_URL_PREFIX}${filename}` },
        actor,
        meta,
      );
    } catch (error: unknown) {
      await unlink(target).catch(() => undefined);
      throw error;
    }
  }

  async uploadLoginImage(
    input: UploadLoginImageInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    const parsed = parseImageDataUrl(input.dataUrl, 'portada');
    const bytes = await normalizeImage(
      parsed.bytes,
      parsed.format,
      'login',
      input.crop ?? null,
    );
    const dir = brandingDir();
    await mkdir(dir, { recursive: true });
    const filename = `${actor.branchId}-login-${randomBytes(8).toString('hex')}.${parsed.extension}`;
    const target = join(dir, filename);
    await writeFile(target, bytes);
    try {
      return await this.updateLocal(
        { loginImageUrl: `${BRAND_LOGO_URL_PREFIX}${filename}` },
        actor,
        meta,
      );
    } catch (error: unknown) {
      await unlink(target).catch(() => undefined);
      throw error;
    }
  }

  async readLogoFile(filename: string): Promise<{ data: Buffer; contentType: string }> {
    if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) {
      throw new NotFoundException('El logo no existe.');
    }
    const contentType = imageContentTypeForFilename(filename);
    if (!contentType) throw new NotFoundException('El logo no existe.');
    try {
      const data = await readFile(join(brandingDir(), filename));
      return { data, contentType };
    } catch {
      throw new NotFoundException('El logo no existe.');
    }
  }

  private async deleteLocalBrandingFile(url: string): Promise<void> {
    if (!url.startsWith(BRAND_LOGO_URL_PREFIX)) return;
    const filename = url.slice(BRAND_LOGO_URL_PREFIX.length);
    if (!/^[A-Za-z0-9._-]+$/.test(filename) || filename.includes('..')) return;
    await unlink(join(brandingDir(), filename)).catch(() => undefined);
  }

  async updateLocal(
    input: UpdateLocalSettingsInput,
    actor: AuthUser,
    meta: RequestMeta,
  ): Promise<LocalSettingsResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: actor.branchId },
        select: { id: true },
      });
      if (!branch) throw new NotFoundException('El local no existe.');
      const before = await tx.localSettings.upsert({
        where: { branchId: actor.branchId },
        update: {},
        create: { branchId: actor.branchId },
      });
      const beforePrizes =
        input.roulettePrizes !== undefined
          ? await this.loadRoulettePrizes(tx, actor.branchId)
          : [];

      const data: Prisma.LocalSettingsUpdateInput = {};
      if (input.businessName !== undefined) data.businessName = input.businessName;
      if (input.tradeName !== undefined) data.tradeName = input.tradeName;
      if (input.taxId !== undefined) data.taxId = input.taxId;
      if (input.fiscalAddress !== undefined) data.fiscalAddress = input.fiscalAddress;
      if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl;
      if (input.loginImageUrl !== undefined) data.loginImageUrl = input.loginImageUrl;
      if (input.primaryColor !== undefined) data.primaryColor = input.primaryColor;
      if (input.taxRate !== undefined) data.taxRate = dec(input.taxRate);
      if (input.defaultTaxAffectation !== undefined) {
        data.defaultTaxAffectation = input.defaultTaxAffectation;
      }
      if (input.requireOrderConfirmation !== undefined) {
        data.requireOrderConfirmation = input.requireOrderConfirmation;
      }
      if (input.customerCancelWindowMinutes !== undefined) {
        data.customerCancelWindowMinutes = input.customerCancelWindowMinutes;
      }
      if (input.pendingEscalationMinutes !== undefined) {
        data.pendingEscalationMinutes = input.pendingEscalationMinutes;
      }
      if (input.pendingOrderTtlMinutes !== undefined) {
        data.pendingOrderTtlMinutes = input.pendingOrderTtlMinutes;
      }
      if (input.autoCloseToleranceMinutes !== undefined) {
        data.autoCloseToleranceMinutes = input.autoCloseToleranceMinutes;
      }
      if (input.activeClockMethods !== undefined) {
        data.activeClockMethods = input.activeClockMethods;
      }
      if (input.blockQrOrdersWithoutStaff !== undefined) {
        data.blockQrOrdersWithoutStaff = input.blockQrOrdersWithoutStaff;
      }
      if (input.autoGuidesEnabled !== undefined) {
        data.autoGuidesEnabled = input.autoGuidesEnabled;
      }
      if (input.attendanceQrRotationSeconds !== undefined) {
        data.attendanceQrRotationSeconds = input.attendanceQrRotationSeconds;
      }
      if (input.debtReminderDaysBefore !== undefined) {
        data.debtReminderDaysBefore = input.debtReminderDaysBefore;
      }
      if (input.debtOverdueGraceDays !== undefined) {
        data.debtOverdueGraceDays = input.debtOverdueGraceDays;
      }
      if (input.blockNewDebtsWhenOverdue !== undefined) {
        data.blockNewDebtsWhenOverdue = input.blockNewDebtsWhenOverdue;
      }
      if (input.ticketPaperWidth !== undefined) {
        data.ticketPaperWidth = input.ticketPaperWidth;
      }
      if (input.autoPrintTicket !== undefined) {
        data.autoPrintTicket = input.autoPrintTicket;
      }
      if (input.useTakeawayPriceForBilling !== undefined) {
        data.useTakeawayPriceForBilling = input.useTakeawayPriceForBilling;
      }
      if (input.rouletteEnabled !== undefined) {
        data.rouletteEnabled = input.rouletteEnabled;
      }

      if (input.roulettePrizes !== undefined) {
        for (const prize of input.roulettePrizes) {
          const product = await tx.product.findUnique({
            where: { id: prize.productId },
            select: { id: true, name: true, isActive: true },
          });
          if (!product) {
            throw new BadRequestException(`El producto #${prize.productId} del premio no existe.`);
          }
          if (!product.isActive) {
            throw new BadRequestException(
              `El producto "${product.name}" del premio esta inactivo.`,
            );
          }
          if (prize.presentationId !== undefined && prize.presentationId !== null) {
            const presentation = await tx.productPresentation.findFirst({
              where: { id: prize.presentationId, productId: prize.productId },
              select: { id: true, name: true, isActive: true },
            });
            if (!presentation) {
              throw new BadRequestException(
                `La presentacion del premio no existe para "${product.name}".`,
              );
            }
            if (!presentation.isActive) {
              throw new BadRequestException(
                `La presentacion "${presentation.name}" del premio esta inactiva.`,
              );
            }
          }
        }
        await tx.roulettePrize.deleteMany({ where: { branchId: actor.branchId } });
        for (const [index, prize] of input.roulettePrizes.entries()) {
          await tx.roulettePrize.create({
            data: {
              branchId: actor.branchId,
              productId: prize.productId,
              presentationId: prize.presentationId ?? null,
              probabilityPercent: dec(prize.probabilityPercent),
              isActive: prize.isActive,
              sortOrder: index,
            },
          });
        }
      }

      const after = await tx.localSettings.update({
        where: { branchId: actor.branchId },
        data,
      });
      const afterPrizes =
        input.roulettePrizes !== undefined
          ? await this.loadRoulettePrizes(tx, actor.branchId)
          : beforePrizes;

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const field of Object.keys(input)) {
        if (field === 'roulettePrizes') continue;
        const beforeValue = before[field as keyof LocalSettings];
        const afterValue = after[field as keyof LocalSettings];
        changes[field] = {
          from: serializeValue(field, beforeValue),
          to: serializeValue(field, afterValue),
        };
      }
      if (input.roulettePrizes !== undefined) {
        changes.roulettePrizes = { from: beforePrizes, to: afterPrizes };
      }
      await this.activity.record(
        {
          branchId: actor.branchId,
          actorType: 'USER',
          actorId: String(actor.id),
          actorName: actor.name,
          action: 'config.local.updated',
          entityType: 'LocalSettings',
          entityId: String(after.id),
          metadata: { changes },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );
      return {
        settings: after,
        previousLogoUrl: before.logoUrl,
        previousLoginImageUrl: before.loginImageUrl,
        prizes: afterPrizes,
      };
    });
    const staleFiles = new Set<string>();
    if (result.previousLogoUrl && result.previousLogoUrl !== result.settings.logoUrl) {
      staleFiles.add(result.previousLogoUrl);
    }
    if (
      result.previousLoginImageUrl &&
      result.previousLoginImageUrl !== result.settings.loginImageUrl
    ) {
      staleFiles.add(result.previousLoginImageUrl);
    }
    if (result.settings.logoUrl) staleFiles.delete(result.settings.logoUrl);
    if (result.settings.loginImageUrl) staleFiles.delete(result.settings.loginImageUrl);
    for (const stale of staleFiles) {
      await this.deleteLocalBrandingFile(stale);
    }
    return toResponse(result.settings, result.prizes);
  }
}
