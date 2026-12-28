import { randomInt } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { GuestAuthUser, RequestMeta } from '../common/auth/auth-user';
import { createOpenCheck, recalculateCheckTotal } from '../common/check-totals';
import {
  DOMAIN_EVENTS,
  type RouletteSpunEvent,
} from '../common/events/domain-events';
import { formatMoney, formatRate } from '../common/money';
import { OutboxService } from '../common/outbox/outbox.service';
import {
  lockCheckRow,
  lockOpenCashRegister,
  lockSessionRow,
  lockStockProducts,
} from '../common/prisma-locks';
import { availableQuantitiesByProduct } from '../common/stock-reservations';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';

export interface RouletteSegment {
  id: number;
  name: string;
}

export interface RouletteStatusResponse {
  enabled: boolean;
  available: boolean;
  spun: boolean;
  segments: RouletteSegment[];
  result: {
    won: boolean;
    prizeName: string | null;
    orderItemId: number | null;
  } | null;
}

export interface RouletteSpinResponse {
  won: boolean;
  prizeId: number | null;
  prizeName: string | null;
  orderItemId: number | null;
  segmentIndex: number;
}

type PrizeWithProduct = Prisma.RoulettePrizeGetPayload<{
  include: {
    product: { select: { id: true; name: true; isActive: true } };
    presentation: { select: { id: true; name: true; factor: true; isActive: true } };
  };
}>;

function prizeDisplayName(
  productName: string,
  presentationName: string | null | undefined,
): string {
  return presentationName ? `${productName} ${presentationName}` : productName;
}

@Injectable()
export class RouletteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly outbox: OutboxService,
  ) {}

  async getStatus(guest: GuestAuthUser): Promise<RouletteStatusResponse> {
    const settings = await this.prisma.localSettings.findUnique({
      where: { branchId: guest.branchId },
      select: { rouletteEnabled: true },
    });
    if (!settings?.rouletteEnabled) {
      return { enabled: false, available: false, spun: false, segments: [], result: null };
    }
    const session = await this.prisma.tableSession.findFirst({
      where: { id: guest.sessionId, branchId: guest.branchId },
      select: { id: true, closedAt: true },
    });
    if (!session || session.closedAt) {
      return { enabled: true, available: false, spun: false, segments: [], result: null };
    }
    const existing = await this.prisma.rouletteSpin.findUnique({
      where: { sessionId: session.id },
      select: { won: true, prizeName: true, orderItemId: true },
    });
    if (existing) {
      return {
        enabled: true,
        available: false,
        spun: true,
        segments: [],
        result: {
          won: existing.won,
          prizeName: existing.prizeName,
          orderItemId: existing.orderItemId,
        },
      };
    }
    const { eligible } = await this.loadPrizes(this.prisma, guest.branchId, false);
    const segments = eligible.map((prize) => ({
      id: prize.id,
      name: prizeDisplayName(prize.product.name, prize.presentation?.name),
    }));
    return {
      enabled: true,
      available: segments.length > 0,
      spun: false,
      segments,
      result: null,
    };
  }

  async spin(guest: GuestAuthUser, meta: RequestMeta): Promise<RouletteSpinResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      await lockSessionRow(tx, guest.sessionId);
      const session = await tx.tableSession.findUnique({
        where: { id: guest.sessionId },
        include: { table: { select: { id: true, number: true, isActive: true } } },
      });
      if (!session || session.branchId !== guest.branchId) {
        throw new NotFoundException('La sesion de mesa no existe.');
      }
      if (!session.table.isActive) {
        throw new ConflictException('La mesa no esta disponible.');
      }
      if (session.closedAt) {
        throw new ConflictException('La mesa ya fue cerrada. ¡Gracias por tu visita!');
      }
      const settings = await tx.localSettings.findUnique({
        where: { branchId: session.branchId },
        select: { rouletteEnabled: true },
      });
      if (!settings?.rouletteEnabled) {
        throw new ConflictException('La ruleta no esta habilitada en este local.');
      }
      const existing = await tx.rouletteSpin.findUnique({
        where: { sessionId: session.id },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException('La ruleta de esta mesa ya fue girada.');
      }
      const freshGuest = await tx.guest.findFirst({
        where: { id: guest.id, sessionId: session.id },
        select: { id: true, alias: true, ageConfirmedAt: true },
      });
      if (!freshGuest) throw new NotFoundException('El invitado no pertenece a la sesion.');
      if (!freshGuest.ageConfirmedAt) {
        throw new ConflictException('Debes declarar que eres mayor de 18 años para girar.');
      }

      let checkId: number;
      if (session.accountMode === 'SHARED') {
        const sharedCheck = await tx.check.findFirst({
          where: { sessionId: session.id, status: 'ABIERTA' },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        checkId = sharedCheck
          ? sharedCheck.id
          : (await createOpenCheck(tx, session.id)).id;
      } else {
        const ownCheck = await tx.check.findFirst({
          where: { sessionId: session.id, guestId: freshGuest.id, status: 'ABIERTA' },
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        checkId = ownCheck
          ? ownCheck.id
          : (await createOpenCheck(tx, session.id, {
              label: freshGuest.alias,
              guestId: freshGuest.id,
            })).id;
      }
      await lockCheckRow(tx, checkId);
      const check = await tx.check.findUnique({ where: { id: checkId } });
      if (!check || check.status !== 'ABIERTA') {
        throw new ConflictException('La cuenta no esta abierta.');
      }
      const openRegisterId = await lockOpenCashRegister(tx, session.branchId);
      if (openRegisterId === null) {
        throw new ConflictException('La caja esta cerrada en este momento.');
      }

      const { eligible } = await this.loadPrizes(tx, session.branchId, true);
      const roll = randomInt(0, 10_000);
      let cumulative = 0;
      let selected: PrizeWithProduct | null = null;
      let selectedIndex = eligible.length;
      for (let index = 0; index < eligible.length; index += 1) {
        const prize = eligible[index];
        if (!prize) continue;
        cumulative += Math.round(Number(prize.probabilityPercent) * 100);
        if (roll < cumulative) {
          selected = prize;
          selectedIndex = index;
          break;
        }
      }

      const now = new Date();
      const zero = new Prisma.Decimal(0);
      let prizeName: string | null = null;
      let orderItemId: number | null = null;
      if (selected) {
        const factor = selected.presentation?.factor ?? new Prisma.Decimal(1);
        prizeName = prizeDisplayName(selected.product.name, selected.presentation?.name);
        const item = await tx.orderItem.create({
          data: {
            sessionId: session.id,
            checkId,
            productId: selected.productId,
            presentationId: selected.presentationId,
            presentationName: selected.presentation?.name ?? null,
            factor,
            baseQuantity: factor,
            quantity: new Prisma.Decimal(1),
            unitPrice: zero,
            saleChannel: 'LOCAL',
            discountAmount: zero,
            accountDiscountAmount: zero,
            taxAffectation: 'GRATUITO',
            taxRate: zero,
            priceIncludesIgv: false,
            taxableBase: zero,
            igvAmount: zero,
            lineTotal: zero,
            notes: 'Premio ruleta',
            status: 'ACEPTADO',
            createdByGuestId: freshGuest.id,
            confirmedAt: now,
            acceptedAt: now,
            stockDeductedAt: now,
          },
          select: { id: true },
        });
        orderItemId = item.id;
        await tx.stockLevel.update({
          where: { productId_branchId: { productId: selected.productId, branchId: session.branchId } },
          data: { quantity: { decrement: factor } },
        });
        await tx.inventoryMovement.create({
          data: {
            branchId: session.branchId,
            productId: selected.productId,
            type: 'VENTA',
            quantity: factor.negated(),
            reason: `Premio ruleta: ${prizeName}`,
            orderItemId: item.id,
            createdById: null,
          },
        });
        await recalculateCheckTotal(tx, checkId);
        await this.activity.record(
          {
            branchId: session.branchId,
            actorType: 'GUEST',
            actorId: String(freshGuest.id),
            actorName: freshGuest.alias,
            action: 'order.item.created',
            entityType: 'OrderItem',
            entityId: String(item.id),
            tableId: session.tableId,
            sessionId: session.id,
            metadata: {
              productId: selected.productId,
              productName: selected.product.name,
              presentationId: selected.presentationId,
              presentationName: selected.presentation?.name ?? null,
              quantity: 1,
              unitPrice: formatMoney(zero),
              lineTotal: formatMoney(zero),
              checkId,
              createdBy: 'guest',
              guestAlias: freshGuest.alias,
              roulettePrize: true,
              prizeName,
            },
            ip: meta.ip,
            deviceInfo: meta.deviceInfo,
          },
          tx,
        );
      }

      const spin = await tx.rouletteSpin.create({
        data: {
          branchId: session.branchId,
          sessionId: session.id,
          guestId: freshGuest.id,
          alias: freshGuest.alias,
          prizeId: selected?.id ?? null,
          prizeName,
          productId: selected?.productId ?? null,
          presentationId: selected?.presentationId ?? null,
          orderItemId,
          won: selected !== null,
        },
        select: { id: true },
      });
      await this.activity.record(
        {
          branchId: session.branchId,
          actorType: 'GUEST',
          actorId: String(freshGuest.id),
          actorName: freshGuest.alias,
          action: 'roulette.spin',
          entityType: 'RouletteSpin',
          entityId: String(spin.id),
          tableId: session.tableId,
          sessionId: session.id,
          metadata: {
            tableNumber: session.table.number,
            alias: freshGuest.alias,
            won: selected !== null,
            prizeId: selected?.id ?? null,
            prizeName,
            orderItemId,
            checkId,
            probabilityPercent: selected ? formatRate(selected.probabilityPercent) : null,
          },
          ip: meta.ip,
          deviceInfo: meta.deviceInfo,
        },
        tx,
      );

      const event: RouletteSpunEvent = {
        branchId: session.branchId,
        sessionId: session.id,
        tableId: session.tableId,
        tableNumber: session.table.number,
        guestAlias: freshGuest.alias,
        won: selected !== null,
        prizeId: selected?.id ?? null,
        prizeName,
        orderItemId,
        checkId,
        occurredAt: now.toISOString(),
      };
      await this.outbox.enqueueInTx(tx, DOMAIN_EVENTS.ROULETTE_SPUN, event);

      return {
        won: selected !== null,
        prizeId: selected?.id ?? null,
        prizeName,
        orderItemId,
        segmentIndex: selectedIndex,
      } satisfies RouletteSpinResponse;
    });
    return result;
  }

  private async loadPrizes(
    client: PrismaService | Prisma.TransactionClient,
    branchId: number,
    lockStock: boolean,
  ): Promise<{
    eligible: PrizeWithProduct[];
    availableByProduct: Map<number, Prisma.Decimal>;
  }> {
    const prizes = await client.roulettePrize.findMany({
      where: { branchId, isActive: true },
      include: {
        product: { select: { id: true, name: true, isActive: true } },
        presentation: { select: { id: true, name: true, factor: true, isActive: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    const valid = prizes.filter(
      (prize) =>
        prize.product.isActive && (prize.presentation === null || prize.presentation.isActive),
    );
    const productIds = Array.from(new Set(valid.map((prize) => prize.productId)));
    if (lockStock) {
      await lockStockProducts(client, branchId, productIds);
    }
    const availableByProduct = await availableQuantitiesByProduct(client, branchId, productIds);
    const eligible = valid.filter((prize) => {
      const needed = prize.presentation?.factor ?? new Prisma.Decimal(1);
      const available = availableByProduct.get(prize.productId) ?? new Prisma.Decimal(0);
      return available.greaterThanOrEqualTo(needed);
    });
    return { eligible, availableByProduct };
  }
}
