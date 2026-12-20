import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'vintia:isPublic';

/** Marca un endpoint como público (no exige JWT del personal). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
