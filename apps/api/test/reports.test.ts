/**
 * Pruebas de integración de la Fase 8 (backend): dashboard agregado en SQL,
 * historial general/propio y exportación CSV segura.
 *
 * Crea su propio local (`Reports Local Test`) y limpia al terminar. No depende
 * de datos del local principal.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import ExcelJS from 'exceljs';
import { withoutImmutableGuards } from './immutable-cleanup';
import { PERMISSIONS } from '@vintia/shared';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';
const BRANCH_NAME = 'Reports Local Test';

interface ApiResult {
  status: number;
  body: any;
  text: string;
  headers: Headers;
}

interface ApiOptions {
  token?: string;
  branchId?: number;
  method?: string;
  idem?: string;
  body?: unknown;
}

async function api(path: string, options: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
    if (options.branchId) headers['X-Branch-Id'] = String(options.branchId);
  }
  if (options.idem) headers['Idempotency-Key'] = options.idem;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`${API_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

function expectStatus(res: ApiResult, expected: number): void {
  assert.equal(res.status, expected, `Se esperaba ${expected}. status=${res.status} body=${res.text.slice(0, 400)}`);
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function signToken(userId: number, email: string): string {
  const secret = process.env.JWT_ACCESS_SECRET ?? '';
  assert.ok(secret.length > 0, 'JWT_ACCESS_SECRET no disponible.');
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      sub: userId,
      email,
      type: 'staff',
      issuedAtMs: nowMs,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

interface State {
  branchId: number;
  staffId: number;
  staffToken: string;
  limitedId: number;
  limitedToken: string;
  roleLimitedId: number;
  barraAreaId: number;
  product1Id: number;
  product2Id: number;
  tableId: number;
  sessionId: number;
  checkId: number;
  cashRegisterId: number;
  activityLog1Id: string;
}

const state = {} as State;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
  const users = await prisma.user.findMany({
    where: { email: { endsWith: '@reports.test' } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  const branches = await prisma.branch.findMany({
    where: { name: BRANCH_NAME },
    select: { id: true },
  });
  const branchIds = branches.map((branch) => branch.id);
  const products = await prisma.product.findMany({
    where: { name: { startsWith: 'Reports ' } },
    select: { id: true },
  });
  const productIds = products.map((product) => product.id);
  const roles = await prisma.role.findMany({
    where: { name: { startsWith: 'Reports ' }, isSystem: false },
    select: { id: true },
  });
  const roleIds = roles.map((role) => role.id);

  const activityConds: Array<Record<string, unknown>> = [];
  if (branchIds.length > 0) activityConds.push({ branchId: { in: branchIds } });
  if (userIds.length > 0) activityConds.push({ actorId: { in: userIds.map(String) } });
  activityConds.push({ action: { startsWith: 'reports.test.' } });
  await prisma.activityLog.deleteMany({ where: { OR: activityConds } });

  if (branchIds.length > 0) {
    const sessionWhere = { session: { branchId: { in: branchIds } } };
    await prisma.inventoryMovement.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.payment.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.cashMovement.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.cashRegister.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.orderItem.deleteMany({ where: sessionWhere });
    await prisma.check.deleteMany({ where: sessionWhere });
    await prisma.guest.deleteMany({ where: sessionWhere });
    await prisma.tableSession.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.table.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.purchase.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: 'Reports ' } } });
    await prisma.localSettings.deleteMany({ where: { branchId: { in: branchIds } } });
  }
  if (productIds.length > 0) {
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.category.deleteMany({ where: { name: { startsWith: 'Reports ' } } });
  if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (roleIds.length > 0) {
    await prisma.rolePermission.deleteMany({ where: { roleId: { in: roleIds } } });
    await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
  }
  if (branchIds.length > 0) {
    await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
  }
  });
}

before(async () => {
  const health = await api('/health');
  expectStatus(health, 200);
  await cleanup();

  const systemRole = await prisma.role.findFirstOrThrow({ where: { isSystem: true } });
  const branch = await prisma.branch.create({
    data: { name: BRANCH_NAME, timezone: 'America/Lima', currency: 'PEN', isActive: true },
  });
  state.branchId = branch.id;
  await prisma.localSettings.create({
    data: {
      branchId: branch.id,
      businessName: BRANCH_NAME,
      taxRate: 18,
      defaultTaxAffectation: 'GRAVADO',
      currency: 'PEN',
    },
  });

  const staff = await prisma.user.create({
    data: {
      email: 'staff@reports.test',
      name: 'Reports Staff',
      passwordHash: 'not-used-in-tests',
      roleId: systemRole.id,
      isActive: true,
      branches: { create: { branchId: branch.id, isDefault: true } },
    },
  });
  state.staffId = staff.id;
  state.staffToken = signToken(staff.id, staff.email);

  const limitedRole = await prisma.role.create({
    data: { name: 'Reports Propio', description: 'Solo historial propio' },
  });
  state.roleLimitedId = limitedRole.id;
  const permissions = await prisma.permission.findMany({
    where: {
      key: {
        in: [PERMISSIONS.historial.verPropio, PERMISSIONS.historial.exportar],
      },
    },
    select: { id: true },
  });
  await prisma.rolePermission.createMany({
    data: permissions.map((permission) => ({
      roleId: limitedRole.id,
      permissionId: permission.id,
    })),
  });
  const limited = await prisma.user.create({
    data: {
      email: 'limited@reports.test',
      name: 'Reports Limited',
      passwordHash: 'not-used-in-tests',
      roleId: limitedRole.id,
      isActive: true,
      branches: { create: { branchId: branch.id, isDefault: true } },
    },
  });
  state.limitedId = limited.id;
  state.limitedToken = signToken(limited.id, limited.email);

  const category = await prisma.category.create({ data: { name: 'Reports Bebidas' } });
  state.barraAreaId = (await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } })).id;
  const undUnit = await prisma.unit.findUniqueOrThrow({ where: { abbreviation: 'UND' } });
  const product1 = await prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'Reports Pilsen',
      areaId: state.barraAreaId,
      taxAffectation: 'GRAVADO',
      unitId: undUnit.id,
      salePrice: '10.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '4.00',
    },
  });
  const product2 = await prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'Reports Ron',
      areaId: state.barraAreaId,
      taxAffectation: 'GRAVADO',
      unitId: undUnit.id,
      salePrice: '25.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '12.00',
    },
  });
  state.product1Id = product1.id;
  state.product2Id = product2.id;
  await prisma.stockLevel.createMany({
    data: [
      { productId: product1.id, branchId: branch.id, quantity: '2.000', minStock: '5.000' },
      { productId: product2.id, branchId: branch.id, quantity: '10.000', minStock: '5.000' },
    ],
  });

  const table = await prisma.table.create({
    data: {
      branchId: branch.id,
      number: 'R1',
      name: 'Reports Mesa',
      status: 'OCUPADA',
      qrToken: `reportstoken${Date.now()}xyz`,
    },
  });
  state.tableId = table.id;
  const session = await prisma.tableSession.create({
    data: {
      branchId: branch.id,
      tableId: table.id,
      pin: '4321',
      openedById: staff.id,
      openedAt: new Date('2026-12-20T14:30:00.000Z'),
    },
  });
  state.sessionId = session.id;
  const check = await prisma.check.create({
    data: { sessionId: session.id, label: 'Cuenta general', status: 'ABIERTA', total: '55.00' },
  });
  state.checkId = check.id;

  await prisma.orderItem.createMany({
    data: [
      {
        sessionId: session.id,
        checkId: check.id,
        productId: product1.id,
        quantity: 2,
        baseQuantity: 2,
        unitPrice: '10.00',
        lineTotal: '20.00',
        status: 'ENTREGADO',
        createdByUserId: staff.id,
        createdAt: new Date('2026-12-20T15:00:00.000Z'),
        acceptedAt: new Date('2026-12-20T15:01:00.000Z'),
        deliveredAt: new Date('2026-12-20T15:05:00.000Z'),
      },
      {
        sessionId: session.id,
        checkId: check.id,
        productId: product2.id,
        quantity: 1,
        baseQuantity: 1,
        unitPrice: '25.00',
        lineTotal: '25.00',
        status: 'ENTREGADO',
        createdByUserId: staff.id,
        createdAt: new Date('2026-12-20T18:00:00.000Z'),
        acceptedAt: new Date('2026-12-20T18:02:00.000Z'),
        deliveredAt: new Date('2026-12-20T18:10:00.000Z'),
      },
      {
        sessionId: session.id,
        checkId: check.id,
        productId: product1.id,
        quantity: 1,
        baseQuantity: 1,
        unitPrice: '10.00',
        lineTotal: '10.00',
        status: 'ANULADO',
        createdByUserId: staff.id,
        createdAt: new Date('2026-12-20T15:30:00.000Z'),
        cancelledById: staff.id,
        cancelledAt: new Date('2026-12-20T19:00:00.000Z'),
        cancelReason: 'Prueba de anulación',
      },
      {
        sessionId: session.id,
        checkId: check.id,
        productId: product1.id,
        quantity: 1,
        baseQuantity: 1,
        unitPrice: '10.00',
        lineTotal: '10.00',
        status: 'PENDIENTE',
        createdByUserId: staff.id,
        createdAt: new Date('2026-12-20T20:00:00.000Z'),
      },
      {
        sessionId: session.id,
        checkId: check.id,
        productId: product1.id,
        quantity: 3,
        baseQuantity: 3,
        unitPrice: '10.00',
        lineTotal: '30.00',
        status: 'ENTREGADO',
        createdByUserId: staff.id,
        createdAt: new Date('2026-12-21T15:00:00.000Z'),
        acceptedAt: new Date('2026-12-21T15:01:00.000Z'),
        deliveredAt: new Date('2026-12-21T15:05:00.000Z'),
      },
    ],
  });

  const supplier = await prisma.supplier.create({
    data: { name: 'Reports Distribuidor', isActive: true },
  });
  await prisma.purchase.createMany({
    data: [
      {
        branchId: branch.id,
        supplierId: supplier.id,
        status: 'RECIBIDA',
        total: '100.00',
        receivedAt: new Date('2026-12-20T16:00:00.000Z'),
        createdById: staff.id,
      },
      {
        branchId: branch.id,
        supplierId: supplier.id,
        status: 'ANULADA',
        total: '50.00',
        receivedAt: new Date('2026-12-20T16:30:00.000Z'),
        createdById: staff.id,
      },
      {
        branchId: branch.id,
        supplierId: supplier.id,
        status: 'RECIBIDA',
        total: '40.00',
        receivedAt: new Date('2026-12-21T16:00:00.000Z'),
        createdById: staff.id,
      },
    ],
  });

  const register = await prisma.cashRegister.create({
    data: {
      branchId: branch.id,
      status: 'CERRADA',
      initialAmount: '0.00',
      openedById: staff.id,
      openedAt: new Date('2026-12-20T14:00:00.000Z'),
      closedAt: new Date('2026-12-20T23:00:00.000Z'),
    },
  });
  state.cashRegisterId = register.id;
  const movementCash = await prisma.cashMovement.create({
    data: {
      branchId: branch.id,
      cashRegisterId: register.id,
      type: 'INGRESO',
      amount: '20.00',
      concept: 'Cobro efectivo',
      createdById: staff.id,
      createdAt: new Date('2026-12-20T17:00:00.000Z'),
    },
  });
  await prisma.payment.create({
    data: {
      branchId: branch.id,
      checkId: check.id,
      cashRegisterId: register.id,
      cashMovementId: movementCash.id,
      method: 'EFECTIVO',
      amount: '20.00',
      createdById: staff.id,
      createdAt: new Date('2026-12-20T17:00:00.000Z'),
    },
  });
  const movementCard = await prisma.cashMovement.create({
    data: {
      branchId: branch.id,
      cashRegisterId: register.id,
      type: 'INGRESO',
      amount: '35.00',
      concept: 'Cobro tarjeta',
      createdById: staff.id,
      createdAt: new Date('2026-12-20T18:30:00.000Z'),
    },
  });
  await prisma.payment.create({
    data: {
      branchId: branch.id,
      checkId: check.id,
      cashRegisterId: register.id,
      cashMovementId: movementCard.id,
      method: 'TARJETA',
      amount: '35.00',
      createdById: staff.id,
      createdAt: new Date('2026-12-20T18:30:00.000Z'),
    },
  });
  await prisma.cashMovement.create({
    data: {
      branchId: branch.id,
      cashRegisterId: register.id,
      type: 'EGRESO',
      amount: '10.00',
      concept: 'Movilidad',
      reason: 'Reparto',
      createdById: staff.id,
      createdAt: new Date('2026-12-20T19:00:00.000Z'),
    },
  });
  await prisma.cashMovement.create({
    data: {
      branchId: branch.id,
      cashRegisterId: register.id,
      type: 'INGRESO',
      amount: '99.00',
      concept: 'Otro día',
      createdById: staff.id,
      createdAt: new Date('2026-12-21T17:00:00.000Z'),
    },
  });

  const log1 = await prisma.activityLog.create({
    data: {
      branchId: branch.id,
      actorType: 'USER',
      actorId: String(staff.id),
      actorName: 'Reports Staff',
      action: 'order.item.delivered',
      entityType: 'OrderItem',
      entityId: '101',
      tableId: table.id,
      sessionId: session.id,
      cashRegisterId: register.id,
      metadata: { productName: 'Reports Pilsen', quantity: 2 },
      occurredAt: new Date('2026-12-20T16:00:00.000Z'),
    },
  });
  state.activityLog1Id = log1.id.toString();
  await prisma.activityLog.create({
    data: {
      branchId: branch.id,
      actorType: 'USER',
      actorId: String(limited.id),
      actorName: '=SUM(A1)',
      action: 'order.item.cancelled',
      entityType: 'OrderItem',
      entityId: '102',
      tableId: table.id,
      occurredAt: new Date('2026-12-20T17:00:00.000Z'),
    },
  });
  await prisma.activityLog.create({
    data: {
      branchId: branch.id,
      actorType: 'SYSTEM',
      actorId: null,
      actorName: 'Sistema',
      action: 'reports.test.system',
      entityType: 'Test',
      entityId: '103',
      occurredAt: new Date('2026-12-20T18:00:00.000Z'),
    },
  });
  await prisma.activityLog.create({
    data: {
      branchId: 1,
      actorType: 'SYSTEM',
      actorId: null,
      actorName: 'Otro local',
      action: 'reports.test.other',
      entityType: 'Test',
      entityId: '999',
      occurredAt: new Date('2026-12-20T16:30:00.000Z'),
    },
  });
});

after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test('dashboard: resumen, ventas, productos, compras, caja, stock y tiempos', async () => {
  const opts = { token: state.staffToken, branchId: state.branchId };
  const day20 = 'from=2026-12-20&to=2026-12-20';

  const summary = await api(`/dashboard/resumen?${day20}`, opts);
  expectStatus(summary, 200);
  assert.equal(summary.body.from, '2026-12-20');
  assert.equal(summary.body.timezone, 'America/Lima');
  assert.equal(summary.body.salesTotal, '45.00');
  assert.equal(summary.body.deliveredItems, 2);
  assert.equal(summary.body.tickets, 1);
  assert.equal(summary.body.averageTicket, '45.00');
  assert.equal(summary.body.cancelledCount, 1);
  assert.equal(summary.body.cancelledTotal, '10.00');
  assert.equal(summary.body.cashIncome, '55.00');
  assert.equal(summary.body.cashExpense, '10.00');
  assert.equal(summary.body.lowStockCount, 1);
  assert.equal(summary.body.openTables, 1);
  assert.equal(summary.body.averageAcceptSeconds, 90);
  assert.equal(summary.body.averageServiceSeconds, 450);

  const nextDay = await api('/dashboard/resumen?from=2026-12-21&to=2026-12-21', opts);
  expectStatus(nextDay, 200);
  assert.equal(nextDay.body.salesTotal, '30.00');
  assert.equal(nextDay.body.cashIncome, '99.00');

  const salesDay = await api(`/dashboard/ventas?${day20}&groupBy=day`, opts);
  expectStatus(salesDay, 200);
  assert.deepEqual(salesDay.body.series, [
    { bucket: '2026-12-20', label: '2026-12-20', total: '45.00', items: 2 },
  ]);

  const salesHour = await api(`/dashboard/ventas?${day20}&groupBy=hour`, opts);
  expectStatus(salesHour, 200);
  assert.equal(salesHour.body.series.length, 2);
  assert.equal(salesHour.body.series[0].bucket, '2026-12-20 10:00');
  assert.equal(salesHour.body.series[0].total, '20.00');
  assert.equal(salesHour.body.series[1].bucket, '2026-12-20 13:00');
  assert.equal(salesHour.body.series[1].total, '25.00');

  const salesTable = await api(`/dashboard/ventas?${day20}&groupBy=table`, opts);
  expectStatus(salesTable, 200);
  assert.equal(salesTable.body.series.length, 1);
  assert.equal(salesTable.body.series[0].label, 'Mesa R1');
  assert.equal(salesTable.body.series[0].total, '45.00');

  const top = await api(`/dashboard/productos-top?${day20}&limit=5`, opts);
  expectStatus(top, 200);
  assert.equal(top.body.items.length, 2);
  assert.equal(top.body.items[0].name, 'Reports Ron');
  assert.equal(top.body.items[0].quantity, 1);
  assert.equal(top.body.items[0].revenue, '25.00');
  assert.equal(top.body.items[1].name, 'Reports Pilsen');
  assert.equal(top.body.items[1].quantity, 2);
  assert.equal(top.body.items[1].revenue, '20.00');

  const purchases = await api(`/dashboard/compras?${day20}&groupBy=day`, opts);
  expectStatus(purchases, 200);
  assert.equal(purchases.body.total, '100.00');
  assert.equal(purchases.body.count, 1);
  assert.deepEqual(purchases.body.series, [
    { bucket: '2026-12-20', label: '2026-12-20', total: '100.00', count: 1 },
  ]);

  const cash = await api(`/dashboard/caja?${day20}`, opts);
  expectStatus(cash, 200);
  assert.equal(cash.body.totalIncome, '55.00');
  assert.equal(cash.body.totalExpense, '10.00');
  assert.deepEqual(cash.body.byPaymentMethod, {
    EFECTIVO: '20.00',
    TARJETA: '35.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  assert.deepEqual(cash.body.series, [
    { bucket: '2026-12-20', income: '55.00', expense: '10.00' },
  ]);

  const lowStock = await api('/dashboard/stock-bajo', opts);
  expectStatus(lowStock, 200);
  assert.equal(lowStock.body.total, 1);
  assert.equal(lowStock.body.items[0].name, 'Reports Pilsen');
  assert.equal(lowStock.body.items[0].quantity, '2.000');
  assert.equal(lowStock.body.items[0].minStock, '5.000');

  const times = await api(`/dashboard/tiempos?${day20}`, opts);
  expectStatus(times, 200);
  assert.equal(times.body.avgToAcceptSeconds, 90);
  assert.equal(times.body.avgToDeliverSeconds, 450);
  assert.equal(times.body.avgAcceptToDeliverSeconds, 360);
  assert.equal(times.body.acceptedSamples, 2);
  assert.equal(times.body.deliveredSamples, 2);

  const badRange = await api('/dashboard/resumen?from=2026-12-21&to=2026-12-20', opts);
  expectStatus(badRange, 400);
  const tooLong = await api('/dashboard/resumen?from=2025-01-01&to=2026-12-31', opts);
  expectStatus(tooLong, 400);
  const badGroup = await api('/dashboard/ventas?groupBy=year', opts);
  expectStatus(badGroup, 400);

  const forbidden = await api(`/dashboard/resumen?${day20}`, {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(forbidden, 403);

  const wrongBranch = await api(`/dashboard/resumen?${day20}`, {
    token: state.staffToken,
    branchId: 1,
  });
  expectStatus(wrongBranch, 403);
});

test('historial: filtros, paginación, aislamiento por local y permisos', async () => {
  const opts = { token: state.staffToken, branchId: state.branchId };
  const range = 'from=2026-12-20&to=2026-12-20';

  const all = await api(`/historial?${range}`, opts);
  expectStatus(all, 200);
  assert.equal(all.body.total, 3);
  assert.equal(all.body.page, 1);
  assert.equal(all.body.totalPages, 1);
  assert.equal(typeof all.body.items[0].id, 'string');
  assert.equal(all.body.items[0].action, 'reports.test.system');
  assert.ok(!all.text.includes('reports.test.other'), 'No debe filtrar el historial de otro local');

  const byAction = await api(`/historial?${range}&action=order.item.delivered`, opts);
  expectStatus(byAction, 200);
  assert.equal(byAction.body.total, 1);
  assert.equal(byAction.body.items[0].actorName, 'Reports Staff');
  assert.equal(byAction.body.items[0].metadata.productName, 'Reports Pilsen');

  const byUser = await api(`/historial?${range}&userId=${state.limitedId}`, opts);
  expectStatus(byUser, 200);
  assert.equal(byUser.body.total, 1);
  assert.equal(byUser.body.items[0].actorName, '=SUM(A1)');

  const byEntity = await api(`/historial?${range}&entityType=OrderItem&search=delivered`, opts);
  expectStatus(byEntity, 200);
  assert.equal(byEntity.body.total, 1);

  const byRefs = await api(
    `/historial?${range}&tableId=${state.tableId}&sessionId=${state.sessionId}&cashRegisterId=${state.cashRegisterId}`,
    opts,
  );
  expectStatus(byRefs, 200);
  assert.equal(byRefs.body.total, 1);
  assert.equal(byRefs.body.items[0].id, state.activityLog1Id);

  const byActorType = await api(`/historial?${range}&actorType=SYSTEM`, opts);
  expectStatus(byActorType, 200);
  assert.equal(byActorType.body.total, 1);

  const paged = await api(`/historial?${range}&page=1&pageSize=2`, opts);
  expectStatus(paged, 200);
  assert.equal(paged.body.items.length, 2);
  assert.equal(paged.body.totalPages, 2);

  // Rol con solo ver_propio: no accede al historial general, sí al propio.
  const generalForbidden = await api(`/historial?${range}`, {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(generalForbidden, 403);

  const mine = await api(`/historial/mio?${range}`, {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(mine, 200);
  assert.equal(mine.body.total, 1);
  assert.equal(mine.body.items[0].actorName, '=SUM(A1)');
});

test('historial: CSV neutraliza fórmulas, respeta permisos y trunca a 5000 filas', async () => {
  const range = 'from=2026-12-20&to=2026-12-20';

  const generalCsv = await api(`/historial/exportar?${range}`, {
    token: state.staffToken,
    branchId: state.branchId,
  });
  expectStatus(generalCsv, 200);
  assert.ok(generalCsv.headers.get('content-type')?.includes('text/csv'));
  assert.ok(generalCsv.headers.get('content-disposition')?.includes('historial_2026-12-20_a_2026-12-20.csv'));
  assert.ok(generalCsv.text.includes('ID,Fecha,Tipo de actor'));
  assert.ok(generalCsv.text.includes("'=SUM(A1)"), 'La celda con fórmula debe neutralizarse');
  assert.ok(generalCsv.text.includes('Reports Staff'));
  assert.ok(!generalCsv.text.includes('Otro local'));

  // Rol sin historial.ver pero con exportar: la exportación se limita a lo propio.
  const ownCsv = await api(`/historial/exportar?${range}`, {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(ownCsv, 200);
  assert.ok(ownCsv.text.includes("'=SUM(A1)"));
  assert.ok(!ownCsv.text.includes('Reports Staff'));

  // Un administrador en «Mi historial» pide scope=mine: no exporta lo de otros.
  const mineCsv = await api(`/historial/exportar?${range}&scope=mine`, {
    token: state.staffToken,
    branchId: state.branchId,
  });
  expectStatus(mineCsv, 200);
  assert.ok(mineCsv.text.includes('Reports Staff'));
  assert.ok(!mineCsv.text.includes("'=SUM(A1)"));
  assert.ok(!mineCsv.text.includes('Sistema'));

  // Lote grande para probar el truncado a 5000 filas.
  const totalBulk = 5001;
  const bulkDate = new Date('2026-12-21T12:00:00.000Z');
  await prisma.activityLog.createMany({
    data: Array.from({ length: totalBulk }, (_, index) => ({
      branchId: state.branchId,
      actorType: 'SYSTEM' as const,
      actorId: null,
      actorName: 'Bulk',
      action: 'reports.test.bulk',
      entityType: 'Test',
      entityId: String(index),
      occurredAt: bulkDate,
    })),
  });

  const bulkList = await api(
    '/historial?from=2026-12-21&to=2026-12-21&action=reports.test.bulk&pageSize=1',
    { token: state.staffToken, branchId: state.branchId },
  );
  expectStatus(bulkList, 200);
  assert.equal(bulkList.body.total, totalBulk);

  const bulkCsv = await api(
    '/historial/exportar?from=2026-12-21&to=2026-12-21&action=reports.test.bulk',
    { token: state.staffToken, branchId: state.branchId },
  );
  expectStatus(bulkCsv, 200);
  assert.equal(bulkCsv.headers.get('x-export-truncated'), 'true');
  const lineCount = bulkCsv.text.trimEnd().split('\r\n').length;
  assert.equal(lineCount, 5001, 'Cabecera + 5000 filas');
});

test('pedidos: dos aceptaciones concurrentes por la última unidad dejan una sola VENTA', async () => {
  const category = await prisma.category.findFirstOrThrow({
    where: { name: 'Reports Bebidas' },
  });
  const undUnit = await prisma.unit.findUniqueOrThrow({ where: { abbreviation: 'UND' } });
  const lastProduct = await prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'Reports Última',
      areaId: state.barraAreaId,
      taxAffectation: 'GRAVADO',
      unitId: undUnit.id,
      salePrice: '10.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '4.00',
    },
  });
  await prisma.stockLevel.create({
    data: {
      productId: lastProduct.id,
      branchId: state.branchId,
      quantity: '1.000',
      minStock: '0.000',
    },
  });
  await prisma.cashRegister.update({
    where: { id: state.cashRegisterId },
    data: { status: 'ABIERTA', closedAt: null },
  });

  const checkA = await prisma.check.create({
    data: { sessionId: state.sessionId, label: 'Concurrente A', status: 'ABIERTA', total: '10.00' },
  });
  const checkB = await prisma.check.create({
    data: { sessionId: state.sessionId, label: 'Concurrente B', status: 'ABIERTA', total: '10.00' },
  });
  const itemA = await prisma.orderItem.create({
    data: {
      sessionId: state.sessionId,
      checkId: checkA.id,
      productId: lastProduct.id,
      quantity: 1,
      baseQuantity: 1,
      unitPrice: '10.00',
      lineTotal: '10.00',
      status: 'PENDIENTE',
      createdByUserId: state.staffId,
    },
  });
  const itemB = await prisma.orderItem.create({
    data: {
      sessionId: state.sessionId,
      checkId: checkB.id,
      productId: lastProduct.id,
      quantity: 1,
      baseQuantity: 1,
      unitPrice: '10.00',
      lineTotal: '10.00',
      status: 'PENDIENTE',
      createdByUserId: state.staffId,
    },
  });

  const [resA, resB] = await Promise.all([
    api(`/pedidos/${itemA.id}/aceptar`, {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: `reports-race-a-${Date.now()}`,
    }),
    api(`/pedidos/${itemB.id}/aceptar`, {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: `reports-race-b-${Date.now()}`,
    }),
  ]);
  const statuses = [resA.status, resB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409], `Resultados: ${resA.status}/${resB.status} ${resA.text} ${resB.text}`);
  const winner = resA.status === 200 ? resA : resB;
  assert.equal(winner.body.status, 'ACEPTADO');

  const stock = await prisma.stockLevel.findUniqueOrThrow({
    where: { productId_branchId: { productId: lastProduct.id, branchId: state.branchId } },
  });
  assert.equal(stock.quantity.toFixed(3), '0.000');
  const sales = await prisma.inventoryMovement.count({
    where: { branchId: state.branchId, productId: lastProduct.id, type: 'VENTA' },
  });
  assert.equal(sales, 1, 'Solo una aceptación descuenta stock y crea VENTA');
  const acceptedItems = await prisma.orderItem.count({
    where: { productId: lastProduct.id, status: 'ACEPTADO' },
  });
  assert.equal(acceptedItems, 1);
});

test('configuración local: permisos, validación, auditoría, /me e IGV por defecto', async () => {
  const opts = { token: state.staffToken, branchId: state.branchId };

  const initial = await api('/configuracion/local', opts);
  expectStatus(initial, 200);
  assert.equal(initial.body.branchId, state.branchId);
  assert.equal(initial.body.taxRate, '18.00');
  assert.deepEqual(initial.body.activeClockMethods, ['APP']);
  assert.equal(initial.body.requireOrderConfirmation, true);
  assert.equal(initial.body.autoGuidesEnabled, true);
  assert.equal(initial.body.pendingOrderTtlMinutes, 30);

  const forbiddenRead = await api('/configuracion/local', {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(forbiddenRead, 403);
  const forbiddenWrite = await api('/configuracion/local', {
    method: 'PATCH',
    token: state.limitedToken,
    branchId: state.branchId,
    idem: `reports-cfg-forbidden-${Date.now()}`,
    body: { taxRate: 10 },
  });
  expectStatus(forbiddenWrite, 403);

  const withoutIdem = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    body: { taxRate: 10 },
  });
  expectStatus(withoutIdem, 400);

  const emptyBody = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-cfg-empty-${Date.now()}`,
    body: {},
  });
  expectStatus(emptyBody, 400);

  const badTax = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-cfg-badtax-${Date.now()}`,
    body: { taxRate: 120 },
  });
  expectStatus(badTax, 400);

  const noMethods = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-cfg-nomethods-${Date.now()}`,
    body: { activeClockMethods: [] },
  });
  expectStatus(noMethods, 400);

  const update = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-cfg-update-${Date.now()}`,
    body: {
      businessName: 'Config Local',
      taxRate: 10,
      requireOrderConfirmation: false,
      customerCancelWindowMinutes: 5,
      pendingEscalationMinutes: 0,
      pendingOrderTtlMinutes: 45,
      activeClockMethods: ['QR', 'APP', 'QR'],
    },
  });
  expectStatus(update, 200);
  assert.equal(update.body.businessName, 'Config Local');
  assert.equal(update.body.taxRate, '10.00');
  assert.equal(update.body.requireOrderConfirmation, false);
  assert.equal(update.body.customerCancelWindowMinutes, 5);
  assert.equal(update.body.pendingEscalationMinutes, 0);
  assert.equal(update.body.pendingOrderTtlMinutes, 45);
  assert.deepEqual(update.body.activeClockMethods, ['QR', 'APP']);

  const audit = await prisma.activityLog.findFirst({
    where: { branchId: state.branchId, action: 'config.local.updated' },
    orderBy: { id: 'desc' },
  });
  assert.ok(audit, 'El cambio de configuración debe auditarse');
  const changes = audit.metadata as {
    changes?: { taxRate?: { from?: string; to?: string } };
  };
  assert.equal(changes.changes?.taxRate?.from, '18.00');
  assert.equal(changes.changes?.taxRate?.to, '10.00');

  const me = await api('/auth/me', opts);
  expectStatus(me, 200);
  assert.equal(me.body.settings.taxRate, '10.00');
  assert.deepEqual(me.body.settings.activeClockMethods, ['QR', 'APP']);

  const category = await prisma.category.findFirstOrThrow({
    where: { name: 'Reports Bebidas' },
  });
  const productKey = `reports-cfg-product-${Date.now()}`;
  const productBody = {
    categoryId: category.id,
    name: 'Reports Config Product',
    areaId: state.barraAreaId,
    salePrice: 12,
    initialStock: 0,
    minStock: 0,
  };
  const product = await api('/productos', {
    method: 'POST',
    ...opts,
    idem: productKey,
    body: productBody,
  });
  expectStatus(product, 201);
  assert.equal(product.body.taxRate, '10.00', 'Debe usar el IGV configurado en el local');

  const replay = await api('/productos', {
    method: 'POST',
    ...opts,
    idem: productKey,
    body: productBody,
  });
  expectStatus(replay, 201);
  assert.equal(replay.body.id, product.body.id);
});

test('marca local: color, logo, carta pública por QR, imagen QR y /auth/me', async () => {
  const opts = { token: state.staffToken, branchId: state.branchId };
  const baseUrl = API_URL.replace(/\/api\/?$/, '');

  const badColor = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-brand-badcolor-${Date.now()}`,
    body: { primaryColor: 'amarillo' },
  });
  expectStatus(badColor, 400);

  const brandUpdate = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-brand-update-${Date.now()}`,
    body: { tradeName: 'Barra Reports', primaryColor: '#ff5500', logoUrl: null },
  });
  expectStatus(brandUpdate, 200);
  assert.equal(brandUpdate.body.tradeName, 'Barra Reports');
  assert.equal(brandUpdate.body.primaryColor, '#ff5500');
  assert.equal(brandUpdate.body.logoUrl, null);

  const brandAudit = await prisma.activityLog.findFirst({
    where: { branchId: state.branchId, action: 'config.local.updated' },
    orderBy: { id: 'desc' },
  });
  assert.ok(brandAudit, 'El cambio de marca debe auditarse');
  const brandChanges = brandAudit.metadata as {
    changes?: { primaryColor?: { from?: string; to?: string } };
  };
  assert.equal(brandChanges.changes?.primaryColor?.to, '#ff5500');

  const me = await api('/auth/me', opts);
  expectStatus(me, 200);
  assert.equal(me.body.settings.brandName, 'Barra Reports');
  assert.equal(me.body.settings.primaryColor, '#ff5500');
  assert.equal(me.body.settings.logoUrl, null);

  const table = await prisma.table.findUniqueOrThrow({
    where: { id: state.tableId },
    select: { qrToken: true },
  });
  const publicCarta = await api(`/publico/mesas/${table.qrToken}/carta`);
  expectStatus(publicCarta, 200);
  assert.equal(publicCarta.body.branch.name, 'Barra Reports');
  assert.equal(publicCarta.body.branch.primaryColor, '#ff5500');
  assert.equal(publicCarta.body.branch.logoUrl, null);
  assert.equal(publicCarta.body.table.number, 'R1');
  assert.equal(publicCarta.body.sessionOpen, true);
  assert.equal(publicCarta.body.items.length, 2);
  assert.equal(publicCarta.body.items[0].categoryName, 'Reports Bebidas');
  assert.equal(typeof publicCarta.body.orderingEnabled, 'boolean');

  const qrImage = await api(`/mesas/${state.tableId}/qr/imagen`, opts);
  expectStatus(qrImage, 200);
  assert.ok(qrImage.body.svg.includes('<svg'), 'Debe devolver el SVG del QR');
  assert.ok(qrImage.body.qrUrl.includes(table.qrToken));
  const qrImageForbidden = await api(`/mesas/${state.tableId}/qr/imagen`, {
    token: state.limitedToken,
    branchId: state.branchId,
  });
  expectStatus(qrImageForbidden, 403);

  const badLogo = await api('/configuracion/local/logo', {
    method: 'POST',
    ...opts,
    idem: `reports-brand-badlogo-${Date.now()}`,
    body: { dataUrl: 'data:image/png;base64,AAAA' },
  });
  expectStatus(badLogo, 400);

  const logoPng = await sharp({
    create: { width: 640, height: 320, channels: 4, background: { r: 255, g: 85, b: 0, alpha: 1 } },
  })
    .png()
    .toBuffer();
  const logo = await api('/configuracion/local/logo', {
    method: 'POST',
    ...opts,
    idem: `reports-brand-logo-${Date.now()}`,
    body: { dataUrl: `data:image/png;base64,${logoPng.toString('base64')}` },
  });
  expectStatus(logo, 200);
  assert.ok(
    typeof logo.body.logoUrl === 'string' &&
      logo.body.logoUrl.startsWith('/api/uploads/branding/'),
    'El logo debe guardarse bajo /api/uploads/branding/',
  );

  const logoResponse = await fetch(`${baseUrl}${logo.body.logoUrl}`);
  assert.equal(logoResponse.status, 200);
  assert.equal(logoResponse.headers.get('content-type'), 'image/png');

  const publicCartaWithLogo = await api(`/publico/mesas/${table.qrToken}/carta`);
  expectStatus(publicCartaWithLogo, 200);
  assert.equal(publicCartaWithLogo.body.branch.logoUrl, logo.body.logoUrl);

  const clearLogo = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-brand-clearlogo-${Date.now()}`,
    body: { logoUrl: null },
  });
  expectStatus(clearLogo, 200);
  assert.equal(clearLogo.body.logoUrl, null);
  const removedLogo = await fetch(`${baseUrl}${logo.body.logoUrl}`);
  assert.equal(removedLogo.status, 404, 'Al quitar el logo debe borrarse el archivo local');

  const badLoginImage = await api('/configuracion/local/login-image', {
    method: 'POST',
    ...opts,
    idem: `reports-brand-badloginimage-${Date.now()}`,
    body: { dataUrl: 'data:image/png;base64,AAAA' },
  });
  expectStatus(badLoginImage, 400);

  const loginImage = await api('/configuracion/local/login-image', {
    method: 'POST',
    ...opts,
    idem: `reports-brand-loginimage-${Date.now()}`,
    body: {
      dataUrl: `data:image/png;base64,${logoPng.toString('base64')}`,
      crop: { x: 160, y: 0, width: 320, height: 320 },
    },
  });
  expectStatus(loginImage, 200);
  assert.ok(
    typeof loginImage.body.loginImageUrl === 'string' &&
      loginImage.body.loginImageUrl.startsWith('/api/uploads/branding/'),
    'La imagen del login debe guardarse bajo /api/uploads/branding/',
  );
  assert.notEqual(loginImage.body.loginImageUrl, logo.body.logoUrl);
  const loginImageResponse = await fetch(`${baseUrl}${loginImage.body.loginImageUrl}`);
  assert.equal(loginImageResponse.status, 200);
  assert.equal(loginImageResponse.headers.get('content-type'), 'image/png');
  const loginImageMeta = await sharp(Buffer.from(await loginImageResponse.arrayBuffer())).metadata();
  assert.equal(loginImageMeta.width, 320);
  assert.equal(loginImageMeta.height, 320);

  const clearLoginImage = await api('/configuracion/local', {
    method: 'PATCH',
    ...opts,
    idem: `reports-brand-clearloginimage-${Date.now()}`,
    body: { loginImageUrl: null },
  });
  expectStatus(clearLoginImage, 200);
  assert.equal(clearLoginImage.body.loginImageUrl, null);
  const removedLoginImage = await fetch(`${baseUrl}${loginImage.body.loginImageUrl}`);
  assert.equal(
    removedLoginImage.status,
    404,
    'Al quitar la imagen del login debe borrarse el archivo local',
  );

  const publicBrand = await api('/publico/marca');
  expectStatus(publicBrand, 200);
  assert.equal(typeof publicBrand.body.name, 'string');
  assert.ok(publicBrand.body.name.length > 0);
  assert.ok('logoUrl' in publicBrand.body);
  assert.ok('loginImageUrl' in publicBrand.body);
});

test('dashboard: exportación Excel .xlsx con hojas del rango y permisos', async () => {
  const headers = {
    Authorization: `Bearer ${state.staffToken}`,
    'X-Branch-Id': String(state.branchId),
  };
  const response = await fetch(
    `${API_URL}/dashboard/exportar/excel?from=2026-12-20&to=2026-12-20`,
    { headers },
  );
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get('content-type') ?? '',
    /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/,
  );
  assert.match(
    response.headers.get('content-disposition') ?? '',
    /dashboard_2026-12-20_2026-12-20\.xlsx/,
  );

  const workbook = new ExcelJS.Workbook();
  const workbookBytes = Buffer.from(await response.arrayBuffer());
  // ExcelJS declara Buffer con una firma distinta a la de @types/node 22/24.
  await workbook.xlsx.load(workbookBytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const names = workbook.worksheets.map((sheet) => sheet.name);
  for (const expected of [
    'Resumen',
    'Ventas por día',
    'Top productos',
    'Compras',
    'Caja',
    'Caja por día',
    'Stock bajo',
    'Tiempos',
  ]) {
    assert.ok(names.includes(expected), `Falta la hoja ${expected}`);
  }
  const resumen = workbook.getWorksheet('Resumen');
  assert.equal(resumen?.getCell('B4').value, 'S/ 45.00');
  const ventas = workbook.getWorksheet('Ventas por día');
  assert.equal(ventas?.getCell('A4').value, '2026-12-20');
  assert.equal(ventas?.getCell('B4').value, 45);

  const forbidden = await fetch(
    `${API_URL}/dashboard/exportar/excel?from=2026-12-20&to=2026-12-20`,
    {
      headers: {
        Authorization: `Bearer ${state.limitedToken}`,
        'X-Branch-Id': String(state.branchId),
      },
    },
  );
  assert.equal(forbidden.status, 403);
});
