import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundQuantity } from './money';

export interface PresentationOption {
  id: number;
  name: string;
  factor: Prisma.Decimal;
  salePrice: Prisma.Decimal;
  takeawayPrice?: Prisma.Decimal | null;
  volumeDiscountMinQuantity?: Prisma.Decimal | null;
  volumeDiscountPercent?: Prisma.Decimal | null;
  isActive: boolean;
}

export interface ResolvedPresentation {
  presentationId: number | null;
  presentationName: string | null;
  factor: Prisma.Decimal;
  salePrice: Prisma.Decimal;
  takeawayPrice: Prisma.Decimal;
  volumeDiscountMinQuantity: Prisma.Decimal | null;
  volumeDiscountPercent: Prisma.Decimal | null;
}

export function priceForSaleChannel(
  presentation: ResolvedPresentation,
  saleChannel: 'LOCAL' | 'PARA_LLEVAR' = 'LOCAL',
): Prisma.Decimal {
  return saleChannel === 'PARA_LLEVAR' ? presentation.takeawayPrice : presentation.salePrice;
}

/**
 * Resuelve la presentacion elegida de un producto. Sin `presentationId` se usa
 * la unidad base (`factor = 1`, precio de venta del producto).
 */
export function resolvePresentation(
  product: {
    name: string;
    salePrice: Prisma.Decimal;
    takeawayPrice?: Prisma.Decimal | null;
    presentations?: readonly PresentationOption[];
  },
  presentationId?: number,
): ResolvedPresentation {
  if (presentationId === undefined) {
    return {
      presentationId: null,
      presentationName: null,
      factor: new Prisma.Decimal(1),
      salePrice: product.salePrice,
      takeawayPrice: product.takeawayPrice ?? product.salePrice,
      volumeDiscountMinQuantity: null,
      volumeDiscountPercent: null,
    };
  }
  const presentation = product.presentations?.find((item) => item.id === presentationId);
  if (!presentation) {
    throw new BadRequestException(
      `La presentacion indicada no existe para "${product.name}".`,
    );
  }
  if (!presentation.isActive) {
    throw new BadRequestException(
      `La presentacion "${presentation.name}" de "${product.name}" esta inactiva.`,
    );
  }
  return {
    presentationId: presentation.id,
    presentationName: presentation.name,
    factor: presentation.factor,
    salePrice: presentation.salePrice,
    takeawayPrice: presentation.takeawayPrice ?? presentation.salePrice,
    volumeDiscountMinQuantity: presentation.volumeDiscountMinQuantity ?? null,
    volumeDiscountPercent: presentation.volumeDiscountPercent ?? null,
  };
}

/** Porcentaje automatico por volumen si la cantidad base alcanza el minimo. */
export function volumeDiscountPercentFor(
  product: {
    volumeDiscountMinQuantity?: Prisma.Decimal | null;
    volumeDiscountPercent?: Prisma.Decimal | null;
  },
  baseQuantity: Prisma.Decimal,
): Prisma.Decimal | null {
  const minQuantity = product.volumeDiscountMinQuantity ?? null;
  const percent = product.volumeDiscountPercent ?? null;
  if (!minQuantity || !percent) return null;
  if (minQuantity.lessThanOrEqualTo(0) || percent.lessThanOrEqualTo(0)) return null;
  return baseQuantity.greaterThanOrEqualTo(minQuantity) ? percent : null;
}

/**
 * Porcentaje automatico por volumen de la linea: si la presentacion tiene su
 * propio descuento se evalua contra la cantidad de presentaciones; si no, se
 * usa el descuento del producto contra la cantidad de unidades base.
 */
export function volumeDiscountPercentForLine(
  product: {
    volumeDiscountMinQuantity?: Prisma.Decimal | null;
    volumeDiscountPercent?: Prisma.Decimal | null;
  },
  presentation:
    | {
        volumeDiscountMinQuantity?: Prisma.Decimal | null;
        volumeDiscountPercent?: Prisma.Decimal | null;
      }
    | null
    | undefined,
  quantity: Prisma.Decimal,
  baseQuantity: Prisma.Decimal,
): Prisma.Decimal | null {
  if (
    presentation &&
    presentation.volumeDiscountMinQuantity &&
    presentation.volumeDiscountPercent
  ) {
    return volumeDiscountPercentFor(presentation, quantity);
  }
  return volumeDiscountPercentFor(product, baseQuantity);
}

/** Unidades base (stock) que representan `quantity` presentaciones. */
export function baseQuantityFor(
  quantity: Prisma.Decimal | number,
  factor: Prisma.Decimal,
): Prisma.Decimal {
  return roundQuantity(new Prisma.Decimal(quantity).times(factor));
}
