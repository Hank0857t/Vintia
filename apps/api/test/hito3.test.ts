/**
 * Pruebas de integración del Hito 3: inmutabilidad en BD (C-11), QR de
 * asistencia y cierre de respaldo sin turno (C-13) y pagos parciales (C-16).
 *
 * Requisitos: API levantada, base migrada y seed aplicado. Crea su propio
 * local (`Hito3 Local Test`), usuarios `@hito3.test` y limpia al terminar.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, PrismaClient } from '@prisma/client';
import { PERMISSIONS } from '@vintia/shared';
import { withoutImmutableGuards } from './immutable-cleanup';
import { ActivityService } from '../src/activity/activity.service';
import { OutboxService } from '../src/common/outbox/outbox.service';
import type { AttendanceQrService } from '../src/attendance/attendance-qr.service';
import { AttendanceService } from '../src/attendance/attendance.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';
const BRANCH_NAME = 'Hito3 Local Test';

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

function expectMessage(res: ApiResult, fragment: string): void {
  const message = typeof res.body?.message === 'string' ? res.body.message : res.text;
  assert.ok(message.includes(fragment), `Se esperaba mensaje con "${fragment}". Recibido: ${message}`);
}

let idemCounter = 0;
function idem(label: string): string {
  idemCounter += 1;
  return `hito3-${Date.now()}-${idemCounter}-${label}`;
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
  staffId: number;
  staffToken: string;
  verToken: string;
  qrToken: string;
  qrUserId: number;
  categoryId: number;
  productAId: number;
  productBId: number;
  tableId: number;
  sessionId: number;
  checkId: number;
  noShiftUserId: number;
}

const state = {} as State;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
    const users = await prisma.user.findMany({
      where: { email: { endsWith: '@hito3.test' } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    const branches = await prisma.branch.findMany({
      where: { name: BRANCH_NAME },
      select: { id: true },
    });
    const branchIds = branches.map((branch) => branch.id);
    const roles = await prisma.role.findMany({
      where: { name: { startsWith: 'Hito3 ' }, isSystem: false },
      select: { id: true },
    });
    const roleIds = roles.map((role) => role.id);

    const activityConds: Prisma.ActivityLogWhereInput[] = [];
    if (branchIds.length > 0) activityConds.push({ branchId: { in: branchIds } });
    if (userIds.length > 0) activityConds.push({ actorId: { in: userIds.map(String) } });
    if (activityConds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { OR: activityConds } });
    }
    const idemConds: Prisma.IdempotencyKeyWhereInput[] = [{ key: { startsWith: 'hito3-' } }];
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
      await prisma.product.deleteMany({ where: { category: { name: { startsWith: 'Hito3 ' } } } });
      await prisma.category.deleteMany({ where: { name: { startsWith: 'Hito3 ' } } });
    }
    if (userIds.length > 0) {
      await prisma.attendance.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (roleIds.length > 0) {
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: roleIds } } });
      await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
    }
    if (branchIds.length > 0) {
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
  });
}

async function createRoleWithPermissions(
  name: string,
  permissionKeys: string[],
): Promise<number> {
  const role = await prisma.role.create({ data: { name, description: 'Prueba Hito 3' } });
  const permissions = await prisma.permission.findMany({
    where: { key: { in: permissionKeys } },
    select: { id: true },
  });
  assert.equal(permissions.length, permissionKeys.length, `Permisos faltantes para ${name}`);
  await prisma.rolePermission.createMany({
    data: permissions.map((permission) => ({ roleId: role.id, permissionId: permission.id })),
  });
  return role.id;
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
      activeClockMethods: ['APP', 'QR'],
    },
  });

  const createUser = async (email: string, name: string, roleId: number) => {
    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash: 'not-used-in-tests',
        roleId,
        isActive: true,
        branches: { create: { branchId: branch.id, isDefault: true } },
      },
    });
    return { id: user.id, token: signToken(user.id, user.email) };
  };

  const staff = await createUser('staff@hito3.test', 'Hito3 Staff', adminRole.id);
  state.staffId = staff.id;
  state.staffToken = staff.token;
  const verRole = await createRoleWithPermissions('Hito3 Ver asistencia', [
    PERMISSIONS.asistencia.verTodos,
  ]);
  const verUser = await createUser('ver@hito3.test', 'Hito3 Ver', verRole);
  state.verToken = verUser.token;
  const qrRole = await createRoleWithPermissions('Hito3 QR', [PERMISSIONS.asistencia.qrPantalla]);
  const qrUser = await createUser('qr@hito3.test', 'Hito3 QR', qrRole);
  state.qrToken = qrUser.token;
  state.qrUserId = qrUser.id;
  const noShift = await createUser('sinturno@hito3.test', 'Hito3 Sin Turno', adminRole.id);
  state.noShiftUserId = noShift.id;

  await prisma.attendance.create({
    data: {
      branchId: branch.id,
      userId: staff.id,
      workDate: new Date(Date.UTC(2026, 11, 21)),
      clockInAt: new Date(),
      status: 'OPEN',
      inMethod: 'APP',
    },
  });

  const category = await prisma.category.create({ data: { name: 'Hito3 Bebidas' } });
  state.categoryId = category.id;
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const createProduct = async (name: string, salePrice: number, stock: number) => {
    const res = await api('/productos', {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: idem(`product-${name}`),
      body: {
        categoryId: category.id,
        name,
        areaId: barra.id,
        salePrice,
        priceIncludesIgv: true,
        taxRate: 18,
        cost: 4,
        minStock: 0,
        initialStock: stock,
      },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };
  state.productAId = await createProduct('Hito3 Pilsen', 20, 10);
  state.productBId = await createProduct('Hito3 Ron', 30, 10);

  const openCash = await api('/caja/apertura', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('open-cash'),
    body: { initialAmount: 100 },
  });
  expectStatus(openCash, 201);
  const cashMovement = await api('/caja/movimientos', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('cash-movement'),
    body: { type: 'EGRESO', amount: 5, concept: 'Movimiento de prueba Hito 3', reason: 'Prueba' },
  });
  expectStatus(cashMovement, 201);

  const table = await prisma.table.create({
    data: {
      branchId: branch.id,
      number: 'H1',
      name: 'Mesa Hito3',
      qrToken: `hito3token${Date.now()}abc`,
    },
  });
  state.tableId = table.id;
  const session = await api(`/mesas/${table.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('open-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  state.sessionId = session.body.id as number;
  state.checkId = session.body.checks[0].id as number;
});

after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test('C-11: triggers rechazan UPDATE y DELETE en ActivityLog, InventoryMovement y CashMovement', async () => {
  const log = await prisma.activityLog.findFirstOrThrow({ where: { branchId: state.branchId } });
  const inventory = await prisma.inventoryMovement.findFirstOrThrow({
    where: { branchId: state.branchId },
  });
  const cash = await prisma.cashMovement.findFirstOrThrow({ where: { branchId: state.branchId } });
  const cashRegister = await prisma.cashRegister.findFirstOrThrow({
    where: { branchId: state.branchId, status: 'ABIERTA' },
  });
  const paymentCheck = await prisma.check.create({
    data: {
      sessionId: state.sessionId,
      label: 'Cuenta C-11',
      status: 'ABIERTA',
      total: new Prisma.Decimal(0),
    },
  });
  const payment = await prisma.payment.create({
    data: {
      branchId: state.branchId,
      checkId: paymentCheck.id,
      cashRegisterId: cashRegister.id,
      method: 'EFECTIVO',
      amount: new Prisma.Decimal(1),
      createdById: state.staffId,
    },
  });

  await assert.rejects(
    prisma.$executeRawUnsafe(
      `UPDATE "ActivityLog" SET "actorName" = 'alterado' WHERE "id" = ${log.id}`,
    ),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(`DELETE FROM "ActivityLog" WHERE "id" = ${log.id}`),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `UPDATE "InventoryMovement" SET "reason" = 'alterado' WHERE "id" = ${inventory.id}`,
    ),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(`DELETE FROM "InventoryMovement" WHERE "id" = ${inventory.id}`),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `UPDATE "CashMovement" SET "concept" = 'alterado' WHERE "id" = ${cash.id}`,
    ),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(`DELETE FROM "CashMovement" WHERE "id" = ${cash.id}`),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(
      `UPDATE "Payment" SET "reference" = 'alterado' WHERE "id" = ${payment.id}`,
    ),
    /solo de inserción/,
  );
  await assert.rejects(
    prisma.$executeRawUnsafe(`DELETE FROM "Payment" WHERE "id" = ${payment.id}`),
    /solo de inserción/,
  );

  // Las filas siguen intactas.
  const logAfter = await prisma.activityLog.findUniqueOrThrow({ where: { id: log.id } });
  assert.notEqual(logAfter.actorName, 'alterado');
});

test('C-13: el QR del local usa el permiso asistencia.qr_pantalla', async () => {
  const denied = await api('/asistencia/qr', {
    token: state.verToken,
    branchId: state.branchId,
  });
  expectStatus(denied, 403);

  const allowed = await api('/asistencia/qr', {
    token: state.qrToken,
    branchId: state.branchId,
  });
  expectStatus(allowed, 200);
  assert.match(allowed.body.code, /^\d{6}$/);
});

test('C-13: el cierre de respaldo cierra asistencias sin turno en PENDING_REVIEW', async () => {
  const yesterday = new Date(Date.now() - 2 * 24 * 60 * 60_000);
  const workDate = new Date(
    Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth(), yesterday.getUTCDate()),
  );
  const attendance = await prisma.attendance.create({
    data: {
      branchId: state.branchId,
      userId: state.noShiftUserId,
      shiftId: null,
      workDate,
      clockInAt: new Date(yesterday.getTime() + 15 * 60 * 60_000),
      status: 'OPEN',
      inMethod: 'APP',
      breaks: { create: { startAt: new Date(yesterday.getTime() + 16 * 60 * 60_000) } },
    },
  });
  const service = new AttendanceService(
    prisma as unknown as PrismaService,
    new ActivityService(prisma as unknown as PrismaService),
    {} as AttendanceQrService,
    new OutboxService(prisma as unknown as PrismaService, new EventEmitter2()),
  );
  const closed = await service.autoCloseExpiredAttendances(new Date(), state.branchId);
  assert.ok(closed >= 1);

  const row = await prisma.attendance.findUniqueOrThrow({
    where: { id: attendance.id },
    include: { breaks: true },
  });
  assert.equal(row.status, 'PENDING_REVIEW');
  assert.equal(row.outMethod, 'AUTO');
  assert.match(row.note ?? '', /no tenía turno programado/);
  assert.ok(row.clockOutAt);
  assert.ok(row.breaks[0]?.endAt, 'El descanso abierto se cierra con la asistencia');

  const audit = await prisma.activityLog.findFirst({
    where: {
      branchId: state.branchId,
      entityId: String(attendance.id),
      action: 'attendance.auto_closed',
    },
  });
  const metadata = audit?.metadata as { shiftId?: number | null; status?: string } | null;
  assert.equal(metadata?.shiftId, null);
  assert.equal(metadata?.status, 'PENDING_REVIEW');
});

test('guías: progreso por usuario solo con JWT del personal', async () => {
  const opts = { token: state.verToken, branchId: state.branchId };
  const initial = await api('/guias/progreso', opts);
  expectStatus(initial, 200);
  assert.deepEqual(initial.body.items, []);

  const withoutIdem = await api('/guias/progreso', {
    method: 'PUT',
    ...opts,
    body: { guideId: 'dashboard-inicio', version: 1, status: 'SKIPPED' },
  });
  expectStatus(withoutIdem, 400);
  expectMessage(withoutIdem, 'Idempotency-Key');

  const badId = await api('/guias/progreso', {
    method: 'PUT',
    ...opts,
    idem: idem('guide-bad-id'),
    body: { guideId: 'Dashboard Inicio', version: 1, status: 'SKIPPED' },
  });
  expectStatus(badId, 400);

  const saved = await api('/guias/progreso', {
    method: 'PUT',
    ...opts,
    idem: idem('guide-save-1'),
    body: { guideId: 'dashboard-inicio', version: 1, status: 'SKIPPED' },
  });
  expectStatus(saved, 200);
  assert.equal(saved.body.guideId, 'dashboard-inicio');
  assert.equal(saved.body.version, 1);
  assert.equal(saved.body.status, 'SKIPPED');

  const list = await api('/guias/progreso', opts);
  expectStatus(list, 200);
  assert.equal(list.body.items.length, 1);

  const updated = await api('/guias/progreso', {
    method: 'PUT',
    ...opts,
    idem: idem('guide-save-2'),
    body: { guideId: 'dashboard-inicio', version: 2, status: 'COMPLETED' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.version, 2);
  assert.equal(updated.body.status, 'COMPLETED');

  // Aislamiento: otro usuario no ve ni pisa el progreso ajeno.
  const other = await api('/guias/progreso', {
    token: state.qrToken,
    branchId: state.branchId,
  });
  expectStatus(other, 200);
  assert.deepEqual(other.body.items, []);
});

const ORDER_DONE_ACTIONS = [
  'aceptar',
  'preparar',
  'listo',
  'entregar',
] as const;

async function deliverNewOrder(itemId: number): Promise<void> {
  for (const next of ORDER_DONE_ACTIONS) {
    const action = next;
    const res = await api(`/pedidos/${itemId}/${action}`, {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: idem(`order-${itemId}-${action}`),
    });
    expectStatus(res, 200);
  }
}

test('C-16: con pagos parciales se permite operar si el total no baja de lo pagado', async () => {
  const orderA = await api(`/sesiones/${state.sessionId}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-order-a'),
    body: { checkId: state.checkId, items: [{ productId: state.productAId, quantity: 1 }] },
  });
  expectStatus(orderA, 201);
  const itemAId = orderA.body.items[0].id as number;
  const orderB = await api(`/sesiones/${state.sessionId}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-order-b'),
    body: { checkId: state.checkId, items: [{ productId: state.productBId, quantity: 1 }] },
  });
  expectStatus(orderB, 201);
  const itemBId = orderB.body.items[0].id as number;
  await deliverNewOrder(itemAId);
  await deliverNewOrder(itemBId);

  const partial = await api(`/cuentas/${state.checkId}/cobrar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-pay-partial'),
    body: { method: 'EFECTIVO', amount: 40 },
  });
  expectStatus(partial, 200);
  assert.equal(partial.body.status, 'ABIERTA');
  assert.equal(partial.body.total, '50.00');
  assert.equal(partial.body.paidAmount, '40.00');

  // Revertir la entrega de A (20) y anularla dejaría la cuenta en 30 < 40: se rechaza.
  const revertA = await api(`/pedidos/${itemAId}/revertir-entrega`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-revert-a'),
    body: { reason: 'Prueba C-16' },
  });
  expectStatus(revertA, 200);
  const cancelTooLow = await api(`/pedidos/${itemAId}/anular`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-cancel-too-low'),
    body: { reason: 'Dejaría la cuenta bajo lo pagado' },
  });
  expectStatus(cancelTooLow, 409);
  expectMessage(cancelTooLow, 'por debajo de lo ya pagado');
  const itemAAfter = await prisma.orderItem.findUniqueOrThrow({ where: { id: itemAId } });
  assert.notEqual(itemAAfter.status, 'ANULADO');

  // Agregar un ítem nuevo y anularlo sí se permite porque el total sigue cubriendo lo pagado.
  const extra = await api(`/sesiones/${state.sessionId}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-extra'),
    body: { checkId: state.checkId, items: [{ productId: state.productAId, quantity: 1 }] },
  });
  expectStatus(extra, 201);
  const extraId = extra.body.items[0].id as number;
  const cancelExtra = await api(`/pedidos/${extraId}/anular`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-cancel-extra'),
    body: { reason: 'Ítem agregado después del pago parcial' },
  });
  expectStatus(cancelExtra, 200);

  // Split para probar movimiento de ítems: sacar B (30) dejaría 20 < 40.
  const split = await api(`/cuentas/${state.checkId}/dividir`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-split'),
    body: { label: 'Cuenta C-16' },
  });
  expectStatus(split, 201);
  const otherCheckId = split.body.id as number;

  const moveTooLow = await api('/cuentas/mover-items', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-move-too-low'),
    body: {
      fromCheckId: state.checkId,
      toCheckId: otherCheckId,
      items: [{ orderItemId: itemBId, quantity: 1 }],
    },
  });
  expectStatus(moveTooLow, 409);
  expectMessage(moveTooLow, 'por debajo de lo ya pagado');

  // Con un ítem nuevo de 20 en la cuenta (total 70), mover ese ítem sí es válido (queda 50).
  const movable = await api(`/sesiones/${state.sessionId}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-movable'),
    body: { checkId: state.checkId, items: [{ productId: state.productAId, quantity: 1 }] },
  });
  expectStatus(movable, 201);
  const movableId = movable.body.items[0].id as number;
  const moveAllowed = await api('/cuentas/mover-items', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('c16-move-allowed'),
    body: {
      fromCheckId: state.checkId,
      toCheckId: otherCheckId,
      items: [{ orderItemId: movableId, quantity: 1 }],
    },
  });
  expectStatus(moveAllowed, 200);
  assert.equal(moveAllowed.body.from.total, '50.00');
  assert.equal(moveAllowed.body.to.total, '20.00');
});
