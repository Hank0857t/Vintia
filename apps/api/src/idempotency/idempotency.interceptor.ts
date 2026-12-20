import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { Observable, lastValueFrom, of } from 'rxjs';
import type { AuthRequest } from '../common/auth/auth-user';
import { IDEMPOTENT_KEY } from '../common/decorators/idempotent.decorator';
import { IdempotencyService } from './idempotency.service';

/**
 * Interceptor de idempotencia para acciones del personal.
 *
 * Solo actúa en endpoints decorados con `@Idempotent()`. Exige la cabecera
 * `Idempotency-Key`; la primera solicitud ejecuta la acción y guarda su
 * respuesta, y los reintentos con la misma clave y mismo cuerpo reciben
 * exactamente esa respuesta sin volver a ejecutar la operación.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotency: IdempotencyService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const isIdempotent = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!isIdempotent) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<AuthRequest>();
    const response = http.getResponse<Response>();
    const user = request.user;
    if (!user) {
      // Los endpoints idempotentes son siempre del personal autenticado.
      return next.handle();
    }

    const rawHeader = request.headers['idempotency-key'];
    const key = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim();
    if (!key || key.length < 8 || key.length > 128) {
      throw new BadRequestException(
        'Envía la cabecera Idempotency-Key (entre 8 y 128 caracteres) para esta acción.',
      );
    }

    const action = `${request.method.toUpperCase()} ${request.route?.path ?? request.path}`;
    const requestHash = this.idempotency.hashRequest({
      body: request.body ?? null,
      params: request.params ?? {},
      query: request.query ?? {},
    });

    const claim = await this.idempotency.claim({
      userId: user.id,
      key,
      action,
      requestHash,
    });

    if (claim.kind === 'replay') {
      response.status(claim.statusCode);
      return of(claim.body);
    }
    if (claim.kind === 'conflict') {
      throw new ConflictException(claim.message);
    }

    try {
      const result: unknown = await lastValueFrom(next.handle());
      await this.idempotency.complete({
        id: claim.id,
        statusCode: response.statusCode,
        body: result,
      });
      return of(result);
    } catch (error: unknown) {
      await this.idempotency.release(claim.id);
      throw error;
    }
  }
}
