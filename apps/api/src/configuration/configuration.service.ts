import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type LocalSettings } from '@prisma/client';
import type {
  ClockMethod,
  UpdateLocalSettingsInput,
  UploadBrandLogoInput,
} from '@vintia/shared';
import { ActivityService } from '../activity/activity.service';
import type { AuthUser, RequestMeta } from '../common/auth/auth-user';
import { dec, formatRate } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

export const BRAND_LOGO_URL_PREFIX = '/api/uploads/branding/';
const BRAND_LOGO_MAX_BYTES = 2 * 1024 * 1024;

function brandingDir(): string {
  return join(process.cwd(), 'storage', 'branding');
}

type LogoFormat = 'png' | 'jpeg' | 'webp';

interface ParsedLogo {
  bytes: Buffer;
  format: LogoFormat;
}

function detectLogoFormat(bytes: Buffer): LogoFormat | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function parseLogoDataUrl(dataUrl: string): ParsedLogo {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!match?.[2]) {
    throw new BadRequestException('El logo debe ser una imagen PNG, JPG o WebP válida.');
  }
  const declared = match[1] as LogoFormat;
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (bytes.length === 0) {
    throw new BadRequestException('El archivo del logo está vacío.');
  }
  if (bytes.length > BRAND_LOGO_MAX_BYTES) {
    throw new BadRequestException('El logo supera el tamaño máximo permitido (2 MB).');
  }
  const actual = detectLogoFormat(bytes);
  if (actual !== declared) {
    throw new BadRequestException('El contenido del logo no coincide con una imagen PNG, JPG o WebP.');
  }
  return { bytes, format: actual };
}

const LOGO_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

export interface LocalSettingsResponse {
  branchId: number;
  businessName: string | null;
  tradeName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  logoUrl: string | null;
  primaryColor: string;
  taxRate: string;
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
    const { bytes, format } = parseLogoDataUrl(input.dataUrl);
    const dir = brandingDir();
    await mkdir(dir, { recursive: true });
    const ext = format === 'jpeg' ? 'jpg' : format;
    const filename = `${actor.branchId}-${randomBytes(8).toString('hex')}.${ext}`;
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
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const contentType = LOGO_CONTENT_TYPES[ext];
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
