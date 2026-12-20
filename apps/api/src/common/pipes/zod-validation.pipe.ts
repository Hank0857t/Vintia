import {
  BadRequestException,
  Injectable,
  PipeTransform,
} from '@nestjs/common';
import type { ZodTypeAny, output } from 'zod';

interface ZodIssueLike {
  path: Array<string | number>;
  message: string;
}

/**
 * Pipe de validación con Zod. Sustituye a los DTO con class-validator usando
 * los mismos esquemas que comparten los frontends (`@vintia/shared`).
 */
@Injectable()
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform<unknown, output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): output<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues = result.error.issues as ZodIssueLike[];
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Los datos enviados no son válidos.',
        details: issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return result.data;
  }
}
