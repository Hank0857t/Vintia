/**
 * Pruebas de integración del Hito 2: app del cliente por QR, confirmación de
 * pedidos (C-04), idempotencia de invitados (C-10) y suscripciones Push.
 *
 * Requisitos: API levantada, base migrada y seed aplicado. Crea su propio
 * local (`Guest Local Test`) y usuarios `@guest.test`; limpia al terminar.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaClient, type Prisma } from '@prisma/client';
import { withoutImmutableGuards } from './immutable-cleanup';
import { PERMISSIONS } from '@vintia/shared';
import { ActivityService } from '../src/activity/activity.service';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { RedisService } from '../src/common/redis/redis.service';
import { OrderRecipientsService } from '../src/notifications/order-recipients.service';
import { PermissionsService } from '../src/roles/permissions.service';
import { OrdersService } from '../src/orders/orders.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';
const BRANCH_NAME = 'Guest Local Test';
const STAFF_EMAIL = 'staff@guest.test';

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
  return `guest-${Date.now()}-${idemCounter}-${label}`;
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function signStaffToken(userId: number, email: string): string {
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
  adminRoleId: number;
  staffId: number;
  staffToken: string;
  categoryId: number;
  productId: number;
  tableId: number;
  qrToken: string;
  sessionId: number;
  checkId: number;
  guest1Token: string;
  guest1Id: number;
  guest2Token: string;
  guest2Id: number;
}

const state = {} as State;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
  const users = await prisma.user.findMany({
    where: { email: { endsWith: '@guest.test' } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  const branches = await prisma.branch.findMany({
    where: { name: BRANCH_NAME },
    select: { id: true },
  });
  const branchIds = branches.map((branch) => branch.id);
  const products = await prisma.product.findMany({
    where: { name: { startsWith: 'Guest ' } },
    select: { id: true },
  });
  const productIds = products.map((product) => product.id);

  const activityConds: Prisma.ActivityLogWhereInput[] = [];
  if (branchIds.length > 0) activityConds.push({ branchId: { in: branchIds } });
  if (userIds.length > 0) activityConds.push({ actorId: { in: userIds.map(String) } });
  if (activityConds.length > 0) {
    await prisma.activityLog.deleteMany({ where: { OR: activityConds } });
  }
  const idemConds: Prisma.IdempotencyKeyWhereInput[] = [{ key: { startsWith: 'guest-' } }];
  if (userIds.length > 0) idemConds.push({ userId: { in: userIds } });
  await prisma.idempotencyKey.deleteMany({ where: { OR: idemConds } });

  if (userIds.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (branchIds.length > 0) {
    const sessionWhere = { session: { branchId: { in: branchIds } } };
    await prisma.rouletteSpin.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.roulettePrize.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.tableOpenRequest.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.orderItem.deleteMany({ where: sessionWhere });
    await prisma.check.deleteMany({ where: sessionWhere });
    await prisma.guest.deleteMany({ where: sessionWhere });
    await prisma.tableSession.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.table.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.cashMovement.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.payment.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.cashRegister.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.attendance.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.workShift.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.localSettings.deleteMany({ where: { branchId: { in: branchIds } } });
  }
  if (productIds.length > 0) {
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.category.deleteMany({ where: { name: { startsWith: 'Guest ' } } });
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  const roles = await prisma.role.findMany({
    where: { name: { startsWith: 'Guest ' }, isSystem: false },
    select: { id: true },
  });
  if (roles.length > 0) {
    const roleIds = roles.map((role) => role.id);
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

  const adminRole = await prisma.role.findFirstOrThrow({ where: { isSystem: true } });
  state.adminRoleId = adminRole.id;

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
      customerCancelWindowMinutes: 2,
      pendingEscalationMinutes: 1,
      blockQrOrdersWithoutStaff: true,
    },
  });

  const staff = await prisma.user.create({
    data: {
      email: STAFF_EMAIL,
      name: 'Staff Guest Test',
      passwordHash: 'not-used-in-tests',
      roleId: adminRole.id,
      isActive: true,
      branches: { create: { branchId: branch.id, isDefault: true } },
    },
  });
  state.staffId = staff.id;
  state.staffToken = signStaffToken(staff.id, staff.email);

  // Asistencia abierta para que el personal de turno sea destinatario elegible.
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

  const category = await prisma.category.create({ data: { name: 'Guest Bebidas' } });
  state.categoryId = category.id;
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const unit = await prisma.unit.findUniqueOrThrow({ where: { abbreviation: 'UND' } });
  const product = await prisma.product.create({
    data: {
      categoryId: category.id,
      name: 'Guest Pilsen',
      areaId: barra.id,
      taxAffectation: 'GRAVADO',
      unitId: unit.id,
      salePrice: '10.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '4.00',
      stockLevels: {
        create: { branchId: branch.id, quantity: '20.000', minStock: '0.000' },
      },
    },
  });
  state.productId = product.id;

  const table = await prisma.table.create({
    data: {
      branchId: branch.id,
      number: 'G1',
      name: 'Guest Mesa',
      qrToken: `guesttoken${Date.now()}abc`,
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

  const openSession = await api(`/mesas/${table.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('open-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(openSession, 201);
  state.sessionId = openSession.body.id;
  state.checkId = openSession.body.checks[0].id;
});

after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test('invitados: QR + PIN, carta, declaración de edad y límites de intentos', async () => {
  const tableInfo = await api(`/publico/mesas/${state.qrToken}`);
  expectStatus(tableInfo, 200);
  assert.equal(tableInfo.body.table.number, 'G1');
  assert.equal(tableInfo.body.sessionOpen, true);

  const noPin = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Sin PIN', deviceId: 'device-no-pin', ageConfirmed: true },
  });
  expectStatus(noPin, 200);
  assert.equal(noPin.body.guest.alias, 'Sin PIN');
  assert.ok(typeof noPin.body.token === 'string' && noPin.body.token.length > 0);
  assert.equal(noPin.body.session.tableNumber, 'G1');
  await withoutImmutableGuards(prisma, async () => {
    await prisma.activityLog.deleteMany({
      where: {
        branchId: state.branchId,
        action: 'guest.joined',
        actorId: String(noPin.body.guest.id),
      },
    });
  });
  await prisma.guest.delete({ where: { id: noPin.body.guest.id } });

  const wrongPin = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Ana', pin: '0000', deviceId: 'device-wrong-pin', ageConfirmed: true },
  });
  expectStatus(wrongPin, 401);
  expectMessage(wrongPin, 'PIN incorrecto');

  const noAge = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Ana', pin: '0000', deviceId: 'device-wrong-pin', ageConfirmed: false },
  });
  expectStatus(noAge, 400);

  const session = await prisma.tableSession.findUniqueOrThrow({ where: { id: state.sessionId } });
  const join1 = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: {
      alias: 'Ana',
      pin: session.pin,
      deviceId: 'device-guest-1',
      ageConfirmed: true,
    },
  });
  expectStatus(join1, 200);
  assert.equal(join1.body.guest.alias, 'Ana');
  assert.equal(join1.body.session.accountMode, 'SHARED');
  state.guest1Token = join1.body.token;
  state.guest1Id = join1.body.guest.id;

  const join2 = await api(`/publico/mesas/${state.qrToken}/unirse`, {
    method: 'POST',
    body: {
      alias: 'Luis',
      pin: session.pin,
      deviceId: 'device-guest-2',
      ageConfirmed: true,
    },
  });
  expectStatus(join2, 200);
  state.guest2Token = join2.body.token;
  state.guest2Id = join2.body.guest.id;

  const joinedAudit = await prisma.activityLog.count({
    where: { branchId: state.branchId, action: 'guest.joined' },
  });
  assert.equal(joinedAudit, 2);

  const carta = await api('/publico/carta', { token: state.guest1Token });
  expectStatus(carta, 200);
  assert.equal(carta.body.items.length, 1);
  assert.equal(carta.body.items[0].name, 'Guest Pilsen');
  assert.equal(carta.body.items[0].availableStock, '20.000');
  assert.equal(carta.body.confirmationRequired, true);
  assert.equal(carta.body.orderingEnabled, true);
  assert.deepEqual(carta.body.destacados, []);

  const noToken = await api('/publico/carta');
  expectStatus(noToken, 401);
});

test('confirmación QR: nace POR_CONFIRMAR, confirmar es atómico y recién notifica', async () => {
  const withoutIdem = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest1Token,
    body: { items: [{ productId: state.productId, quantity: 1 }] },
  });
  expectStatus(withoutIdem, 400);
  expectMessage(withoutIdem, 'Idempotency-Key');

  const orderKey = idem('guest-order-1');
  const create = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest1Token,
    idem: orderKey,
    body: { items: [{ productId: state.productId, quantity: 1, notes: 'Bien fría' }] },
  });
  expectStatus(create, 201);
  assert.equal(create.body.confirmationRequired, true);
  const itemId = create.body.items[0].id as number;
  assert.equal(create.body.items[0].status, 'POR_CONFIRMAR');

  const row = await prisma.orderItem.findUniqueOrThrow({ where: { id: itemId } });
  assert.equal(row.status, 'POR_CONFIRMAR');
  assert.equal(row.confirmedAt, null);
  assert.equal(row.createdByGuestId, state.guest1Id);
  assert.equal(row.createdByUserId, null);

  // Replay idempotente devuelve exactamente el mismo pedido.
  const replay = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest1Token,
    idem: orderKey,
    body: { items: [{ productId: state.productId, quantity: 1, notes: 'Bien fría' }] },
  });
  expectStatus(replay, 201);
  assert.equal(replay.body.items[0].id, itemId);

  // Misma clave con distinto cuerpo -> 409.
  const conflict = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest1Token,
    idem: orderKey,
    body: { items: [{ productId: state.productId, quantity: 2 }] },
  });
  expectStatus(conflict, 409);

  // Un pedido sin confirmar aún no puede aceptarse.
  const acceptUnconfirmed = await api(`/pedidos/${itemId}/aceptar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('accept-unconfirmed'),
  });
  expectStatus(acceptUnconfirmed, 409);
  expectMessage(acceptUnconfirmed, 'confirmado');

  const confirm = await api(`/pedidos/${itemId}/confirmar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('confirm-item'),
  });
  expectStatus(confirm, 200);
  assert.equal(confirm.body.status, 'PENDIENTE');
  assert.equal(confirm.body.confirmedById, state.staffId);

  const confirmAgain = await api(`/pedidos/${itemId}/confirmar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('confirm-item-again'),
  });
  expectStatus(confirmAgain, 409);
  expectMessage(confirmAgain, 'ya fue confirmado');

  const confirmAudit = await prisma.activityLog.count({
    where: { branchId: state.branchId, action: 'order.item.confirmed', entityId: String(itemId) },
  });
  assert.equal(confirmAudit, 1);

  // El invitado puede cancelar mientras está pendiente, pero no tras ser aceptado.
  const listBeforeAccept = await api('/publico/pedidos', { token: state.guest1Token });
  expectStatus(listBeforeAccept, 200);
  assert.equal(listBeforeAccept.body.items[0].canCancel, true);
  assert.equal(listBeforeAccept.body.items[0].status, 'PENDIENTE');

  const accept = await api(`/pedidos/${itemId}/aceptar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('accept-confirmed'),
  });
  expectStatus(accept, 200);
  assert.equal(accept.body.status, 'ACEPTADO');

  const cancelAfterAccept = await api(`/publico/pedidos/${itemId}/cancelar`, {
    method: 'POST',
    token: state.guest1Token,
    idem: idem('cancel-after-accept'),
  });
  expectStatus(cancelAfterAccept, 409);
  expectMessage(cancelAfterAccept, 'ya fue tomado');

  const listAfterAccept = await api('/publico/pedidos', { token: state.guest1Token });
  expectStatus(listAfterAccept, 200);
  assert.equal(listAfterAccept.body.items[0].canCancel, false);
  assert.equal(listAfterAccept.body.items[0].status, 'ACEPTADO');

  const stock = await prisma.stockLevel.findUniqueOrThrow({
    where: { productId_branchId: { productId: state.productId, branchId: state.branchId } },
  });
  assert.equal(stock.quantity.toFixed(3), '19.000');
});

test('invitados: cancelación dentro de la ventana, auto-confirmación y aislamiento por invitado', async () => {
  const create = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest2Token,
    idem: idem('guest-order-2'),
    body: { items: [{ productId: state.productId, quantity: 2 }] },
  });
  expectStatus(create, 201);
  const itemId = create.body.items[0].id as number;
  const beforeCancel = await api('/publico/pedidos', { token: state.guest2Token });
  expectStatus(beforeCancel, 200);
  assert.equal(beforeCancel.body.items[0].canCancel, true);

  const cancel = await api(`/publico/pedidos/${itemId}/cancelar`, {
    method: 'POST',
    token: state.guest2Token,
    idem: idem('guest-cancel'),
  });
  expectStatus(cancel, 200);
  assert.equal(cancel.body.status, 'ANULADO');
  assert.equal(cancel.body.cancelReason, 'Cancelado por el cliente');

  const row = await prisma.orderItem.findUniqueOrThrow({ where: { id: itemId } });
  assert.equal(row.cancelledById, null);
  assert.equal(row.stockDeductedAt, null);
  const cancelAudit = await prisma.activityLog.findFirstOrThrow({
    where: { branchId: state.branchId, action: 'order.item.cancelled', entityId: String(itemId) },
  });
  assert.equal(cancelAudit.actorType, 'GUEST');
  assert.equal(cancelAudit.actorName, 'Luis');

  // Otro invitado no puede cancelar un pedido ajeno.
  const cancelOther = await api(`/publico/pedidos/${itemId}/cancelar`, {
    method: 'POST',
    token: state.guest1Token,
    idem: idem('cancel-other'),
  });
  expectStatus(cancelOther, 404);

  // Con requireOrderConfirmation=false el pedido nace PENDIENTE.
  await prisma.localSettings.update({
    where: { branchId: state.branchId },
    data: { requireOrderConfirmation: false },
  });
  const auto = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest2Token,
    idem: idem('guest-order-auto'),
    body: { items: [{ productId: state.productId, quantity: 1 }] },
  });
  expectStatus(auto, 201);
  assert.equal(auto.body.confirmationRequired, false);
  assert.equal(auto.body.items[0].status, 'PENDIENTE');
  const autoRow = await prisma.orderItem.findUniqueOrThrow({
    where: { id: auto.body.items[0].id as number },
  });
  assert.ok(autoRow.confirmedAt instanceof Date);

  // Ventana de cancelación vencida -> 409.
  await prisma.localSettings.update({
    where: { branchId: state.branchId },
    data: { customerCancelWindowMinutes: 0 },
  });
  const expiredOrder = await api('/publico/pedidos', {
    method: 'POST',
    token: state.guest2Token,
    idem: idem('guest-order-expired-window'),
    body: { items: [{ productId: state.productId, quantity: 1 }] },
  });
  expectStatus(expiredOrder, 201);
  const expiredCancel = await api(`/publico/pedidos/${expiredOrder.body.items[0].id}/cancelar`, {
    method: 'POST',
    token: state.guest2Token,
    idem: idem('cancel-expired'),
  });
  expectStatus(expiredCancel, 409);
  expectMessage(expiredCancel, 'expiró');
});

test('notificaciones: estado y suscripción Push del personal', async () => {
  const status = await api('/notificaciones/estado', {
    token: state.staffToken,
    branchId: state.branchId,
  });
  expectStatus(status, 200);
  assert.equal(status.body.subscriptions, 0);
  assert.equal(typeof status.body.enabled, 'boolean');

  const endpoint = 'https://push.example.test/subscription/guest-suite';
  const subscribe = await api('/notificaciones/suscripciones', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('push-subscribe'),
    body: {
      endpoint,
      deviceId: 'device-staff-test',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    },
  });
  expectStatus(subscribe, 201);

  const statusAfter = await api('/notificaciones/estado', {
    token: state.staffToken,
    branchId: state.branchId,
  });
  expectStatus(statusAfter, 200);
  assert.equal(statusAfter.body.subscriptions, 1);

  const unsubscribe = await api('/notificaciones/suscripciones', {
    method: 'DELETE',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('push-unsubscribe'),
    body: { endpoint },
  });
  expectStatus(unsubscribe, 200);
  const remaining = await prisma.pushSubscription.count({
    where: { userId: state.staffId, endpoint },
  });
  assert.equal(remaining, 0);
});

test('permisos: la bandeja de pedidos acepta a receptores y confirmadores', async () => {
  // Un rol con solo notificaciones.pedidos.recibir puede listar /pedidos,
  // pero no confirmar ni aceptar.
  const role = await prisma.role.create({
    data: {
      name: 'Guest Receptor',
      description: 'Solo recibe avisos',
    },
  });
  // El seed no garantiza IDs de permiso; se vincula por clave.
  const receivePermission = await prisma.permission.findUniqueOrThrow({
    where: { key: PERMISSIONS.notificaciones.pedidos.recibir },
  });
  await prisma.rolePermission.create({
    data: { roleId: role.id, permissionId: receivePermission.id },
  });
  const receiver = await prisma.user.create({
    data: {
      email: 'receiver@guest.test',
      name: 'Receptor Guest Test',
      passwordHash: 'not-used-in-tests',
      roleId: role.id,
      isActive: true,
      branches: { create: { branchId: state.branchId, isDefault: true } },
    },
  });
  const receiverToken = signStaffToken(receiver.id, receiver.email);

  const list = await api('/pedidos?page=1&pageSize=10', {
    token: receiverToken,
    branchId: state.branchId,
  });
  expectStatus(list, 200);

  const confirm = await api('/pedidos/1/confirmar', {
    method: 'POST',
    token: receiverToken,
    branchId: state.branchId,
    idem: idem('receiver-confirm'),
  });
  expectStatus(confirm, 403);

  await prisma.user.delete({ where: { id: receiver.id } });
  await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
  await prisma.role.delete({ where: { id: role.id } });
});

test('cerrar la mesa invalida los JWT de sesión de los invitados', async () => {
  const activeItems = await prisma.orderItem.findMany({
    where: {
      sessionId: state.sessionId,
      status: { notIn: ['ANULADO', 'ENTREGADO'] },
    },
    select: { id: true },
  });
  for (const item of activeItems) {
    const cancel = await api(`/pedidos/${item.id}/anular`, {
      method: 'POST',
      token: state.staffToken,
      branchId: state.branchId,
      idem: idem('cancel-before-close'),
      body: { reason: 'Limpieza de prueba' },
    });
    expectStatus(cancel, 200);
  }

  const close = await api(`/sesiones/${state.sessionId}/cerrar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('close-session'),
    body: {},
  });
  expectStatus(close, 200);
  assert.equal(close.body.table.status, 'LIBRE');

  const afterClose = await api('/publico/carta', { token: state.guest1Token });
  expectStatus(afterClose, 401);
  expectMessage(afterClose, 'cerrada');
});

test('solicitud de apertura: cliente pide desde mesa libre y el personal acepta', async () => {
  const table = await prisma.table.create({
    data: {
      branchId: state.branchId,
      number: 'G2',
      name: 'Mesa solicitud',
      qrToken: `guestopen${Date.now()}xyz`,
    },
  });

  const carta = await api(`/publico/mesas/${table.qrToken}/carta?deviceId=device-open-1`);
  expectStatus(carta, 200);
  assert.equal(carta.body.sessionOpen, false);
  assert.equal(carta.body.requestOpenEnabled, true);
  assert.equal(carta.body.openRequest, null);

  const request = await api(`/publico/mesas/${table.qrToken}/solicitud-apertura`, {
    method: 'POST',
    body: {
      alias: 'Sofía',
      deviceId: 'device-open-1',
      ageConfirmed: true,
      items: [{ productId: state.productId, quantity: 2, notes: 'Sin hielo' }],
    },
  });
  expectStatus(request, 201);
  assert.equal(request.body.status, 'PENDIENTE');
  assert.equal(request.body.itemCount, 2);
  const requestId = request.body.id as number;
  assert.ok(requestId > 0);

  const cartaPending = await api(`/publico/mesas/${table.qrToken}/carta?deviceId=device-open-1`);
  expectStatus(cartaPending, 200);
  assert.equal(cartaPending.body.openRequest.id, requestId);
  assert.equal(cartaPending.body.openRequest.status, 'PENDIENTE');
  assert.equal(cartaPending.body.openRequest.alias, 'Sofía');

  const secondRequest = await api(`/publico/mesas/${table.qrToken}/solicitud-apertura`, {
    method: 'POST',
    body: {
      alias: 'Sofía',
      deviceId: 'device-open-1',
      ageConfirmed: true,
      items: [{ productId: state.productId, quantity: 1 }],
    },
  });
  expectStatus(secondRequest, 201);
  assert.equal(secondRequest.body.id, requestId, 'La solicitud pendiente se reutiliza');

  const list = await api('/mesas', { token: state.staffToken, branchId: state.branchId });
  expectStatus(list, 200);
  const tableRow = (list.body as Array<{ id: number; openRequest: { id: number; alias: string; items: Array<{ name: string }> } | null }>).find(
    (row) => row.id === table.id,
  );
  assert.ok(tableRow);
  assert.equal(tableRow.openRequest?.id, requestId);
  assert.equal(tableRow.openRequest?.alias, 'Sofía');
  assert.equal(tableRow.openRequest?.items[0]?.name, 'Guest Pilsen');

  const accept = await api(`/mesas/${table.id}/solicitudes/${requestId}/aceptar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('accept-open-request'),
  });
  expectStatus(accept, 200);
  assert.equal(accept.body.accountMode, 'SHARED');
  assert.equal(accept.body.checks.length, 1);

  const tableAfter = await api(`/mesas/${table.id}`, {
    token: state.staffToken,
    branchId: state.branchId,
  });
  expectStatus(tableAfter, 200);
  assert.equal(tableAfter.body.status, 'OCUPADA');
  assert.equal(tableAfter.body.openRequest, null);

  const cartaAccepted = await api(`/publico/mesas/${table.qrToken}/carta?deviceId=device-open-1`);
  expectStatus(cartaAccepted, 200);
  assert.equal(cartaAccepted.body.sessionOpen, true);
  assert.equal(cartaAccepted.body.openRequest.status, 'ACEPTADA');

  const join = await api(`/publico/mesas/${table.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Sofía', deviceId: 'device-open-1', ageConfirmed: true },
  });
  expectStatus(join, 200);
  assert.equal(join.body.session.id, accept.body.id);

  const order = await api('/publico/pedidos', {
    method: 'POST',
    token: join.body.token,
    idem: idem('open-request-order'),
    body: { items: [{ productId: state.productId, quantity: 2 }] },
  });
  expectStatus(order, 201);
  assert.ok(['POR_CONFIRMAR', 'PENDIENTE'].includes(order.body.items[0].status as string));

  const audit = await prisma.activityLog.count({
    where: { branchId: state.branchId, action: 'table.open_requested' },
  });
  assert.ok(audit >= 1);

  // El personal también puede rechazar una solicitud.
  const table2 = await prisma.table.create({
    data: {
      branchId: state.branchId,
      number: 'G3',
      name: 'Mesa rechazo',
      qrToken: `guestreject${Date.now()}xyz`,
    },
  });
  const request2 = await api(`/publico/mesas/${table2.qrToken}/solicitud-apertura`, {
    method: 'POST',
    body: {
      alias: 'Luis',
      deviceId: 'device-open-2',
      ageConfirmed: true,
      items: [{ productId: state.productId, quantity: 1 }],
    },
  });
  expectStatus(request2, 201);
  const reject = await api(`/mesas/${table2.id}/solicitudes/${request2.body.id}/rechazar`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('reject-open-request'),
  });
  expectStatus(reject, 200);
  const cartaRejected = await api(`/publico/mesas/${table2.qrToken}/carta?deviceId=device-open-2`);
  expectStatus(cartaRejected, 200);
  assert.equal(cartaRejected.body.openRequest.status, 'RECHAZADA');
  assert.equal(cartaRejected.body.sessionOpen, false);
});

test('C-15: reserva blanda de stock, carta pública y vencimiento de pendientes', async () => {
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const unit = await prisma.unit.findUniqueOrThrow({ where: { abbreviation: 'UND' } });
  const limited = await prisma.product.create({
    data: {
      categoryId: state.categoryId,
      name: 'Guest Única',
      areaId: barra.id,
      taxAffectation: 'GRAVADO',
      unitId: unit.id,
      salePrice: '15.00',
      priceIncludesIgv: true,
      taxRate: '18.00',
      cost: '6.00',
      stockLevels: {
        create: { branchId: state.branchId, quantity: '1.000', minStock: '0.000' },
      },
    },
  });
  const table = await prisma.table.create({
    data: {
      branchId: state.branchId,
      number: 'G4',
      name: 'Mesa reserva',
      qrToken: `guestreserve${Date.now()}xyz`,
    },
  });
  const session = await api(`/mesas/${table.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('reserve-session-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);

  const first = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('reserve-order-1'),
    body: { items: [{ productId: limited.id, quantity: 1 }] },
  });
  expectStatus(first, 201);
  const firstItemId = first.body.items[0].id as number;
  assert.equal(first.body.items[0].status, 'PENDIENTE');

  const carta = await api(`/publico/mesas/${table.qrToken}/carta?deviceId=device-reserve`);
  expectStatus(carta, 200);
  assert.ok(
    !(carta.body.items as Array<{ id: number }>).some((item) => item.id === limited.id),
    'La carta no debe ofrecer el producto sin stock disponible por reserva',
  );

  const second = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('reserve-order-2'),
    body: { items: [{ productId: limited.id, quantity: 1 }] },
  });
  expectStatus(second, 409);
  expectMessage(second, 'No hay stock suficiente');
  expectMessage(second, '0.000');

  const service = new OrdersService(
    prisma as unknown as PrismaService,
    new ActivityService(prisma as unknown as PrismaService),
    new OutboxService(prisma as unknown as PrismaService, new EventEmitter2()),
    {} as OrderRecipientsService,
  );
  const expired = await service.expireStaleOrders(
    new Date(Date.now() + 31 * 60_000),
    state.branchId,
  );
  assert.ok(expired >= 1, 'Debe vencer el pedido pendiente de prueba');

  const expiredRow = await prisma.orderItem.findUniqueOrThrow({ where: { id: firstItemId } });
  assert.equal(expiredRow.status, 'ANULADO');
  assert.match(expiredRow.cancelReason ?? '', /vencido/i);
  const expiryAudit = await prisma.activityLog.findFirst({
    where: {
      branchId: state.branchId,
      entityId: String(firstItemId),
      action: 'order.item.cancelled',
    },
    orderBy: { id: 'desc' },
  });
  const expiryMeta = expiryAudit?.metadata as { automatic?: boolean; ttlMinutes?: number } | null;
  assert.equal(expiryMeta?.automatic, true);
  assert.equal(expiryMeta?.ttlMinutes, 30);

  // La reserva se liberó: el producto vuelve a la carta y puede pedirse de nuevo.
  const cartaAfter = await api(`/publico/mesas/${table.qrToken}/carta?deviceId=device-reserve`);
  expectStatus(cartaAfter, 200);
  const listed = (cartaAfter.body.items as Array<{ id: number; availableStock: string }>).find(
    (item) => item.id === limited.id,
  );
  assert.ok(listed, 'El producto vuelve a la carta tras liberar la reserva');
  assert.equal(listed.availableStock, '1.000');

  const third = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('reserve-order-3'),
    body: { items: [{ productId: limited.id, quantity: 1 }] },
  });
  expectStatus(third, 201);
});

test('avisos: coincidencia por nombre entre área de trabajo y área de preparación', async () => {
  const receivePermission = await prisma.permission.findUniqueOrThrow({
    where: { key: PERMISSIONS.notificaciones.pedidos.recibir },
  });
  const role = await prisma.role.create({
    data: { name: 'Guest Avisos Área', description: 'Solo recibe avisos por área' },
  });
  await prisma.rolePermission.create({
    data: { roleId: role.id, permissionId: receivePermission.id },
  });
  const barra = await prisma.workArea.findFirstOrThrow({ where: { name: 'Barra' } });
  const cocina = await prisma.workArea.findFirstOrThrow({ where: { name: 'Cocina' } });
  const createReceiver = async (email: string, name: string, workAreaId: number) => {
    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash: 'not-used-in-tests',
        roleId: role.id,
        workAreaId,
        isActive: true,
        branches: { create: { branchId: state.branchId, isDefault: true } },
      },
    });
    await prisma.attendance.create({
      data: {
        branchId: state.branchId,
        userId: user.id,
        workDate: new Date(),
        clockInAt: new Date(Date.now() - 60_000),
        status: 'OPEN',
        inMethod: 'APP',
      },
    });
    return user;
  };
  const barraUser = await createReceiver('barra.area@guest.test', 'Barra Área', barra.id);
  const cocinaUser = await createReceiver('cocina.area@guest.test', 'Cocina Área', cocina.id);

  const recipients = new OrderRecipientsService(
    prisma as unknown as PrismaService,
    new PermissionsService(
      prisma as unknown as PrismaService,
      new RedisService(new ConfigService()),
    ),
  );
  const barraIds = await recipients.resolveRecipients(state.branchId, 'Barra', null);
  assert.ok(barraIds.includes(barraUser.id), 'Debe avisar al personal de Barra');
  assert.ok(!barraIds.includes(cocinaUser.id), 'No debe avisar a Cocina por un pedido de Barra');
  const cocinaIds = await recipients.resolveRecipients(state.branchId, 'cocina', null);
  assert.ok(cocinaIds.includes(cocinaUser.id), 'La coincidencia ignora mayúsculas/minúsculas');
  assert.ok(!cocinaIds.includes(barraUser.id));

  // El área de trabajo del turno abierto tiene prioridad sobre la del usuario.
  const shift = await prisma.workShift.create({
    data: {
      branchId: state.branchId,
      userId: barraUser.id,
      workDate: new Date(),
      startTime: '00:00',
      endTime: '23:59',
      workAreaId: cocina.id,
    },
  });
  await prisma.attendance.updateMany({
    where: { userId: barraUser.id, status: 'OPEN' },
    data: { shiftId: shift.id },
  });
  const cocinaAfterShift = await recipients.resolveRecipients(state.branchId, 'Cocina', null);
  assert.ok(cocinaAfterShift.includes(barraUser.id));
  assert.ok(cocinaAfterShift.includes(cocinaUser.id));

  await prisma.attendance.deleteMany({ where: { userId: { in: [barraUser.id, cocinaUser.id] } } });
  await prisma.workShift.delete({ where: { id: shift.id } });
  await prisma.user.deleteMany({ where: { id: { in: [barraUser.id, cocinaUser.id] } } });
  await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
  await prisma.role.delete({ where: { id: role.id } });
});

test('invitados: pedido QR con opciones obligatorias y precio final del servidor', async () => {
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const product = await api('/productos', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('guest-options-product'),
    body: {
      categoryId: state.categoryId,
      areaId: barra.id,
      name: 'Guest Alitas',
      salePrice: 12,
      taxAffectation: 'EXONERADO',
      initialStock: 5,
      optionGroups: [
        {
          name: 'Salsas',
          required: true,
          multiple: true,
          options: [
            { name: 'Acevichada', priceDelta: 0 },
            { name: 'BBQ', priceDelta: 2 },
          ],
        },
      ],
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;
  assert.equal(product.body.optionGroups.length, 1);
  const [acevichada, bbq] = (
    product.body.optionGroups[0].options as Array<{ id: number }>
  ).map((option) => option.id) as [number, number];

  const table = await api('/mesas', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('guest-options-table'),
    body: { number: `GO${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const tableRow = await prisma.table.findUniqueOrThrow({ where: { id: table.body.id as number } });
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('guest-options-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const guest = await api(`/publico/mesas/${tableRow.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Cliente Opciones', deviceId: 'device-guest-options', ageConfirmed: true },
  });
  expectStatus(guest, 200);
  const guestToken = guest.body.token as string;

  const missing = await api('/publico/pedidos', {
    method: 'POST',
    token: guestToken,
    idem: idem('guest-options-missing'),
    body: { items: [{ productId, quantity: 1 }] },
  });
  expectStatus(missing, 400);
  expectMessage(missing, 'Salsas');

  const order = await api('/publico/pedidos', {
    method: 'POST',
    token: guestToken,
    idem: idem('guest-options-order'),
    body: {
      items: [{ productId, quantity: 1, optionIds: [acevichada, bbq] }],
    },
  });
  expectStatus(order, 201);
  assert.equal(order.body.items[0].unitPrice, '14.00');
  assert.equal(order.body.items[0].lineTotal, '14.00');
  assert.equal(order.body.items[0].selectedOptions.length, 2);
  assert.equal(order.body.items[0].selectedOptions[1].optionName, 'BBQ');
});

test('ruleta: configuracion, un giro por sesion, premio gratuito y sin notificacion al perder', async () => {
  // Mesa y sesion nuevas para aislar la ruleta del resto de la suite.
  const table = await api('/mesas', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-table'),
    body: { number: `GR${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const tableRow = await prisma.table.findUniqueOrThrow({ where: { id: table.body.id as number } });
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;

  const join = async (alias: string, deviceId: string) => {
    const res = await api(`/publico/mesas/${tableRow.qrToken}/unirse`, {
      method: 'POST',
      body: { alias, deviceId, ageConfirmed: true },
    });
    expectStatus(res, 200);
    return res.body.token as string;
  };
  const guest1 = await join('Ruleta Uno', 'device-roulette-1');
  const guest2 = await join('Ruleta Dos', 'device-roulette-2');

  // Deshabilitada: no esta disponible y no permite girar.
  const disabledStatus = await api('/publico/ruleta', { token: guest1 });
  expectStatus(disabledStatus, 200);
  assert.equal(disabledStatus.body.enabled, false);
  const disabledSpin = await api('/publico/ruleta/girar', {
    method: 'POST',
    token: guest1,
    idem: idem('roulette-disabled'),
  });
  expectStatus(disabledSpin, 409);

  // Validacion de probabilidad maxima.
  const invalidConfig = await api('/configuracion/local', {
    method: 'PATCH',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-config-invalid'),
    body: {
      rouletteEnabled: true,
      roulettePrizes: [
        { productId: state.productId, probabilityPercent: 100.5, isActive: true },
      ],
    },
  });
  expectStatus(invalidConfig, 400);

  const config = await api('/configuracion/local', {
    method: 'PATCH',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-config'),
    body: {
      rouletteEnabled: true,
      roulettePrizes: [
        { productId: state.productId, probabilityPercent: 100, isActive: true },
      ],
    },
  });
  expectStatus(config, 200);
  assert.equal(config.body.rouletteEnabled, true);
  assert.equal(config.body.roulettePrizes.length, 1);
  assert.equal(config.body.roulettePrizes[0].productName, 'Guest Pilsen');

  const status = await api('/publico/ruleta', { token: guest1 });
  expectStatus(status, 200);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.available, true);
  assert.equal(status.body.spun, false);
  assert.equal(status.body.segments.length, 1);
  assert.equal(status.body.segments[0].name, 'Guest Pilsen');

  const stockBefore = await prisma.stockLevel.findUniqueOrThrow({
    where: { productId_branchId: { productId: state.productId, branchId: state.branchId } },
  });
  const checkBefore = await prisma.check.findUniqueOrThrow({ where: { id: checkId } });

  // Dos invitados de la misma sesion intentan girar a la vez: solo uno gana el giro.
  const [spin1, spin2] = await Promise.all([
    api('/publico/ruleta/girar', {
      method: 'POST',
      token: guest1,
      idem: idem('roulette-spin-1'),
    }),
    api('/publico/ruleta/girar', {
      method: 'POST',
      token: guest2,
      idem: idem('roulette-spin-2'),
    }),
  ]);
  const results = [spin1, spin2];
  const ok = results.filter((res) => res.status === 200);
  const conflict = results.filter((res) => res.status === 409);
  assert.equal(ok.length, 1, `Uno debe girar. Recibido: ${spin1.status}/${spin2.status}`);
  assert.equal(conflict.length, 1);
  const win = ok[0]!;
  assert.equal(win.body.won, true);
  assert.equal(win.body.prizeName, 'Guest Pilsen');
  assert.ok(typeof win.body.orderItemId === 'number');

  const spinRow = await prisma.rouletteSpin.findUniqueOrThrow({ where: { sessionId } });
  assert.equal(spinRow.won, true);
  assert.equal(spinRow.prizeName, 'Guest Pilsen');
  assert.equal(spinRow.orderItemId, win.body.orderItemId);
  const prizeItem = await prisma.orderItem.findUniqueOrThrow({
    where: { id: win.body.orderItemId as number },
  });
  assert.equal(prizeItem.unitPrice.toFixed(2), '0.00');
  assert.equal(prizeItem.lineTotal.toFixed(2), '0.00');
  assert.equal(prizeItem.taxAffectation, 'GRATUITO');
  assert.equal(prizeItem.status, 'ACEPTADO');
  assert.equal(prizeItem.checkId, checkId);
  const checkAfter = await prisma.check.findUniqueOrThrow({ where: { id: checkId } });
  assert.equal(checkAfter.total.toFixed(2), checkBefore.total.toFixed(2));
  const stockAfter = await prisma.stockLevel.findUniqueOrThrow({
    where: { productId_branchId: { productId: state.productId, branchId: state.branchId } },
  });
  assert.equal(stockAfter.quantity.toFixed(3), stockBefore.quantity.minus(1).toFixed(3));
  const movement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: prizeItem.id },
  });
  assert.equal(movement.type, 'VENTA');
  assert.equal(movement.quantity.toFixed(3), '-1.000');

  const outbox = await prisma.outboxEvent.findFirst({
    where: { eventName: 'roulette.spun', payload: { path: ['sessionId'], equals: sessionId } },
  });
  assert.ok(outbox, 'Debe encolarse el evento roulette.spun');
  const outboxPayload = outbox.payload as {
    won?: boolean;
    prizeName?: string;
    guestAlias?: string;
  };
  assert.equal(outboxPayload.won, true);
  assert.equal(outboxPayload.prizeName, 'Guest Pilsen');

  const afterStatus = await api('/publico/ruleta', { token: guest1 });
  expectStatus(afterStatus, 200);
  assert.equal(afterStatus.body.available, false);
  assert.equal(afterStatus.body.spun, true);
  assert.equal(afterStatus.body.result.won, true);

  // Perder: premio sin stock elegible => giro sin premio, sin linea ni notificacion de personal.
  const barra = await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } });
  const emptyProduct = await api('/productos', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-empty-product'),
    body: {
      categoryId: state.categoryId,
      areaId: barra.id,
      name: 'Guest Sin Stock',
      salePrice: 5,
      taxAffectation: 'GRAVADO',
      initialStock: 0,
    },
  });
  expectStatus(emptyProduct, 201);
  const configLose = await api('/configuracion/local', {
    method: 'PATCH',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-config-lose'),
    body: {
      rouletteEnabled: true,
      roulettePrizes: [
        { productId: emptyProduct.body.id as number, probabilityPercent: 100, isActive: true },
      ],
    },
  });
  expectStatus(configLose, 200);
  const table2 = await api('/mesas', {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-table-2'),
    body: { number: `GL${Date.now() % 100000}` },
  });
  expectStatus(table2, 201);
  const table2Row = await prisma.table.findUniqueOrThrow({ where: { id: table2.body.id as number } });
  const session2 = await api(`/mesas/${table2.body.id}/sesiones`, {
    method: 'POST',
    token: state.staffToken,
    branchId: state.branchId,
    idem: idem('roulette-session-2'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session2, 201);
  const joinLose = await api(`/publico/mesas/${table2Row.qrToken}/unirse`, {
    method: 'POST',
    body: { alias: 'Sin Suerte', deviceId: 'device-roulette-lose', ageConfirmed: true },
  });
  expectStatus(joinLose, 200);
  const loseStatus = await api('/publico/ruleta', { token: joinLose.body.token });
  expectStatus(loseStatus, 200);
  assert.equal(loseStatus.body.available, false);
  const loseSpin = await api('/publico/ruleta/girar', {
    method: 'POST',
    token: joinLose.body.token,
    idem: idem('roulette-spin-lose'),
  });
  expectStatus(loseSpin, 200);
  assert.equal(loseSpin.body.won, false);
  assert.equal(loseSpin.body.prizeName, null);
  assert.equal(loseSpin.body.orderItemId, null);
  const loseSpinRow = await prisma.rouletteSpin.findUniqueOrThrow({
    where: { sessionId: session2.body.id as number },
  });
  assert.equal(loseSpinRow.won, false);
  assert.equal(loseSpinRow.orderItemId, null);
  const loseItems = await prisma.orderItem.count({
    where: { checkId: session2.body.checks[0].id as number },
  });
  assert.equal(loseItems, 0);
  const loseOutbox = await prisma.outboxEvent.findFirst({
    where: {
      eventName: 'roulette.spun',
      payload: { path: ['sessionId'], equals: session2.body.id as number },
    },
  });
  assert.ok(loseOutbox);
  const losePayload = loseOutbox.payload as { won?: boolean; prizeName?: string | null };
  assert.equal(losePayload.won, false);
  assert.equal(losePayload.prizeName, null);
});
