import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LocalSettings } from '@prisma/client';
import type {
  ClockMethod,
  TaxAffectation,
  UpdateLocalSettingsInput,
  UploadBrandLogoInput,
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

export interface LocalSettingsResponse {
  branchId: number;
  businessName: string | null;
  tradeName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  logoUrl: string | null;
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
  updatedAt: string;
}

function toResponse(settings: LocalSettings): LocalSettingsResponse {
  return {
    branchId: settings.branchId,
    businessName: settings.businessName,
    tradeName: settings.tradeName,
    taxId: settings.taxId,
    fiscalAddress: settings.fiscalAddress,
    logoUrl: settings.logoUrl,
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
    updatedAt: settings.updatedAt.toISOString(),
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
    return toResponse(settings);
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

  private async deleteLocalLogoFile(logoUrl: string): Promise<void> {
    if (!logoUrl.startsWith(BRAND_LOGO_URL_PREFIX)) return;
    const filename = logoUrl.slice(BRAND_LOGO_URL_PREFIX.length);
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

      const data: Prisma.LocalSettingsUpdateInput = {};
      if (input.businessName !== undefined) data.businessName = input.businessName;
      if (input.tradeName !== undefined) data.tradeName = input.tradeName;
      if (input.taxId !== undefined) data.taxId = input.taxId;
      if (input.fiscalAddress !== undefined) data.fiscalAddress = input.fiscalAddress;
      if (input.logoUrl !== undefined) data.logoUrl = input.logoUrl;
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

      const after = await tx.localSettings.update({
        where: { branchId: actor.branchId },
        data,
      });

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const field of Object.keys(input)) {
        const beforeValue = before[field as keyof LocalSettings];
        const afterValue = after[field as keyof LocalSettings];
        changes[field] = {
          from: serializeValue(field, beforeValue),
          to: serializeValue(field, afterValue),
        };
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
      return { settings: after, previousLogoUrl: before.logoUrl };
    });
    if (result.previousLogoUrl && result.previousLogoUrl !== result.settings.logoUrl) {
      await this.deleteLocalLogoFile(result.previousLogoUrl);
    }
    return toResponse(result.settings);
  }
}
