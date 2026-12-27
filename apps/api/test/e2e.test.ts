/**
 * Prueba e2e (API) del flujo completo de Vintia:
 * abrir mesa → pedir por QR → confirmar → aceptar → preparar → listo → entregar
 * → cobrar → cerrar mesa → cerrar caja.
 *
 * Requisitos: API levantada, base migrada y seed aplicado. Crea su propio
 * local (`E2E Local Test`), usuarios `@e2e.test` y limpia al terminar.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient, type Prisma } from '@prisma/client';
import { withoutImmutableGuards } from './immutable-cleanup';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';
const BRANCH_NAME = 'E2E Local Test';

interface ApiResult {
  status: number;
  body: any;
  text: string;
}

interface ApiOptions {
  method?: string;
  token?: string;
  body?: unknown;
  idem?: string;
  branchId?: number;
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
  return { status: response.status, body: parsed, text };
}

function expectStatus(res: ApiResult, expected: number): void {
  assert.equal(res.status, expected, `Se esperaba ${expected}. status=${res.status} body=${res.text.slice(0, 400)}`);
}

let idemCounter = 0;
function idem(label: string): string {
  idemCounter += 1;
  return `e2e-${Date.now()}-${idemCounter}-${label}`;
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
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

interface State {
  branchId: number;
  staffToken: string;
  productId: number;
  tableId: number;
  tableToken: string;
  qrToken: string;
}

const state = {} as State;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
    const users = await prisma.user.findMany({
      where: { email: { endsWith: '@e2e.test' } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    const branches = await prisma.branch.findMany({
      where: { name: BRANCH_NAME },
      select: { id: true },
    });
    const branchIds = branches.map((branch) => branch.id);

    const activityConds: Prisma.ActivityLogWhereInput[] = [];
    if (branchIds.length > 0) activityConds.push({ branchId: { in: branchIds } });
    if (userIds.length > 0) activityConds.push({ actorId: { in: userIds.map(String) } });
    if (activityConds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { OR: activityConds } });
    }
    const idemConds: Prisma.IdempotencyKeyWhereInput[] = [{ key: { startsWith: 'e2e-' } }];
    if (userIds.length > 0) idemConds.push({ userId: { in: userIds } });
    await prisma.idempotencyKey.deleteMany({ where: { OR: idemConds } });

    if (branchIds.length > 0) {
      const sessionWhere = { session: { branchId: { in: branchIds } } };
      await prisma.tableOpenRequest.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.orderItem.deleteMany({ where: sessionWhere });
      await prisma.payment.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.check.deleteMany({ where: sessionWhere });
      await prisma.guest.deleteMany({ where: sessionWhere });
      await prisma.tableSession.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.table.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.inventoryMovement.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.cashMovement.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.cashRegister.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.attendance.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.workShift.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.localSettings.deleteMany({ where: { branchId: { in: branchIds } } });
      await prisma.product.deleteMany({ where: { name: { startsWith: 'E2E ' } } });
      await prisma.category.deleteMany({ where: { name: { startsWith: 'E2E ' } } });
    }
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (branchIds.length > 0) {
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
  });
}

before(async () => {
  const health = await api('/health');
  expectStatus(health, 200);
  await cleanup();

  const adminRole = await prisma.role.findFirstOrThrow({ where: { isSystem: true } });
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
      requireOrderConfirmation: true,
      blockQrOrdersWithoutStaff: false,
    },
  });
  const staff = await prisma.user.create({
    data: {
      email: 'staff@e2e.test',
      name: 'E2E Staff',
      passwordHash: 'not-used-in-tests',
      roleId: adminRole.id,
      isActive: true,
      branches: { create: { branchId: branch.id, isDefault: true } },
    },
  });
  state.staffToken = signToken(staff.id, staff.email);
  await prisma.attendance.create({
    data: {
      branchId: branch.id,
      userId: staff.id,
      workDate: new Date(),
      clockInAt: new Date(Date.now() - 60_000),
      status: 'OPEN',
      inMethod: 'APP',
    },
  });

  const category = await prisma.category.create({ data: { name: 'E2E Bebidas' } });
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const unit = await prisma.unit.findUniqueOrThrow({ where: { abbreviation: 'UND' } });
  const product = await prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'E2E Pilsen',
      areaId: barra.id,
      taxAffectation: 'GRAVADO',
      unitId: unit.id,
      salePrice: '10.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '4.00',
      stockLevels: {
        create: { branchId: branch.id, quantity: '10.000', minStock: '0.000' },
      },
    },
  });
  state.productId = product.id;
  const table = await prisma.table.create({
    data: {
      branchId: branch.id,
      number: 'E1',
      name: 'Mesa E2E',
      qrToken: `e2etoken${Date.now()}abc`,
    },
  });
  state.tableId = table.id;
  state.qrToken = table.qrToken;

  const openCash = await api('/caja/apertura', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('open-cash'),
    body: { initialAmount: 50 },
  });
  expectStatus(openCash, 201);
});

after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test('e2e: flujo completo de mesa, pedido QR, cocina, cobro y cierre de caja', async () => {
  // 1. Abrir mesa (sesión compartida con su cuenta).
  const session = await api(`/mesas/${state.tableId}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('open-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;

  // 2. El cliente entra por QR (sin PIN) y pide.
  const join = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Cliente E2E', deviceId: 'device-e2e', ageConfirmed: true },
  });
  expectStatus(join, 200);
  const guestToken = join.body.token as string;

  const createOrder = await api('/publico/pedidos', {
    method: 'POST',
    token: guestToken,
    idem: idem('guest-order'),
    body: { items: [{ productId: state.productId, quantity: 2, notes: 'Bien frías' }] },
  });
  expectStatus(createOrder, 201);
  const itemId = createOrder.body.items[0].id as number;
  assert.equal(createOrder.body.items[0].status, 'POR_CONFIRMAR');

  // 3. El personal confirma, acepta, prepara, marca listo y entrega.
  for (const action of ['confirmar', 'aceptar', 'preparar', 'listo', 'entregar']) {
    const res = await api(`/pedidos/${itemId}/${action}`, {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: idem(`order-${action}`),
    });
    expectStatus(res, 200);
  }
  const guestOrders = await api('/publico/pedidos', { token: guestToken });
  expectStatus(guestOrders, 200);
  assert.equal(guestOrders.body.items[0].status, 'ENTREGADO');

  const level = await prisma.stockLevel.findUniqueOrThrow({
    where: { productId_branchId: { productId: state.productId, branchId: state.branchId } },
  });
  assert.equal(level.quantity.toFixed(3), '8.000');
  const saleMove = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: itemId, type: 'VENTA' },
  });
  assert.equal(saleMove.quantity.toFixed(3), '-2.000');

  // 4. Cobrar la cuenta en efectivo (total 2 × 10 = 20).
  const pay = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('pay-check'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(pay, 200);
  assert.equal(pay.body.status, 'PAGADA');
  assert.equal(pay.body.total, '20.00');

  // 5. Cerrar la mesa.
  const closeSession = await api(`/sesiones/${sessionId}/cerrar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('close-session'),
    body: {},
  });
  expectStatus(closeSession, 200);
  assert.equal(closeSession.body.table.status, 'LIBRE');

  // 6. Cerrar la caja: inicial 50 + venta efectivo 20 = esperado 70.
  const closeCash = await api('/caja/cierre', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('close-cash'),
    body: { countedAmount: 70, closingNote: 'Cierre e2e' },
  });
  expectStatus(closeCash, 200);
  assert.equal(closeCash.body.status, 'CERRADA');
  assert.equal(closeCash.body.expectedAmount, '70.00');
  assert.equal(closeCash.body.difference, '0.00');

  // 7. Huella de auditoría del flujo completo.
  const audits = await prisma.activityLog.findMany({
    where: {
      branchId: state.branchId,
      action: {
        in: [
          'table.session.opened',
          'order.item.created',
          'order.item.confirmed',
          'order.item.accepted',
          'order.item.delivered',
          'check.paid',
          'table.session.closed',
          'cash.register.closed',
        ],
      },
    },
    select: { action: true },
  });
  const actions = new Set(audits.map((row) => row.action));
  for (const expected of [
    'table.session.opened',
    'order.item.confirmed',
    'order.item.accepted',
    'order.item.delivered',
    'check.paid',
    'table.session.closed',
    'cash.register.closed',
  ]) {
    assert.ok(actions.has(expected), `Falta auditoría ${expected}`);
  }
});
