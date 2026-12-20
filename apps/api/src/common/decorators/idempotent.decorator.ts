import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_KEY = 'vintia:idempotent';

/**
 * Marca una acción del personal como idempotente: el cliente debe enviar la
 * cabecera `Idempotency-Key` y, ante un reintento con la misma clave, recibe
 * la respuesta original sin volver a ejecutar la operación.
 */
export const Idempotent = (): MethodDecorator => SetMetadata(IDEMPOTENT_KEY, true);
