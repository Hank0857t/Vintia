import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

export interface AttendanceQrCodeResponse {
  /** Código de 6 dígitos que se muestra en la pantalla del local. */
  code: string;
  /** Cada cuántos segundos rota el código (configuración del local). */
  rotationSeconds: number;
  /** Segundos restantes antes de la próxima rotación. */
  validForSeconds: number;
  generatedAt: string;
}

/**
 * QR rotativo del local para marcar asistencia.
 *
 * El código se deriva con HMAC-SHA256 del local y de la franja de tiempo
 * actual (`attendanceQrRotationSeconds`, 30 s por defecto); no se guarda en
 * base de datos. Se acepta también el código de la franja anterior para
 * tolerar que la pantalla haya rotado mientras el empleado escribía.
 */
@Injectable()
export class AttendanceQrService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async getCurrentCode(branchId: number): Promise<AttendanceQrCodeResponse> {
    const rotationSeconds = await this.getRotationSeconds(branchId);
    const secret = this.getSecret();
    const nowMs = Date.now();
    const slot = Math.floor(nowMs / (rotationSeconds * 1000));
    const code = this.codeForSlot(branchId, slot, secret);
    const nextSlotMs = (slot + 1) * rotationSeconds * 1000;

    return {
      code,
      rotationSeconds,
      validForSeconds: Math.max(1, Math.ceil((nextSlotMs - nowMs) / 1000)),
      generatedAt: new Date(nowMs).toISOString(),
    };
  }

  async verify(branchId: number, code: string): Promise<boolean> {
    const rotationSeconds = await this.getRotationSeconds(branchId);
    const secret = this.getSecret();
    const slot = Math.floor(Date.now() / (rotationSeconds * 1000));
    const candidates = [
      this.codeForSlot(branchId, slot, secret),
      this.codeForSlot(branchId, slot - 1, secret),
    ];
    const provided = Buffer.from(code, 'utf8');

    return candidates.some((candidate) => {
      const expected = Buffer.from(candidate, 'utf8');
      return expected.length === provided.length && timingSafeEqual(expected, provided);
    });
  }

  private async getRotationSeconds(branchId: number): Promise<number> {
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId },
      select: { attendanceQrRotationSeconds: true },
    });
    const value = settings?.attendanceQrRotationSeconds ?? 30;
    return Number.isInteger(value) && value >= 5 ? value : 30;
  }

  private getSecret(): string {
    const secret = this.config.get<string>('ATTENDANCE_QR_SECRET')?.trim();
    if (!secret || secret.length < 16) {
      throw new InternalServerErrorException(
        'ATTENDANCE_QR_SECRET no está configurado (mínimo 16 caracteres).',
      );
    }
    return secret;
  }

  private codeForSlot(branchId: number, slot: number, secret: string): string {
    const digest = createHmac('sha256', secret)
      .update(`${branchId}:${slot}`)
      .digest('hex')
      .slice(0, 12);
    const value = Number.parseInt(digest, 16) % 1_000_000;
    return value.toString().padStart(6, '0');
  }
}
