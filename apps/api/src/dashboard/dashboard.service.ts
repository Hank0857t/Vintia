import { Injectable, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import type {
  DashboardPurchasesQuery,
  DashboardRangeQuery,
  DashboardSalesQuery,
  DashboardTopProductsQuery,
  PaymentMethod,
} from '@vintia/shared';
import type { AuthUser } from '../common/auth/auth-user';
import { resolveDateRange, toPgTimestamp, type ResolvedDateRange } from '../common/date-range';
import {
  dec,
  formatMoney,
  formatQuantity,
  roundMoney,
  sumMoney,
} from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

export interface DashboardSummaryResponse {
  from: string;
  to: string;
  timezone: string;
  generatedAt: string;
  /** Suma de `OrderItem.lineTotal` de ítems ENTREGADO con `deliveredAt` en el rango. */
  salesTotal: string;
  deliveredItems: number;
  /** Cuentas distintas con al menos un ítem entregado en el rango. */
  tickets: number;
  averageTicket: string;
  cancelledCount: number;
  cancelledTotal: string;
  cashIncome: string;
  cashExpense: string;
  lowStockCount: number;
  openTables: number;
  averageAcceptSeconds: number;
  averageServiceSeconds: number;
}

export interface DashboardSeriesPoint {
  bucket: string;
  label: string;
  total: string;
  items: number;
}

export interface DashboardSalesResponse {
  from: string;
  to: string;
  timezone: string;
  groupBy: DashboardSalesQuery['groupBy'];
  series: DashboardSeriesPoint[];
}

export interface DashboardTopProductsResponse {
  from: string;
  to: string;
  timezone: string;
  items: Array<{
    productId: number;
    name: string;
    quantity: number;
    revenue: string;
    lines: number;
  }>;
}

export interface DashboardPurchasesResponse {
  from: string;
  to: string;
  timezone: string;
  groupBy: DashboardPurchasesQuery['groupBy'];
  total: string;
  count: number;
  series: Array<{ bucket: string; label: string; total: string; count: number }>;
}

export interface DashboardCashResponse {
  from: string;
  to: string;
  timezone: string;
  totalIncome: string;
  totalExpense: string;
  byPaymentMethod: Record<PaymentMethod, string>;
  series: Array<{ bucket: string; income: string; expense: string }>;
}

export interface DashboardLowStockResponse {
  generatedAt: string;
  items: Array<{
    productId: number;
    name: string;
    sku: string | null;
    unit: string;
    categoryName: string;
    quantity: string;
    minStock: string;
  }>;
  total: number;
}

export interface DashboardTimesResponse {
  from: string;
  to: string;
  timezone: string;
  avgToAcceptSeconds: number;
  avgToDeliverSeconds: number;
  avgAcceptToDeliverSeconds: number;
  acceptedSamples: number;
  deliveredSamples: number;
}

const PAYMENT_METHODS: PaymentMethod[] = ['EFECTIVO', 'TARJETA', 'YAPE_PLIN', 'OTRO'];

type PeriodGroupBy = 'day' | 'week' | 'month' | 'hour';

function periodFormat(groupBy: PeriodGroupBy): string {
  if (groupBy === 'hour') return 'YYYY-MM-DD HH24:00';
  if (groupBy === 'month') return 'YYYY-MM';
  return 'YYYY-MM-DD';
}

function periodUnit(groupBy: PeriodGroupBy): string {
  switch (groupBy) {
    case 'week':
      return 'week';
    case 'month':
      return 'month';
    case 'hour':
      return 'hour';
    default:
      return 'day';
  }
}

function toPeriodGroupBy(groupBy: string): PeriodGroupBy {
  if (groupBy === 'week' || groupBy === 'month' || groupBy === 'hour') return groupBy;
  return 'day';
}

/**
 * Dashboard (Módulo 11): métricas agregadas en SQL, siempre filtradas por el
 * local del actor y por días de negocio en su zona horaria.
 *
 * Definiciones operativas:
 * - Venta: `OrderItem.lineTotal` de ítems `ENTREGADO`, asignada por `deliveredAt`.
 * - Ticket promedio: ventas / cuentas (`checkId`) distintas con ítems entregados.
 * - Compra: `Purchase.total` de compras `RECIBIDA`, por `receivedAt`.
 * - Ingresos/egresos: `CashMovement` por `createdAt`; pagos por `Payment.createdAt`.
 * - Tiempo de atención: `deliveredAt - createdAt` (y `acceptedAt - createdAt`).
 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(
    actor: AuthUser,
    query: DashboardRangeQuery,
  ): Promise<DashboardSummaryResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);
    const branchId = branch.id;

    const deliveredRows = await this.prisma.$queryRaw<
      Array<{
        salesTotal: string;
        deliveredItems: number;
        tickets: number;
        avgAcceptSeconds: number;
        avgServiceSeconds: number;
      }>
    >(Prisma.sql`
      SELECT
        COALESCE(SUM(oi."lineTotal"), 0)::text AS "salesTotal",
        COUNT(*)::int AS "deliveredItems",
        COUNT(DISTINCT oi."checkId")::int AS tickets,
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (oi."acceptedAt" - oi."createdAt")))), 0)::int AS "avgAcceptSeconds",
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (oi."deliveredAt" - oi."createdAt")))), 0)::int AS "avgServiceSeconds"
      FROM "OrderItem" oi
      JOIN "TableSession" s ON s.id = oi."sessionId"
      WHERE s."branchId" = ${branchId}
        AND oi.status = 'ENTREGADO'
        AND oi."deliveredAt" >= ${start}::timestamp
        AND oi."deliveredAt" < ${end}::timestamp
    `);
    const delivered = deliveredRows[0] ?? {
      salesTotal: '0',
      deliveredItems: 0,
      tickets: 0,
      avgAcceptSeconds: 0,
      avgServiceSeconds: 0,
    };

    const cancelledRows = await this.prisma.$queryRaw<
      Array<{ cancelledCount: number; cancelledTotal: string }>
    >(Prisma.sql`
      SELECT
        COUNT(*)::int AS "cancelledCount",
        COALESCE(SUM(oi."lineTotal"), 0)::text AS "cancelledTotal"
      FROM "OrderItem" oi
      JOIN "TableSession" s ON s.id = oi."sessionId"
      WHERE s."branchId" = ${branchId}
        AND oi.status = 'ANULADO'
        AND oi."cancelledAt" >= ${start}::timestamp
        AND oi."cancelledAt" < ${end}::timestamp
    `);
    const cancelled = cancelledRows[0] ?? { cancelledCount: 0, cancelledTotal: '0' };

    const cashRows = await this.prisma.$queryRaw<Array<{ type: string; total: string }>>(
      Prisma.sql`
        SELECT cm.type::text AS type, COALESCE(SUM(cm.amount), 0)::text AS total
        FROM "CashMovement" cm
        WHERE cm."branchId" = ${branchId}
          AND cm."createdAt" >= ${start}::timestamp
          AND cm."createdAt" < ${end}::timestamp
        GROUP BY cm.type
      `,
    );
    let cashIncome = new Prisma.Decimal(0);
    let cashExpense = new Prisma.Decimal(0);
    for (const row of cashRows) {
      if (row.type === 'INGRESO') cashIncome = dec(row.total);
      if (row.type === 'EGRESO') cashExpense = dec(row.total);
    }

    const lowStockRows = await this.prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS count
      FROM "StockLevel" sl
      JOIN "Product" p ON p.id = sl."productId"
      WHERE sl."branchId" = ${branchId}
        AND p."isActive" = true
        AND sl.quantity <= sl."minStock"
    `);
    const lowStockCount = lowStockRows[0]?.count ?? 0;
    const openTables = await this.prisma.table.count({
      where: {
        branchId,
        isVirtual: false,
        status: { in: ['OCUPADA', 'POR_COBRAR'] },
      },
    });

    const salesTotal = roundMoney(dec(delivered.salesTotal));
    const averageTicket =
      delivered.tickets > 0
        ? formatMoney(roundMoney(salesTotal.div(delivered.tickets)))
        : '0.00';

    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      generatedAt: new Date().toISOString(),
      salesTotal: formatMoney(salesTotal),
      deliveredItems: delivered.deliveredItems,
      tickets: delivered.tickets,
      averageTicket,
      cancelledCount: cancelled.cancelledCount,
      cancelledTotal: formatMoney(dec(cancelled.cancelledTotal)),
      cashIncome: formatMoney(cashIncome),
      cashExpense: formatMoney(cashExpense),
      lowStockCount,
      openTables,
      averageAcceptSeconds: delivered.avgAcceptSeconds,
      averageServiceSeconds: delivered.avgServiceSeconds,
    };
  }

  async getSales(
    actor: AuthUser,
    query: DashboardSalesQuery,
  ): Promise<DashboardSalesResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);

    if (query.groupBy === 'table') {
      const rows = await this.prisma.$queryRaw<
        Array<{ tableId: number; label: string; total: string; items: number }>
      >(Prisma.sql`
        SELECT
          s."tableId" AS "tableId",
          CASE WHEN t."isVirtual" THEN 'Mostrador' ELSE 'Mesa ' || t.number END AS label,
          COALESCE(SUM(oi."lineTotal"), 0)::text AS total,
          COUNT(*)::int AS items
        FROM "OrderItem" oi
        JOIN "TableSession" s ON s.id = oi."sessionId"
        JOIN "Table" t ON t.id = s."tableId"
        WHERE s."branchId" = ${branch.id}
          AND oi.status = 'ENTREGADO'
          AND oi."deliveredAt" >= ${start}::timestamp
          AND oi."deliveredAt" < ${end}::timestamp
        GROUP BY s."tableId", t."isVirtual", t.number
        ORDER BY SUM(oi."lineTotal") DESC, t.number ASC
      `);
      return {
        from: range.from,
        to: range.to,
        timezone: range.timezone,
        groupBy: query.groupBy,
        series: rows.map((row) => ({
          bucket: `table:${row.tableId}`,
          label: row.label,
          total: formatMoney(dec(row.total)),
          items: row.items,
        })),
      };
    }

    const groupBy = toPeriodGroupBy(query.groupBy);
    const unit = periodUnit(groupBy);
    const format = periodFormat(groupBy);
    const rows = await this.prisma.$queryRaw<
      Array<{ bucket: string; total: string; items: number }>
    >(Prisma.sql`
      SELECT
        to_char(
          date_trunc(${unit}::text, (oi."deliveredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${range.timezone}::text),
          ${format}::text
        ) AS bucket,
        COALESCE(SUM(oi."lineTotal"), 0)::text AS total,
        COUNT(*)::int AS items
      FROM "OrderItem" oi
      JOIN "TableSession" s ON s.id = oi."sessionId"
      WHERE s."branchId" = ${branch.id}
        AND oi.status = 'ENTREGADO'
        AND oi."deliveredAt" >= ${start}::timestamp
        AND oi."deliveredAt" < ${end}::timestamp
      GROUP BY 1
      ORDER BY 1
    `);
    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      groupBy: query.groupBy,
      series: rows.map((row) => ({
        bucket: row.bucket,
        label: row.bucket,
        total: formatMoney(dec(row.total)),
        items: row.items,
      })),
    };
  }

  async getTopProducts(
    actor: AuthUser,
    query: DashboardTopProductsQuery,
  ): Promise<DashboardTopProductsResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);
    const rows = await this.prisma.$queryRaw<
      Array<{ productId: number; name: string; quantity: string; revenue: string; lines: number }>
    >(Prisma.sql`
      SELECT
        oi."productId" AS "productId",
        p.name AS name,
        COALESCE(SUM(oi."baseQuantity"), 0)::text AS quantity,
        COALESCE(SUM(oi."lineTotal"), 0)::text AS revenue,
        COUNT(*)::int AS lines
      FROM "OrderItem" oi
      JOIN "TableSession" s ON s.id = oi."sessionId"
      JOIN "Product" p ON p.id = oi."productId"
      WHERE s."branchId" = ${branch.id}
        AND oi.status = 'ENTREGADO'
        AND oi."deliveredAt" >= ${start}::timestamp
        AND oi."deliveredAt" < ${end}::timestamp
      GROUP BY oi."productId", p.name
      ORDER BY SUM(oi."lineTotal") DESC, SUM(oi."baseQuantity") DESC, p.name ASC
      LIMIT ${query.limit}
    `);
    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      items: rows.map((row) => ({
        productId: row.productId,
        name: row.name,
        quantity: Number(formatQuantity(dec(row.quantity))),
        revenue: formatMoney(dec(row.revenue)),
        lines: row.lines,
      })),
    };
  }

  async getPurchases(
    actor: AuthUser,
    query: DashboardPurchasesQuery,
  ): Promise<DashboardPurchasesResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);
    const unit = periodUnit(toPeriodGroupBy(query.groupBy));
    const format = periodFormat(toPeriodGroupBy(query.groupBy));
    const rows = await this.prisma.$queryRaw<
      Array<{ bucket: string; total: string; count: number }>
    >(Prisma.sql`
      SELECT
        to_char(
          date_trunc(${unit}::text, (p."receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${range.timezone}::text),
          ${format}::text
        ) AS bucket,
        COALESCE(SUM(p.total), 0)::text AS total,
        COUNT(*)::int AS "count"
      FROM "Purchase" p
      WHERE p."branchId" = ${branch.id}
        AND p.status = 'RECIBIDA'
        AND p."receivedAt" >= ${start}::timestamp
        AND p."receivedAt" < ${end}::timestamp
      GROUP BY 1
      ORDER BY 1
    `);
    const totals = rows.map((row) => dec(row.total));
    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      groupBy: query.groupBy,
      total: formatMoney(sumMoney(totals)),
      count: rows.reduce((acc, row) => acc + row.count, 0),
      series: rows.map((row) => ({
        bucket: row.bucket,
        label: row.bucket,
        total: formatMoney(dec(row.total)),
        count: row.count,
      })),
    };
  }

  async getCash(actor: AuthUser, query: DashboardRangeQuery): Promise<DashboardCashResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);

    const rows = await this.prisma.$queryRaw<
      Array<{ bucket: string; income: string; expense: string }>
    >(Prisma.sql`
      SELECT
        to_char(
          date_trunc('day', (cm."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${range.timezone}::text),
          'YYYY-MM-DD'::text
        ) AS bucket,
        COALESCE(SUM(CASE WHEN cm.type = 'INGRESO' THEN cm.amount ELSE 0 END), 0)::text AS income,
        COALESCE(SUM(CASE WHEN cm.type = 'EGRESO' THEN cm.amount ELSE 0 END), 0)::text AS expense
      FROM "CashMovement" cm
      WHERE cm."branchId" = ${branch.id}
        AND cm."createdAt" >= ${start}::timestamp
        AND cm."createdAt" < ${end}::timestamp
      GROUP BY 1
      ORDER BY 1
    `);

    const paymentRows = await this.prisma.$queryRaw<Array<{ method: PaymentMethod; total: string }>>(
      Prisma.sql`
        SELECT p.method::text AS method, COALESCE(SUM(p.amount), 0)::text AS total
        FROM "Payment" p
        WHERE p."branchId" = ${branch.id}
          AND p."createdAt" >= ${start}::timestamp
          AND p."createdAt" < ${end}::timestamp
        GROUP BY p.method
      `,
    );
    const refundRows = await this.prisma.$queryRaw<
      Array<{ method: PaymentMethod; total: string }>
    >(
      Prisma.sql`
        SELECT p.method::text AS method, COALESCE(SUM(pr.amount), 0)::text AS total
        FROM "PaymentRefund" pr
        JOIN "Payment" p ON p.id = pr."paymentId"
        WHERE pr."branchId" = ${branch.id}
          AND pr."createdAt" >= ${start}::timestamp
          AND pr."createdAt" < ${end}::timestamp
        GROUP BY p.method
      `,
    );
    const byPaymentMethod: Record<PaymentMethod, string> = {
      EFECTIVO: '0.00',
      TARJETA: '0.00',
      YAPE_PLIN: '0.00',
      OTRO: '0.00',
    };
    for (const method of PAYMENT_METHODS) {
      const row = paymentRows.find((item) => item.method === method);
      const refundRow = refundRows.find((item) => item.method === method);
      const net = roundMoney(dec(row?.total ?? '0').minus(dec(refundRow?.total ?? '0')));
      byPaymentMethod[method] = formatMoney(net);
    }

    const totalIncome = sumMoney(rows.map((row) => dec(row.income)));
    const totalExpense = sumMoney(rows.map((row) => dec(row.expense)));
    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      totalIncome: formatMoney(totalIncome),
      totalExpense: formatMoney(totalExpense),
      byPaymentMethod,
      series: rows.map((row) => ({
        bucket: row.bucket,
        income: formatMoney(dec(row.income)),
        expense: formatMoney(dec(row.expense)),
      })),
    };
  }

  async getLowStock(actor: AuthUser): Promise<DashboardLowStockResponse> {
    const branch = await this.getBranch(actor.branchId);
    const rows = await this.prisma.$queryRaw<
      Array<{
        productId: number;
        name: string;
        sku: string | null;
        unit: string;
        categoryName: string;
        quantity: string;
        minStock: string;
      }>
    >(Prisma.sql`
      SELECT
        sl."productId" AS "productId",
        p.name AS name,
        p.sku AS sku,
        u.abbreviation AS unit,
        c.name AS "categoryName",
        sl.quantity::text AS quantity,
        sl."minStock"::text AS "minStock"
      FROM "StockLevel" sl
      JOIN "Product" p ON p.id = sl."productId"
      JOIN "Unit" u ON u.id = p."unitId"
      JOIN "Category" c ON c.id = p."categoryId"
      WHERE sl."branchId" = ${branch.id}
        AND p."isActive" = true
        AND sl.quantity <= sl."minStock"
      ORDER BY (sl."minStock" - sl.quantity) DESC, p.name ASC
    `);
    return {
      generatedAt: new Date().toISOString(),
      items: rows.map((row) => ({
        productId: row.productId,
        name: row.name,
        sku: row.sku,
        unit: row.unit,
        categoryName: row.categoryName,
        quantity: formatQuantity(dec(row.quantity)),
        minStock: formatQuantity(dec(row.minStock)),
      })),
      total: rows.length,
    };
  }

  async getTimes(actor: AuthUser, query: DashboardRangeQuery): Promise<DashboardTimesResponse> {
    const { branch, range } = await this.resolveContext(actor.branchId, query);
    const start = toPgTimestamp(range.startUtc);
    const end = toPgTimestamp(range.endUtc);
    const rows = await this.prisma.$queryRaw<
      Array<{
        avgToAcceptSeconds: number;
        avgToDeliverSeconds: number;
        avgAcceptToDeliverSeconds: number;
        acceptedSamples: number;
        deliveredSamples: number;
      }>
    >(Prisma.sql`
      SELECT
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (oi."acceptedAt" - oi."createdAt")))), 0)::int AS "avgToAcceptSeconds",
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (oi."deliveredAt" - oi."createdAt")))), 0)::int AS "avgToDeliverSeconds",
        COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (oi."deliveredAt" - oi."acceptedAt")))), 0)::int AS "avgAcceptToDeliverSeconds",
        COUNT(oi."acceptedAt")::int AS "acceptedSamples",
        COUNT(oi."deliveredAt")::int AS "deliveredSamples"
      FROM "OrderItem" oi
      JOIN "TableSession" s ON s.id = oi."sessionId"
      WHERE s."branchId" = ${branch.id}
        AND oi."createdAt" >= ${start}::timestamp
        AND oi."createdAt" < ${end}::timestamp
        AND (oi."acceptedAt" IS NOT NULL OR oi."deliveredAt" IS NOT NULL)
    `);
    const data = rows[0] ?? {
      avgToAcceptSeconds: 0,
      avgToDeliverSeconds: 0,
      avgAcceptToDeliverSeconds: 0,
      acceptedSamples: 0,
      deliveredSamples: 0,
    };
    return {
      from: range.from,
      to: range.to,
      timezone: range.timezone,
      avgToAcceptSeconds: data.avgToAcceptSeconds,
      avgToDeliverSeconds: data.avgToDeliverSeconds,
      avgAcceptToDeliverSeconds: data.avgAcceptToDeliverSeconds,
      acceptedSamples: data.acceptedSamples,
      deliveredSamples: data.deliveredSamples,
    };
  }

  /** Genera el reporte del Dashboard en Excel (.xlsx) con una hoja por bloque. */
  async exportExcel(
    actor: AuthUser,
    query: DashboardRangeQuery,
  ): Promise<{ filename: string; content: Buffer }> {
    const [summary, sales, top, purchases, cash, lowStock, times] = await Promise.all([
      this.getSummary(actor, query),
      this.getSales(actor, { ...query, groupBy: 'day' }),
      this.getTopProducts(actor, { ...query, limit: 20 }),
      this.getPurchases(actor, { ...query, groupBy: 'day' }),
      this.getCash(actor, query),
      this.getLowStock(actor),
      this.getTimes(actor, query),
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Vintia';
    workbook.created = new Date();

    const addSheet = (
      name: string,
      title: string,
      headers: string[],
      rows: Array<Array<string | number>>,
      widths: number[],
    ): void => {
      const sheet = workbook.addWorksheet(name);
      sheet.mergeCells(1, 1, 1, headers.length);
      const titleCell = sheet.getCell(1, 1);
      titleCell.value = `${title} · ${summary.from} a ${summary.to}`;
      titleCell.font = { bold: true, size: 13, color: { argb: 'FF2A1A17' } };
      sheet.addRow([]);
      const headerRow = sheet.addRow(headers);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8B1E3F' } };
        cell.alignment = { vertical: 'middle' };
      });
      headers.forEach((_, index) => {
        sheet.getColumn(index + 1).width = widths[index] ?? 18;
      });
      for (const row of rows) sheet.addRow(row);
      sheet.views = [{ state: 'frozen', ySplit: 3 }];
    };

    addSheet(
      'Resumen',
      'Resumen del local',
      ['Indicador', 'Valor'],
      [
        ['Ventas totales', `S/ ${summary.salesTotal}`],
        ['Ítems entregados', summary.deliveredItems],
        ['Cuentas con consumo', summary.tickets],
        ['Ticket promedio', `S/ ${summary.averageTicket}`],
        ['Pedidos anulados', summary.cancelledCount],
        ['Monto anulado', `S/ ${summary.cancelledTotal}`],
        ['Tiempo promedio de aceptación (s)', summary.averageAcceptSeconds],
        ['Tiempo promedio de atención (s)', summary.averageServiceSeconds],
        ['Productos con stock bajo', summary.lowStockCount],
        ['Mesas abiertas', summary.openTables],
        ['Rango', `${summary.from} a ${summary.to} (${summary.timezone})`],
        ['Generado', summary.generatedAt],
      ],
      [34, 30],
    );

    addSheet(
      'Ventas por día',
      'Ventas entregadas por día',
      ['Periodo', 'Ventas (S/)', 'Ítems'],
      sales.series.map((point) => [point.bucket, Number(point.total), point.items]),
      [22, 16, 12],
    );

    addSheet(
      'Top productos',
      'Productos más vendidos',
      ['#', 'Producto', 'Cantidad', 'Ingresos (S/)', 'Líneas'],
      top.items.map((item, index) => [
        index + 1,
        item.name,
        item.quantity,
        Number(item.revenue),
        item.lines,
      ]),
      [6, 34, 12, 16, 12],
    );

    addSheet(
      'Compras',
      'Compras recibidas por día',
      ['Periodo', 'Total (S/)', 'Compras'],
      purchases.series.map((point) => [point.bucket, Number(point.total), point.count]),
      [22, 16, 12],
    );

    addSheet(
      'Caja',
      'Resumen de caja y medios de pago',
      ['Concepto', 'Monto (S/)'],
      [
        ['Ingresos totales', Number(cash.totalIncome)],
        ['Egresos totales', Number(cash.totalExpense)],
        ['Efectivo', Number(cash.byPaymentMethod.EFECTIVO)],
        ['Tarjeta', Number(cash.byPaymentMethod.TARJETA)],
        ['Yape / Plin', Number(cash.byPaymentMethod.YAPE_PLIN)],
        ['Otro', Number(cash.byPaymentMethod.OTRO)],
      ],
      [28, 18],
    );

    addSheet(
      'Caja por día',
      'Movimientos de caja por día',
      ['Periodo', 'Ingresos (S/)', 'Egresos (S/)'],
      cash.series.map((point) => [point.bucket, Number(point.income), Number(point.expense)]),
      [22, 16, 16],
    );

    addSheet(
      'Stock bajo',
      'Productos en o bajo el stock mínimo',
      ['Producto', 'Categoría', 'SKU', 'Actual', 'Mínimo', 'Unidad'],
      lowStock.items.map((item) => [
        item.name,
        item.categoryName,
        item.sku ?? '',
        Number(item.quantity),
        Number(item.minStock),
        item.unit,
      ]),
      [30, 22, 16, 12, 12, 12],
    );

    addSheet(
      'Tiempos',
      'Tiempos de atención',
      ['Métrica', 'Valor (s)', 'Muestras'],
      [
        ['Pedido → aceptado', times.avgToAcceptSeconds, times.acceptedSamples],
        ['Pedido → entregado', times.avgToDeliverSeconds, times.deliveredSamples],
        ['Aceptado → entregado', times.avgAcceptToDeliverSeconds, times.deliveredSamples],
      ],
      [28, 14, 12],
    );

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: `dashboard_${summary.from}_${summary.to}.xlsx`,
      content: Buffer.from(buffer),
    };
  }

  private async resolveContext(
    branchId: number,
    query: { from?: string; to?: string },
  ): Promise<{
    branch: { id: number; timezone: string };
    range: ResolvedDateRange;
  }> {
    const branch = await this.getBranch(branchId);
    const range = resolveDateRange(branch.timezone, query.from, query.to, 6);
    return { branch, range };
  }

  private async getBranch(branchId: number): Promise<{ id: number; timezone: string }> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, timezone: true },
    });
    if (!branch) throw new NotFoundException('El local no existe.');
    return branch;
  }
}
