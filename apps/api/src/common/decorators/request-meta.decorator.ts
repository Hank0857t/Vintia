import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestMeta } from '../auth/auth-user';

/**
 * Extrae IP y user-agent de la petición para el historial de actividad.
 *
 * La IP sale de `request.ip`, que Express resuelve aplicando `trust proxy`
 * (`TRUST_PROXY`): solo confía en `X-Forwarded-For` si hay un proxy inverso
 * configurado. No se lee `X-Forwarded-For` en crudo para que un cliente directo
 * no pueda falsificar la IP de la auditoría.
 */
export function extractRequestMeta(request: Request): RequestMeta {
  const ip = request.ip || request.socket?.remoteAddress || null;
  const userAgent = request.headers['user-agent'];
  const deviceInfo =
    typeof userAgent === 'string' && userAgent.length > 0 ? userAgent.slice(0, 255) : null;

  return {
    ip: ip ? ip.slice(0, 100) : null,
    deviceInfo,
  };
}

/** Inyecta los metadatos de la petición (IP y dispositivo). */
export const RequestMetaParam = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestMeta =>
    extractRequestMeta(ctx.switchToHttp().getRequest<Request>()),
);
