import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatMoney } from './money';

export interface ProductOptionForOrder {
  id: number;
  name: string;
  priceDelta: Prisma.Decimal;
}

export interface ProductOptionGroupForOrder {
  id: number;
  name: string;
  required: boolean;
  multiple: boolean;
  options: ProductOptionForOrder[];
}

export interface ProductWithOptions {
  name: string;
  optionGroups?: readonly ProductOptionGroupForOrder[];
}

export interface SelectedOptionSnapshot {
  optionId: number;
  groupName: string;
  optionName: string;
  priceDelta: string;
}

export interface ResolvedProductOptions {
  snapshot: SelectedOptionSnapshot[];
  totalDelta: Prisma.Decimal;
}

/**
 * Valida las opciones elegidas para un producto y devuelve el snapshot que se
 * guarda en el pedido junto con la suma de adicionales.
 */
export function resolveProductOptions(
  product: ProductWithOptions,
  optionIds: readonly number[] | undefined,
): ResolvedProductOptions {
  const ids = [...new Set(optionIds ?? [])];
  const groups = product.optionGroups ?? [];
  const optionByGroup = new Map<number, { group: ProductOptionGroupForOrder; option: ProductOptionForOrder }>();
  for (const group of groups) {
    for (const option of group.options) {
      optionByGroup.set(option.id, { group, option });
    }
  }

  for (const id of ids) {
    if (!optionByGroup.has(id)) {
      throw new BadRequestException(
        `La opcion #${id} no existe para "${product.name}".`,
      );
    }
  }

  for (const group of groups) {
    const chosen = group.options.filter((option) => ids.includes(option.id));
    if (group.required && chosen.length === 0) {
      throw new BadRequestException(
        `Elige al menos una opcion en "${group.name}" para "${product.name}".`,
      );
    }
    if (!group.multiple && chosen.length > 1) {
      throw new BadRequestException(
        `El grupo "${group.name}" de "${product.name}" permite una sola opcion.`,
      );
    }
  }

  const snapshot: SelectedOptionSnapshot[] = [];
  let totalDelta = new Prisma.Decimal(0);
  for (const group of groups) {
    for (const option of group.options) {
      if (!ids.includes(option.id)) continue;
      totalDelta = totalDelta.plus(option.priceDelta);
      snapshot.push({
        optionId: option.id,
        groupName: group.name,
        optionName: option.name,
        priceDelta: formatMoney(option.priceDelta),
      });
    }
  }
  return { snapshot, totalDelta };
}
