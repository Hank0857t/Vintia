import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../common/redis/redis.service';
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

/** Intentos fallidos de QR permitidos por usuario dentro de la ventana. */
const QR_MAX_FAILURES = 5;
/** Ventana en la que se cuentan los fallos. */
const QR_FAILURE_WINDOW_MS = 10 * 60_000;
/** Bloqueo temporal al superar los intentos fallidos. */
const QR_LOCKOUT_MS = 5 * 60_000;
/** Máximo de entradas del contador antes de podar las vencidas. */
const QR_THROTTLE_PRUNE_THRESHOLD = 1000;

interface QrFailureState {
  failures: number[];
  lockedUntil: number;
}

/**
 * QR rotativo del local para marcar asistencia.
 *
 * El código se deriva con HMAC-SHA256 del local y de la franja de tiempo
 * actual (`attendanceQrRotationSeconds`, 30 s por defecto); no se guarda en
 * base de datos. Se acepta también el código de la franja anterior para
 * tolerar que la pantalla haya rotado mientras el empleado escribía.
 *
 * Los intentos fallidos se limitan por usuario (5 fallos en 10 minutos
 * bloquean 5 minutos). Con Redis el contador y el bloqueo son compartidos
 * entre instancias; sin Redis se usa un mapa en memoria local.
 */
@Injectable()
export class AttendanceQrService {
  private readonly failures = new Map<string, QrFailureState>();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private redisKey(branchId: number, userId: number): string {
    return `vintia:attendance-qr:${branchId}:${userId}`;
  }

  /** Lanza 429 si el usuario tiene el intento de QR bloqueado temporalmente. */
  async assertCanAttempt(branchId: number, userId: number): Promise<void> {
    if (this.redis.isEnabled()) {
      const lockMs = await this.redis.pttl(`${this.redisKey(branchId, userId)}:fail:lock`);
      if (lockMs !== null) {
        if (lockMs > 0) {
          const seconds = Math.max(1, Math.ceil(lockMs / 1000));
          throw new HttpException(
            `Demasiados códigos QR incorrectos. Intenta de nuevo en ${seconds} s.`,
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        return;
      }
    }
    const key = this.key(branchId, userId);
    const state = this.failures.get(key);
    if (!state || state.lockedUntil === 0) return;

    const now = Date.now();
    if (state.lockedUntil > now) {
      const seconds = Math.max(1, Math.ceil((state.lockedUntil - now) / 1000));
      throw new HttpException(
        `Demasiados códigos QR incorrectos. Intenta de nuevo en ${seconds} s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // El bloqueo vencio: se limpia el estado.
    this.failures.delete(key);
  }

  /** Registra un codigo QR incorrecto; lanza 429 si se alcanza el limite. */
  async registerFailure(branchId: number, userId: number): Promise<void> {
    if (this.redis.isEnabled()) {
      const lockedMs = await this.redis.recordFailureWithLockout(
        `${this.redisKey(branchId, userId)}:fail`,
        QR_FAILURE_WINDOW_MS,
        QR_MAX_FAILURES,
        QR_LOCKOUT_MS,
      );
      if (lockedMs !== null) {
        if (lockedMs > 0) {
          throw new HttpException(
            'Demasiados códigos QR incorrectos. Espera unos minutos antes de intentar nuevamente.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        return;
      }
    }
    const key = this.key(branchId, userId);
    const now = Date.now();
    const state = this.failures.get(key) ?? { failures: [], lockedUntil: 0 };
    state.failures = state.failures.filter((at) => now - at < QR_FAILURE_WINDOW_MS);
    state.failures.push(now);
    if (state.failures.length >= QR_MAX_FAILURES) {
      state.lockedUntil = now + QR_LOCKOUT_MS;
    }
    this.failures.set(key, state);
    this.prune(now);

    if (state.lockedUntil > now) {
      throw new HttpException(
        'Demasiados códigos QR incorrectos. Espera unos minutos antes de intentar nuevamente.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Limpia el contador de fallos tras un codigo valido. */
  async resetFailures(branchId: number, userId: number): Promise<void> {
    this.failures.delete(this.key(branchId, userId));
    if (this.redis.isEnabled()) {
      const base = this.redisKey(branchId, userId);
      await this.redis.deleteKeys([`${base}:fail`, `${base}:fail:lock`]);
    }
  }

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

  private key(branchId: number, userId: number): string {
    return `${branchId}:${userId}`;
  }

  /** Poda contadores viejos para que el mapa no crezca indefinidamente. */
  private prune(now: number): void {
    if (this.failures.size <= QR_THROTTLE_PRUNE_THRESHOLD) return;
    for (const [key, state] of this.failures) {
      if (state.lockedUntil <= now && state.failures.every((at) => now - at >= QR_FAILURE_WINDOW_MS)) {
        this.failures.delete(key);
      }
    }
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
