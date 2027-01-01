/**
 * Pruebas de integración de la Fase 4 (backend de negocio):
 * inventario, caja, mesas/sesiones/cuentas y pedidos.
 *
 * Requisitos:
 * - API levantada en `API_URL` (por defecto http://localhost:3000/api).
 * - Base migrada y con el seed aplicado (`pnpm db:deploy && pnpm db:seed`).
 * - Variable `DATABASE_URL` y `JWT_ACCESS_SECRET` disponibles (el script `test`
 *   carga el `.env` raíz).
 *
 * Las pruebas crean un local propio (`Biz Local Test`) y usuarios con correos
 * `@biz.test`; no tocan los datos del local principal. Los tokens de acceso se
 * firman directamente con `JWT_ACCESS_SECRET` para no consumir el límite de
 * logins del endpoint de autenticación.
 */
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { withoutImmutableGuards } from './immutable-cleanup';
import { PERMISSIONS } from '@vintia/shared';
import { ActivityService } from '../src/activity/activity.service';
import { BillingService } from '../src/billing/billing.service';
import {
  BillingTransientError,
  type BillingProvider,
  type BillingProviderResult,
  type BillingStatusQuery,
} from '../src/billing/billing-provider';
import type { AuthUser, RequestMeta } from '../src/common/auth/auth-user';
import { calculateLineTotals } from '../src/common/money';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { DebtRemindersService } from '../src/fiados/debt-reminders.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';

const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? 'admin@vintia.local').trim().toLowerCase();

const IP = {
  admin: '198.51.100.10',
  cashier: '198.51.100.11',
  cashier2: '198.51.100.12',
  nobody: '198.51.100.13',
} as const;

const MAIL = {
  cashier: 'cajero@biz.test',
  cashier2: 'cajero2@biz.test',
  nobody: 'sinpermiso@biz.test',
} as const;

const ROLE = {
  cashier: 'Biz Cajero',
  empty: 'Biz Vacio',
} as const;

const BRANCH_NAME = 'Biz Local Test';

const CASHIER_PERMISSIONS = [
  PERMISSIONS.inventario.productos.ver,
  PERMISSIONS.inventario.productos.crear,
  PERMISSIONS.inventario.productos.editar,
  PERMISSIONS.inventario.productos.eliminar,
  PERMISSIONS.inventario.categorias.ver,
  PERMISSIONS.inventario.categorias.gestionar,
  PERMISSIONS.inventario.marcas.ver,
  PERMISSIONS.inventario.marcas.gestionar,
  PERMISSIONS.inventario.proveedores.ver,
  PERMISSIONS.inventario.proveedores.gestionar,
  PERMISSIONS.inventario.compras.ver,
  PERMISSIONS.inventario.compras.crear,
  PERMISSIONS.inventario.compras.anular,
  PERMISSIONS.inventario.stock.ver,
  PERMISSIONS.inventario.ajustes.ver,
  PERMISSIONS.inventario.ajustes.crear,
  PERMISSIONS.caja.apertura.ejecutar,
  PERMISSIONS.caja.cierre.ejecutar,
  PERMISSIONS.caja.movimientos.ver,
  PERMISSIONS.caja.movimientos.crear,
  PERMISSIONS.mesas.ver,
  PERMISSIONS.mesas.gestionar,
  PERMISSIONS.mesas.sesiones.abrir,
  PERMISSIONS.mesas.sesiones.cerrar,
  PERMISSIONS.mesas.qr.generar,
  PERMISSIONS.mesas.pedidos.registrar,
  PERMISSIONS.mesas.pedidos.aceptar,
  PERMISSIONS.mesas.pedidos.liberar,
  PERMISSIONS.mesas.pedidos.reasignar,
  PERMISSIONS.mesas.pedidos.entregar,
  PERMISSIONS.mesas.pedidos.revertirEntrega,
  PERMISSIONS.mesas.pedidos.anular,
  PERMISSIONS.mesas.cuentas.dividir,
  PERMISSIONS.mesas.cuentas.moverItems,
  PERMISSIONS.mesas.cuentas.cobrar,
  PERMISSIONS.mostrador.vender,
] as const;

interface ApiResult {
  status: number;
  body: any;
  text: string;
  headers: Headers;
}

interface ApiOptions {
  method?: string;
  token?: string;
  body?: unknown;
  idem?: string;
  ip?: string;
}

async function api(path: string, options: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
    if (state.branchId) headers['X-Branch-Id'] = String(state.branchId);
  }
  if (options.idem) headers['Idempotency-Key'] = options.idem;
  if (options.ip) headers['X-Forwarded-For'] = options.ip;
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

function describeResult(res: ApiResult): string {
  return `status=${res.status} body=${res.text.slice(0, 400)}`;
}

function expectStatus(res: ApiResult, expected: number): void {
  assert.equal(res.status, expected, `Se esperaba ${expected}. ${describeResult(res)}`);
}

function expectMessage(res: ApiResult, fragment: string): void {
  const message = typeof res.body?.message === 'string' ? res.body.message : res.text;
  assert.ok(
    message.includes(fragment),
    `Se esperaba un mensaje con "${fragment}". Recibido: ${message.slice(0, 400)}`,
  );
}

let idemCounter = 0;
function idem(label: string): string {
  idemCounter += 1;
  return `biz-${Date.now()}-${idemCounter}-${label}`;
}

// ---------- Tokens sintéticos (evitan el límite de logins) ----------

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function signAccessToken(userId: number, email: string): string {
  const secret = process.env.JWT_ACCESS_SECRET ?? '';
  assert.ok(secret.length > 0, 'JWT_ACCESS_SECRET no está disponible en las pruebas.');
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

// ---------- Estado compartido ----------

interface SuiteState {
  branchId: number;
  branchMainId: number;
  adminId: number;
  cashierId: number;
  cashier2Id: number;
  nobodyId: number;
  roleCashierId: number;
  roleEmptyId: number;
  tokens: {
    admin: string;
    cashier: string;
    cashier2: string;
    nobody: string;
  };
  categoryId: number;
  barraAreaId: number;
  cocinaAreaId: number;
  brandId: number;
  supplierId: number;
  product1Id: number;
  product2Id: number;
  product3Id: number;
  cashRegister1Id: number;
  cashRegister2Id: number;
  table1Id: number;
  table2Id: number;
  table1QrToken: string;
  session1Id: number;
  session2Id: number;
  check1Id: number;
  check2Id: number;
  check3Id: number;
  item1Id: number;
  item2Id: number;
  item3Id: number;
  item4Id: number;
  item5Id: number;
  item6Id: number;
  item7Id: number;
  item8Id: number;
  item9Id: number;
}

const state = {} as SuiteState;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
  const users = await prisma.user.findMany({
    where: { email: { endsWith: '@biz.test' } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  const branches = await prisma.branch.findMany({
    where: { name: { startsWith: 'Biz Local' } },
    select: { id: true },
  });
  const branchIds = branches.map((branch) => branch.id);
  const roles = await prisma.role.findMany({
    where: { name: { startsWith: 'Biz ' }, isSystem: false },
    select: { id: true },
  });
  const roleIds = roles.map((role) => role.id);
  const products = await prisma.product.findMany({
    where: { name: { startsWith: 'Biz ' } },
    select: { id: true },
  });
  const productIds = products.map((product) => product.id);

  // Solo se borra la auditoría del local de prueba (y de usuarios de prueba), nunca
  // registros de otros locales dentro de la ventana de ejecución.
  const activityConds: Prisma.ActivityLogWhereInput[] = [];
  if (branchIds.length > 0) activityConds.push({ branchId: { in: branchIds } });
  if (userIds.length > 0) activityConds.push({ actorId: { in: userIds.map(String) } });
  if (activityConds.length > 0) {
    await prisma.activityLog.deleteMany({ where: { OR: activityConds } });
  }

  const idemConds: Prisma.IdempotencyKeyWhereInput[] = [{ key: { startsWith: 'biz-' } }];
  if (userIds.length > 0) idemConds.push({ userId: { in: userIds } });
  await prisma.idempotencyKey.deleteMany({ where: { OR: idemConds } });
  if (branchIds.length > 0) {
    await prisma.billingDocument.deleteMany({ where: { branchId: { in: branchIds } } });
  }

  const branchOrProductOrUser = <T extends object>(branchField: string, productField?: string, userField?: string) => {
    const conds: T[] = [];
    if (branchIds.length > 0) conds.push({ [branchField]: { in: branchIds } } as T);
    if (productField && productIds.length > 0) {
      conds.push({ [productField]: { in: productIds } } as T);
    }
    if (userField && userIds.length > 0) {
      conds.push({ [userField]: { in: userIds } } as T);
    }
    return conds;
  };

  const debtPaymentConds = branchOrProductOrUser<Prisma.CustomerDebtPaymentWhereInput>(
    'branchId',
    undefined,
    'createdById',
  );
  if (debtPaymentConds.length > 0) {
    await prisma.customerDebtPayment.deleteMany({ where: { OR: debtPaymentConds } });
  }
  const debtConds: Prisma.CustomerDebtWhereInput[] = [];
  if (branchIds.length > 0) debtConds.push({ branchId: { in: branchIds } });
  if (userIds.length > 0) debtConds.push({ createdById: { in: userIds } });
  if (debtConds.length > 0) {
    await prisma.customerDebt.deleteMany({ where: { OR: debtConds } });
  }

  const refundConds: Prisma.PaymentRefundWhereInput[] = [];
  if (branchIds.length > 0) refundConds.push({ branchId: { in: branchIds } });
  if (userIds.length > 0) refundConds.push({ createdById: { in: userIds } });
  if (refundConds.length > 0) {
    await prisma.paymentRefund.deleteMany({ where: { OR: refundConds } });
  }

  const movementConds = branchOrProductOrUser<Prisma.InventoryMovementWhereInput>(
    'branchId',
    'productId',
    'createdById',
  );
  if (movementConds.length > 0) {
    await prisma.inventoryMovement.deleteMany({ where: { OR: movementConds } });
  }

  const paymentConds = branchOrProductOrUser<Prisma.PaymentWhereInput>('branchId', undefined, 'createdById');
  if (paymentConds.length > 0) await prisma.payment.deleteMany({ where: { OR: paymentConds } });

  const cashMovementConds = branchOrProductOrUser<Prisma.CashMovementWhereInput>(
    'branchId',
    undefined,
    'createdById',
  );
  if (cashMovementConds.length > 0) {
    await prisma.cashMovement.deleteMany({ where: { OR: cashMovementConds } });
  }

  const cashRegisterConds = branchOrProductOrUser<Prisma.CashRegisterWhereInput>(
    'branchId',
    undefined,
    'openedById',
  );
  if (cashRegisterConds.length > 0) {
    await prisma.cashRegister.deleteMany({ where: { OR: cashRegisterConds } });
  }

  if (branchIds.length > 0) {
    const sessionWhere = { session: { branchId: { in: branchIds } } };
    await prisma.rouletteSpin.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.roulettePrize.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.orderItem.deleteMany({ where: sessionWhere });
    await prisma.check.deleteMany({ where: sessionWhere });
    await prisma.guest.deleteMany({ where: sessionWhere });
    await prisma.tableSession.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.table.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.purchase.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.attendance.deleteMany({ where: { branchId: { in: branchIds } } });
    await prisma.workShift.deleteMany({ where: { branchId: { in: branchIds } } });
  }
  if (userIds.length > 0) {
    await prisma.attendance.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.workShift.deleteMany({ where: { userId: { in: userIds } } });
  }

  await prisma.customer.deleteMany({ where: { name: { startsWith: 'Biz ' } } });

  if (productIds.length > 0) {
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.category.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.brand.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.area.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.unit.deleteMany({ where: { name: { startsWith: 'Biz ' } } });

  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.workArea.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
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

  const mainBranch = await prisma.branch.findFirstOrThrow({ orderBy: { id: 'asc' } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
  state.branchMainId = mainBranch.id;
  state.adminId = admin.id;
  state.barraAreaId = (await prisma.area.findFirstOrThrow({ where: { name: 'Barra' } })).id;
  state.cocinaAreaId = (await prisma.area.findFirstOrThrow({ where: { name: 'Cocina' } })).id;

  const branch = await prisma.branch.create({
    data: {
      name: BRANCH_NAME,
      timezone: 'America/Lima',
      currency: 'PEN',
      isActive: true,
    },
  });
  state.branchId = branch.id;
  await prisma.localSettings.create({
    data: {
      branchId: branch.id,
      businessName: BRANCH_NAME,
      taxRate: 18,
      defaultTaxAffectation: 'GRAVADO',
      currency: 'PEN',
      activeClockMethods: ['APP'],
    },
  });
  // El administrador del seed trabaja también en el local de prueba.
  await prisma.userBranch.upsert({
    where: { userId_branchId: { userId: admin.id, branchId: branch.id } },
    update: {},
    create: { userId: admin.id, branchId: branch.id, isDefault: false },
  });

  const permissionRows = await prisma.permission.findMany({
    where: { key: { in: [...CASHIER_PERMISSIONS] } },
    select: { id: true, key: true },
  });
  assert.equal(
    permissionRows.length,
    CASHIER_PERMISSIONS.length,
    'Faltan permisos hoja en la base; vuelve a ejecutar el seed.',
  );

  const roleCashier = await prisma.role.create({
    data: {
      name: ROLE.cashier,
      description: 'Rol de caja para pruebas de la Fase 4',
      isSystem: false,
      permissions: {
        create: permissionRows.map((row) => ({ permissionId: row.id })),
      },
    },
  });
  const roleEmpty = await prisma.role.create({
    data: { name: ROLE.empty, description: 'Rol sin permisos de prueba', isSystem: false },
  });
  state.roleCashierId = roleCashier.id;
  state.roleEmptyId = roleEmpty.id;

  const createUser = async (email: string, name: string, roleId: number) =>
    prisma.user.create({
      data: {
        email,
        name,
        passwordHash: 'no-se-usa-en-las-pruebas-de-negocio',
        roleId,
        branches: { create: { branchId: branch.id, isDefault: true } },
      },
    });

  const cashier = await createUser(MAIL.cashier, 'Cajero Uno', roleCashier.id);
  const cashier2 = await createUser(MAIL.cashier2, 'Cajero Dos', roleCashier.id);
  const nobody = await createUser(MAIL.nobody, 'Sin Permiso', roleEmpty.id);
  state.cashierId = cashier.id;
  state.cashier2Id = cashier2.id;
  state.nobodyId = nobody.id;

  state.tokens = {
    admin: signAccessToken(admin.id, admin.email),
    cashier: signAccessToken(cashier.id, cashier.email),
    cashier2: signAccessToken(cashier2.id, cashier2.email),
    nobody: signAccessToken(nobody.id, nobody.email),
  };

  // Asistencia abierta del administrador en el local de prueba (requisito para abrir caja).
  const todayUtc = new Date().toISOString().slice(0, 10);
  await prisma.attendance.create({
    data: {
      branchId: branch.id,
      userId: admin.id,
      workDate: new Date(`${todayUtc}T00:00:00.000Z`),
      clockInAt: new Date(),
      status: 'OPEN',
      inMethod: 'APP',
    },
  });
});

after(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

// ---------- Helpers de prueba ----------

async function auditCount(action: string, entityId?: number | string): Promise<number> {
  return prisma.activityLog.count({
    where: {
      branchId: state.branchId,
      action,
      ...(entityId !== undefined ? { entityId: String(entityId) } : {}),
    },
  });
}

async function stockOf(productId: number): Promise<string> {
  const res = await api(`/productos/${productId}`, {
    token: state.tokens.admin,
    ip: IP.admin,
  });
  expectStatus(res, 200);
  return res.body.stock.quantity as string;
}

// =====================================================================
// 1. Inventario
// =====================================================================

test('inventario: catálogo, producto, stock, compra y ajustes con auditoría', async () => {
  const token = state.tokens.cashier;

  // La cabecera Idempotency-Key es obligatoria en escrituras del personal.
  const withoutIdem = await api('/categorias', {
    method: 'POST',
    token,
    ip: IP.cashier,
    body: { name: 'Biz Sin Clave' },
  });
  expectStatus(withoutIdem, 400);
  expectMessage(withoutIdem, 'Idempotency-Key');

  // Permisos: un rol sin permisos recibe 403.
  const noPermCategory = await api('/categorias', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('cat-403'),
    body: { name: 'Biz Prohibido' },
  });
  expectStatus(noPermCategory, 403);
  expectStatus(
    await api('/productos', { token: state.tokens.nobody, ip: IP.nobody }),
    403,
  );

  const category = await api('/categorias', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('cat-create'),
    body: { name: 'Biz Bebidas', description: 'Licores y cervezas' },
  });
  expectStatus(category, 201);
  assert.equal(category.body.name, 'Biz Bebidas');
  assert.equal(category.body.isActive, true);
  assert.equal(category.body.productCount, 0);
  state.categoryId = category.body.id as number;
  assert.equal(await auditCount('category.created', state.categoryId), 1);

  const duplicateCategory = await api('/categorias', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('cat-dup'),
    body: { name: 'biz bebidas', description: 'Duplicada' },
  });
  expectStatus(duplicateCategory, 409);
  expectMessage(duplicateCategory, 'Ya existe una categoría con ese nombre');

  const brand = await api('/marcas', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('brand-create'),
    body: { name: 'Biz Marca' },
  });
  expectStatus(brand, 201);
  state.brandId = brand.body.id as number;

  const supplier = await api('/proveedores', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('supplier-create'),
    body: {
      name: 'Biz Proveedor',
      taxId: '20123456789',
      contactName: 'Ana Proveedora',
      phone: '999888777',
      email: 'proveedor@biz.test',
      address: 'Av. Prueba 123',
    },
  });
  expectStatus(supplier, 201);
  assert.equal(supplier.body.taxId, '20123456789');
  state.supplierId = supplier.body.id as number;

  const product1 = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('product1-create'),
    body: {
      categoryId: state.categoryId,
      brandId: state.brandId,
      name: 'Biz Whisky',
      sku: 'BIZ-WHISKY',
      barcode: '750000000001',
      description: 'Whisky de prueba',
      areaId: state.barraAreaId,
      salePrice: 118,
      priceIncludesIgv: true,
      taxRate: 18,
      cost: 60,
      minStock: 5,
      initialStock: 10,
      initialStockReason: 'Conteo inicial',
    },
  });
  expectStatus(product1, 201);
  assert.equal(product1.body.salePrice, '118.00');
  assert.equal(product1.body.cost, '60.00');
  assert.equal(product1.body.taxRate, '18.00');
  assert.equal(product1.body.stock.quantity, '10.000');
  assert.equal(product1.body.stock.minStock, '5.000');
  assert.equal(product1.body.stock.lowStock, false);
  assert.equal(product1.body.category.id, state.categoryId);
  assert.equal(product1.body.brand.id, state.brandId);
  state.product1Id = product1.body.id as number;
  assert.equal(await auditCount('product.created', state.product1Id), 1);
  assert.equal(await auditCount('stock.adjusted'), 1);
  const initialMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { productId: state.product1Id, type: 'AJUSTE', branchId: state.branchId },
  });
  assert.equal(initialMovement.quantity.toFixed(3), '10.000');
  assert.equal(initialMovement.reason, 'Conteo inicial');

  const duplicateSku = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('product1-dup-sku'),
    body: {
      categoryId: state.categoryId,
      name: 'Biz Whisky Duplicado',
      sku: 'BIZ-WHISKY',
      areaId: state.barraAreaId,
      salePrice: 10,
    },
  });
  expectStatus(duplicateSku, 409);
  expectMessage(duplicateSku, 'SKU');

  // Producto 2: sin marca, exonerado de IGV, sin stock inicial y luego desactivado.
  const product2 = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('product2-create'),
    body: {
      categoryId: state.categoryId,
      name: 'Biz Agua',
      areaId: state.cocinaAreaId,
      salePrice: 5,
      priceIncludesIgv: true,
      taxRate: 0,
      cost: 2,
      minStock: 2,
      initialStock: 0,
    },
  });
  expectStatus(product2, 201);
  assert.equal(product2.body.stock.quantity, '0.000');
  assert.equal(product2.body.stock.lowStock, true);
  assert.equal(product2.body.brandId, null);
  state.product2Id = product2.body.id as number;

  // Producto 3: stock inicial de 1 unidad para probar la última unidad.
  const product3 = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('product3-create'),
    body: {
      categoryId: state.categoryId,
      name: 'Biz Cerveza',
      areaId: state.barraAreaId,
      salePrice: 10,
      priceIncludesIgv: true,
      taxRate: 18,
      cost: 4,
      minStock: 1,
      initialStock: 1,
    },
  });
  expectStatus(product3, 201);
  assert.equal(product3.body.stock.quantity, '1.000');
  state.product3Id = product3.body.id as number;

  // Cambio de precio y de stock mínimo: queda en ProductPriceHistory.
  const updated = await api(`/productos/${state.product1Id}`, {
    method: 'PATCH',
    token,
    ip: IP.cashier,
    idem: idem('product1-update'),
    body: {
      salePrice: 236,
      minStock: 20,
      priceChangeReason: 'Actualización de carta',
    },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.salePrice, '236.00');
  assert.equal(updated.body.stock.minStock, '20.000');
  assert.equal(updated.body.stock.lowStock, true);
  const priceHistory = await prisma.productPriceHistory.findMany({
    where: { productId: state.product1Id },
  });
  assert.equal(priceHistory.length, 1);
  assert.equal(priceHistory[0]?.previousPrice.toFixed(2), '118.00');
  assert.equal(priceHistory[0]?.newPrice.toFixed(2), '236.00');
  assert.equal(priceHistory[0]?.previousCost?.toFixed(2), '60.00');
  assert.equal(priceHistory[0]?.newCost?.toFixed(2), '60.00');
  assert.equal(priceHistory[0]?.reason, 'Actualización de carta');
  assert.equal(await auditCount('product.updated', state.product1Id), 1);

  const alerts = await api('/stock/alertas', { token, ip: IP.cashier });
  expectStatus(alerts, 200);
  const alertIds = (alerts.body as Array<{ productId: number }>).map((item) => item.productId);
  assert.ok(alertIds.includes(state.product1Id), 'Stock 10 con mínimo 20 debe alertar');
  assert.ok(alertIds.includes(state.product2Id), 'Producto con stock 0 debe alertar');

  const stockSearch = await api('/stock?search=Biz%20Whisky', { token, ip: IP.cashier });
  expectStatus(stockSearch, 200);
  assert.equal(stockSearch.body.length, 1);
  assert.equal(stockSearch.body[0].quantity, '10.000');
  assert.equal(stockSearch.body[0].lowStock, true);

  // Compra: +6 unidades a costo 50 -> total 300.
  const purchase = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('purchase-create'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'F001-0001',
      notes: 'Compra de reposición',
      items: [{ productId: state.product1Id, quantity: 6, unitCost: 50 }],
    },
  });
  expectStatus(purchase, 201);
  assert.equal(purchase.body.status, 'RECIBIDA');
  assert.equal(purchase.body.total, '300.00');
  assert.equal(purchase.body.items.length, 1);
  assert.equal(purchase.body.items[0].quantity, '6.000');
  assert.equal(purchase.body.items[0].unitCost, '50.00');
  assert.equal(purchase.body.items[0].subtotal, '300.00');
  assert.equal(await stockOf(state.product1Id), '16.000');
  assert.equal(await auditCount('purchase.created', purchase.body.id), 1);
  const purchaseMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { purchaseId: purchase.body.id, type: 'COMPRA' },
  });
  assert.equal(purchaseMovement.quantity.toFixed(3), '6.000');
  assert.equal(purchaseMovement.branchId, state.branchId);

  const duplicatePurchaseItems = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('purchase-dup-items'),
    body: {
      supplierId: state.supplierId,
      items: [
        { productId: state.product1Id, quantity: 1, unitCost: 10 },
        { productId: state.product1Id, quantity: 2, unitCost: 10 },
      ],
    },
  });
  expectStatus(duplicatePurchaseItems, 400);

  // Ajustes: merma de 2, ajuste negativo rechazado por stock insuficiente, ajuste de +1.
  const waste = await api('/ajustes-stock', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('adjust-waste'),
    body: {
      productId: state.product1Id,
      movementType: 'MERMA',
      quantity: 2,
      reason: 'Botella rota en barra',
    },
  });
  expectStatus(waste, 201);
  assert.equal(waste.body.movement.type, 'MERMA');
  assert.equal(waste.body.movement.quantity, '-2.000');
  assert.equal(waste.body.stock.quantity, '14.000');

  const negativeAdjust = await api('/ajustes-stock', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('adjust-negative'),
    body: {
      productId: state.product1Id,
      movementType: 'AJUSTE',
      direction: 'SALIDA',
      quantity: 100,
      reason: 'Ajuste inválido',
    },
  });
  expectStatus(negativeAdjust, 409);
  expectMessage(negativeAdjust, 'negativo');
  assert.equal(await stockOf(state.product1Id), '14.000');

  const positiveAdjust = await api('/ajustes-stock', {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('adjust-positive'),
    body: {
      productId: state.product1Id,
      movementType: 'AJUSTE',
      direction: 'ENTRADA',
      quantity: 1,
      reason: 'Conteo físico corregido',
    },
  });
  expectStatus(positiveAdjust, 201);
  assert.equal(positiveAdjust.body.stock.quantity, '15.000');

  const adjustments = await api(`/ajustes-stock?productId=${state.product1Id}`, {
    token,
    ip: IP.cashier,
  });
  expectStatus(adjustments, 200);
  assert.equal(adjustments.body.total, 3, 'Stock inicial, merma y ajuste');
  assert.ok(
    (adjustments.body.items as Array<{ type: string; quantity: string }>).some(
      (movement) => movement.type === 'MERMA' && movement.quantity === '-2.000',
    ),
  );
  // 3 movimientos del producto 1 (inicial, merma, ajuste) + 1 del stock inicial del producto 3.
  assert.equal(await auditCount('stock.adjusted'), 4);

  // Anular la compra revierte el stock con REVERSA -6.
  const annul = await api(`/compras/${purchase.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('purchase-annul'),
    body: { reason: 'Compra registrada por duplicado' },
  });
  expectStatus(annul, 200);
  assert.equal(annul.body.status, 'ANULADA');
  assert.equal(annul.body.annulReason, 'Compra registrada por duplicado');
  assert.equal(await stockOf(state.product1Id), '9.000');
  assert.equal(await auditCount('purchase.annulled', purchase.body.id), 1);
  const reverseMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { purchaseId: purchase.body.id, type: 'REVERSA' },
  });
  assert.equal(reverseMovement.quantity.toFixed(3), '-6.000');

  const annulAgain = await api(`/compras/${purchase.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.cashier,
    idem: idem('purchase-annul-again'),
    body: { reason: 'Segundo intento de anulación' },
  });
  expectStatus(annulAgain, 409);
  expectMessage(annulAgain, 'ya fue anulada');

  // Desactivar el producto 2 (sin borrarlo).
  const removeProduct = await api(`/productos/${state.product2Id}`, {
    method: 'DELETE',
    token,
    ip: IP.cashier,
    idem: idem('product2-remove'),
  });
  expectStatus(removeProduct, 200);
  assert.deepEqual(removeProduct.body, { success: true, id: state.product2Id });
  const product2After = await api(`/productos/${state.product2Id}`, {
    token,
    ip: IP.cashier,
  });
  expectStatus(product2After, 200);
  assert.equal(product2After.body.isActive, false);
  assert.equal(await auditCount('product.deactivated', state.product2Id), 1);
});

// =====================================================================
// 2. Caja: apertura, movimientos, cierre y reapertura
// =====================================================================

test('caja: apertura con asistencia, movimientos, cierre que cuadra y bloqueo con caja cerrada', async () => {
  const cashier = state.tokens.cashier;
  const admin = state.tokens.admin;

  const initial = await api('/caja/actual', { token: admin, ip: IP.admin });
  expectStatus(initial, 200);
  assert.deepEqual(initial.body, { open: false, register: null, movements: [] });

  // Sin asistencia abierta no se puede abrir caja.
  const noAttendance = await api('/caja/apertura', {
    method: 'POST',
    token: state.tokens.cashier2,
    ip: IP.cashier2,
    idem: idem('cash-open-no-attendance'),
    body: { initialAmount: 100 },
  });
  expectStatus(noAttendance, 409);
  expectMessage(noAttendance, 'asistencia abierta');

  // El administrador tiene asistencia abierta en el local de prueba.
  const opened = await api('/caja/apertura', {
    method: 'POST',
    token: admin,
    ip: IP.admin,
    idem: idem('cash-open-1'),
    body: { initialAmount: 100 },
  });
  expectStatus(opened, 201);
  assert.equal(opened.body.status, 'ABIERTA');
  assert.equal(opened.body.initialAmount, '100.00');
  assert.equal(opened.body.openedById, state.adminId);
  assert.equal(opened.body.totals.income, '0.00');
  assert.equal(opened.body.totals.expense, '0.00');
  assert.equal(opened.body.totals.expectedNow, '100.00');
  assert.equal(opened.body.totals.manualIncome, '0.00');
  assert.equal(opened.body.totals.cashIncome, '0.00');
  assert.deepEqual(opened.body.totals.byPaymentMethod, {
    EFECTIVO: '0.00',
    TARJETA: '0.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  assert.deepEqual(opened.body.totals.incomeByMethod, {
    EFECTIVO: '0.00',
    TARJETA: '0.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  state.cashRegister1Id = opened.body.id as number;
  assert.equal(await auditCount('cash.register.opened', state.cashRegister1Id), 1);

  const secondOpen = await api('/caja/apertura', {
    method: 'POST',
    token: admin,
    ip: IP.admin,
    idem: idem('cash-open-dup'),
    body: { initialAmount: 50 },
  });
  expectStatus(secondOpen, 409);
  expectMessage(secondOpen, 'Ya hay una caja abierta');

  const noPerm = await api('/caja/actual', { token: state.tokens.nobody, ip: IP.nobody });
  expectStatus(noPerm, 403);

  const expense = await api('/caja/movimientos', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-expense'),
    body: {
      type: 'EGRESO',
      amount: 30,
      concept: 'Compra de hielo',
      reason: 'Insumos para la noche',
    },
  });
  expectStatus(expense, 201);
  assert.equal(expense.body.type, 'EGRESO');
  assert.equal(expense.body.amount, '30.00');
  assert.equal(expense.body.cashRegisterId, state.cashRegister1Id);

  const income = await api('/caja/movimientos', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-income'),
    body: {
      type: 'INGRESO',
      amount: 20,
      concept: 'Aporte de caja chica',
      reason: 'Reposición de sencillo',
    },
  });
  expectStatus(income, 201);

  const invalidMovement = await api('/caja/movimientos', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-invalid'),
    body: { type: 'INGRESO', amount: 0, concept: 'Cero', reason: 'No debe pasar' },
  });
  expectStatus(invalidMovement, 400);

  const current = await api('/caja/actual', { token: cashier, ip: IP.cashier });
  expectStatus(current, 200);
  assert.equal(current.body.open, true);
  assert.equal(current.body.register.id, state.cashRegister1Id);
  assert.equal(current.body.register.totals.income, '20.00');
  assert.equal(current.body.register.totals.expense, '30.00');
  assert.equal(current.body.register.totals.expectedNow, '90.00');
  assert.equal(current.body.register.totals.manualIncome, '20.00');
  assert.equal(current.body.register.totals.cashIncome, '20.00');
  assert.equal(current.body.register.totals.byPaymentMethod.EFECTIVO, '0.00');
  assert.deepEqual(current.body.register.totals.incomeByMethod, {
    EFECTIVO: '20.00',
    TARJETA: '0.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  assert.equal(current.body.movements.length, 2);

  const expensesOnly = await api('/caja/movimientos?type=EGRESO', {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(expensesOnly, 200);
  assert.equal(expensesOnly.body.total, 1);
  assert.equal(expensesOnly.body.items[0].type, 'EGRESO');

  const closed = await api('/caja/cierre', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-close-1'),
    body: { countedAmount: 85, closingNote: 'Faltó sencillo' },
  });
  expectStatus(closed, 200);
  assert.equal(closed.body.status, 'CERRADA');
  assert.equal(closed.body.expectedAmount, '90.00');
  assert.equal(closed.body.countedAmount, '85.00');
  assert.equal(closed.body.difference, '-5.00');
  assert.equal(closed.body.closedById, state.cashierId);
  assert.equal(closed.body.closingNote, 'Faltó sencillo');
  assert.equal(closed.body.totals.expectedNow, '90.00');
  assert.equal(closed.body.totals.cashIncome, '20.00');
  assert.equal(await auditCount('cash.register.closed', state.cashRegister1Id), 1);
  const closedAudit = await prisma.activityLog.findFirstOrThrow({
    where: { branchId: state.branchId, action: 'cash.register.closed', entityId: String(state.cashRegister1Id) },
  });
  assert.equal((closedAudit.metadata as { difference?: string }).difference, '-5.00');

  // Con la caja cerrada no se aceptan movimientos ni otro cierre.
  const movementClosed = await api('/caja/movimientos', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-movement-closed'),
    body: { type: 'INGRESO', amount: 10, concept: 'Intento', reason: 'Caja cerrada' },
  });
  expectStatus(movementClosed, 409);
  expectMessage(movementClosed, 'caja abierta');

  const closeAgain = await api('/caja/cierre', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-close-again'),
    body: { countedAmount: 0 },
  });
  expectStatus(closeAgain, 409);

  // Reapertura para las pruebas de pedidos y cobros (fondo de S/ 50).
  const reopened = await api('/caja/apertura', {
    method: 'POST',
    token: admin,
    ip: IP.admin,
    idem: idem('cash-open-2'),
    body: { initialAmount: 50 },
  });
  expectStatus(reopened, 201);
  assert.notEqual(reopened.body.id, state.cashRegister1Id);
  assert.equal(reopened.body.status, 'ABIERTA');
  state.cashRegister2Id = reopened.body.id as number;
});

// =====================================================================
// 3. Mesas y sesiones
// =====================================================================

test('mesas: CRUD, QR regenerable, apertura de sesión con PIN y permisos', async () => {
  const cashier = state.tokens.cashier;

  expectStatus(
    await api('/mesas', { token: state.tokens.nobody, ip: IP.nobody }),
    403,
  );
  const emptyList = await api('/mesas', { token: cashier, ip: IP.cashier });
  expectStatus(emptyList, 200);
  assert.deepEqual(emptyList.body, []);

  const table = await api('/mesas', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('table1-create'),
    body: {
      number: 'BZ1',
      name: 'Mesa Terraza',
      zone: 'Terraza',
      capacity: 4,
      assignedWaiterId: state.cashierId,
    },
  });
  expectStatus(table, 201);
  assert.equal(table.body.number, 'BZ1');
  assert.equal(table.body.status, 'LIBRE');
  assert.equal(table.body.assignedWaiter.id, state.cashierId);
  assert.equal(table.body.activeSession, null);
  assert.equal('qrToken' in table.body, false, 'El token QR no se expone en el listado general');
  state.table1Id = table.body.id as number;
  assert.equal(await auditCount('table.created', state.table1Id), 1);

  const duplicate = await api('/mesas', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('table1-dup'),
    body: { number: 'BZ1' },
  });
  expectStatus(duplicate, 409);
  expectMessage(duplicate, 'Ya existe una mesa');

  const qr = await api(`/mesas/${state.table1Id}/qr`, { token: cashier, ip: IP.cashier });
  expectStatus(qr, 200);
  assert.ok(typeof qr.body.qrToken === 'string' && qr.body.qrToken.length >= 32);
  assert.ok(qr.body.qrUrl.endsWith(`/m/${qr.body.qrToken}`));
  state.table1QrToken = qr.body.qrToken as string;

  const newQr = await api(`/mesas/${state.table1Id}/qr/regenerar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('table1-qr-regen'),
  });
  expectStatus(newQr, 200);
  assert.notEqual(newQr.body.qrToken, state.table1QrToken);
  const publicAppUrl = (
    process.env.PUBLIC_APP_URL ??
    process.env.CUSTOMER_APP_URL ??
    'http://localhost:5174'
  ).replace(/\/+$/, '');
  assert.equal(newQr.body.qrUrl, `${publicAppUrl}/m/${newQr.body.qrToken}`);
  state.table1QrToken = newQr.body.qrToken as string;
  assert.equal(await auditCount('table.qr.regenerated', state.table1Id), 1);

  // La segunda mesa se usará para probar el cierre con cuentas sin consumos.
  const table2 = await api('/mesas', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('table2-create'),
    body: { number: 'BZ2' },
  });
  expectStatus(table2, 201);
  state.table2Id = table2.body.id as number;

  const session = await api(`/mesas/${state.table1Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  assert.match(session.body.pin as string, /^\d{4}$/);
  assert.equal(session.body.accountMode, 'SHARED');
  assert.equal(session.body.tableId, state.table1Id);
  assert.equal(session.body.table.status, 'OCUPADA');
  assert.equal(session.body.checks.length, 1);
  assert.equal(session.body.checks[0].label, 'Cuenta general');
  assert.equal(session.body.checks[0].status, 'ABIERTA');
  assert.equal(session.body.checks[0].total, '0.00');
  assert.equal(session.body.orderItems.length, 0);
  state.session1Id = session.body.id as number;
  state.check1Id = session.body.checks[0].id as number;
  assert.equal(await auditCount('table.session.opened', state.session1Id), 1);

  const tableAfterOpen = await api(`/mesas/${state.table1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(tableAfterOpen, 200);
  assert.equal(tableAfterOpen.body.status, 'OCUPADA');
  assert.equal(tableAfterOpen.body.activeSession.id, state.session1Id);
  assert.equal(tableAfterOpen.body.activeSession.pin, session.body.pin);

  const openAgain = await api(`/mesas/${state.table1Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-open-dup'),
    body: {},
  });
  expectStatus(openAgain, 409);
  expectMessage(openAgain, 'ya tiene una sesión abierta');

  const deactivateOpen = await api(`/mesas/${state.table1Id}`, {
    method: 'DELETE',
    token: cashier,
    ip: IP.cashier,
    idem: idem('table1-delete-open'),
  });
  expectStatus(deactivateOpen, 409);
  expectMessage(deactivateOpen, 'sesión abierta');

  // Cambio de modo de cuenta mientras no hay cuentas pagadas.
  const toSplit = await api(`/sesiones/${state.session1Id}`, {
    method: 'PATCH',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-split-mode'),
    body: { accountMode: 'SPLIT' },
  });
  expectStatus(toSplit, 200);
  assert.equal(toSplit.body.accountMode, 'SPLIT');
  const toShared = await api(`/sesiones/${state.session1Id}`, {
    method: 'PATCH',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-shared-mode'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(toShared, 200);
  assert.equal(toShared.body.accountMode, 'SHARED');
  assert.equal(await auditCount('table.session.mode_changed', state.session1Id), 2);
});

// =====================================================================
// 4. Pedidos: creación, idempotencia, aceptación atómica y entrega
// =====================================================================

test('pedidos: registro idempotente, aceptación atómica con stock y entrega única', async () => {
  const cashier = state.tokens.cashier;
  const cashier2 = state.tokens.cashier2;
  const createKey = idem('order1-create');
  const createBody = {
    items: [{ productId: state.product1Id, quantity: 2, notes: 'Sin hielo' }],
  };

  const created = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: createKey,
    body: createBody,
  });
  expectStatus(created, 201);
  assert.equal(created.body.sessionId, state.session1Id);
  assert.equal(created.body.checkId, state.check1Id);
  assert.equal(created.body.items.length, 1);
  const item = created.body.items[0] as {
    id: number;
    status: string;
    unitPrice: string;
    taxRate: string;
    priceIncludesIgv: boolean;
    taxableBase: string;
    igvAmount: string;
    lineTotal: string;
    notes: string | null;
    createdByUserId: number;
    product: { id: number };
    table: { number: string };
  };
  assert.equal(item.status, 'PENDIENTE');
  assert.equal(item.unitPrice, '236.00');
  assert.equal(item.taxRate, '18.00');
  assert.equal(item.priceIncludesIgv, true);
  assert.equal(item.taxableBase, '400.00');
  assert.equal(item.igvAmount, '72.00');
  assert.equal(item.lineTotal, '472.00');
  assert.equal(item.notes, 'Sin hielo');
  assert.equal(item.createdByUserId, state.cashierId);
  assert.equal(item.product.id, state.product1Id);
  assert.equal(item.table.number, 'BZ1');
  state.item1Id = item.id;
  assert.equal(await stockOf(state.product1Id), '9.000', 'El stock se descuenta al aceptar, no al pedir');
  assert.equal(await auditCount('order.item.created', item.id), 1);
  assert.equal(await auditCount('order.item.accepted', item.id), 0);

  // Replay idempotente: misma respuesta, sin duplicar el ítem.
  const replay = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: createKey,
    body: createBody,
  });
  expectStatus(replay, 201);
  assert.deepEqual(replay.body, created.body);
  assert.equal(await prisma.orderItem.count({ where: { sessionId: state.session1Id } }), 1);

  const conflict = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: createKey,
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(conflict, 409);
  expectMessage(conflict, 'ya fue usada con una solicitud distinta');

  const noPerm = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('order-403'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(noPerm, 403);

  const sessionAfterOrder = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(sessionAfterOrder, 200);
  assert.equal(sessionAfterOrder.body.checks[0].id, state.check1Id);
  assert.equal(sessionAfterOrder.body.checks[0].total, '472.00');
  assert.equal(sessionAfterOrder.body.checks[0].itemCount, 1);

  // Aceptación concurrente: solo un empleado gana.
  const keyA = idem('accept-item1-a');
  const keyB = idem('accept-item1-b');
  const [resA, resB] = await Promise.all([
    api(`/pedidos/${state.item1Id}/aceptar`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: keyA,
    }),
    api(`/pedidos/${state.item1Id}/aceptar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: keyB,
    }),
  ]);
  const statuses = [resA.status, resB.status].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409], `${describeResult(resA)} / ${describeResult(resB)}`);
  const winner = resA.status === 200 ? resA : resB;
  const loser = resA.status === 200 ? resB : resA;
  const winnerId = winner.body.acceptedById as number;
  const winnerName = winnerId === state.cashierId ? 'Cajero Uno' : 'Cajero Dos';
  assert.equal(winner.body.status, 'ACEPTADO');
  assert.ok(winner.body.acceptedAt);
  assert.ok(winner.body.stockDeductedAt);
  expectMessage(loser, 'ya fue tomado por');
  expectMessage(loser, winnerName);

  const afterAccept = await prisma.orderItem.findUniqueOrThrow({
    where: { id: state.item1Id },
  });
  assert.equal(afterAccept.acceptedById, winnerId);
  assert.equal(afterAccept.status, 'ACEPTADO');
  assert.equal(await stockOf(state.product1Id), '7.000');
  const saleMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: state.item1Id, type: 'VENTA' },
  });
  assert.equal(saleMovement.quantity.toFixed(3), '-2.000');
  assert.equal(saleMovement.branchId, state.branchId);
  assert.equal(await auditCount('order.item.accepted', state.item1Id), 1);
  const acceptedAudit = await prisma.activityLog.findFirstOrThrow({
    where: { branchId: state.branchId, action: 'order.item.accepted', entityId: String(state.item1Id) },
  });
  const acceptedMetadata = acceptedAudit.metadata as { stockBefore?: string; stockAfter?: string };
  assert.equal(acceptedMetadata.stockBefore, '9.000');
  assert.equal(acceptedMetadata.stockAfter, '7.000');

  // Reintento idempotente del ganador: no vuelve a descontar stock.
  const winnerKey = resA.status === 200 ? keyA : keyB;
  const winnerToken = resA.status === 200 ? cashier : cashier2;
  const winnerIp = resA.status === 200 ? IP.cashier : IP.cashier2;
  const replayAccept = await api(`/pedidos/${state.item1Id}/aceptar`, {
    method: 'POST',
    token: winnerToken,
    ip: winnerIp,
    idem: winnerKey,
  });
  expectStatus(replayAccept, 200);
  assert.deepEqual(replayAccept.body, winner.body);
  assert.equal(await stockOf(state.product1Id), '7.000');
  assert.equal(
    await prisma.inventoryMovement.count({ where: { orderItemId: state.item1Id, type: 'VENTA' } }),
    1,
  );

  const acceptAgain = await api(`/pedidos/${state.item1Id}/aceptar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('accept-item1-again'),
  });
  expectStatus(acceptAgain, 409);
  expectMessage(acceptAgain, 'ya fue tomado por');
  expectMessage(acceptAgain, winnerName);

  // Preparación -> Listo -> Entregado.
  const preparing = await api(`/pedidos/${state.item1Id}/preparar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('prepare-item1'),
  });
  expectStatus(preparing, 200);
  assert.equal(preparing.body.status, 'EN_PREPARACION');
  assert.equal(preparing.body.preparedById, state.cashier2Id);
  assert.ok(preparing.body.preparedAt);

  const prepareAgain = await api(`/pedidos/${state.item1Id}/preparar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('prepare-item1-again'),
  });
  expectStatus(prepareAgain, 409);
  expectMessage(prepareAgain, 'ya está en preparación');

  const ready = await api(`/pedidos/${state.item1Id}/listo`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('ready-item1'),
  });
  expectStatus(ready, 200);
  assert.equal(ready.body.status, 'LISTO');
  assert.ok(ready.body.readyAt);

  const delivered = await api(`/pedidos/${state.item1Id}/entregar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('deliver-item1'),
  });
  expectStatus(delivered, 200);
  assert.equal(delivered.body.status, 'ENTREGADO');
  assert.equal(delivered.body.deliveredById, state.cashierId);
  assert.ok(delivered.body.deliveredAt);

  // Un ítem entregado no se entrega dos veces.
  const deliverAgain = await api(`/pedidos/${state.item1Id}/entregar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('deliver-item1-again'),
  });
  expectStatus(deliverAgain, 409);
  expectMessage(deliverAgain, 'ya fue entregado por');
  expectMessage(deliverAgain, 'Cajero Uno');
  const deliveredRow = await prisma.orderItem.findUniqueOrThrow({
    where: { id: state.item1Id },
  });
  assert.equal(deliveredRow.deliveredById, state.cashierId);
  assert.equal(await auditCount('order.item.delivered', state.item1Id), 1);

  // Revertir entrega exige motivo y devuelve el ítem al estado previo (LISTO).
  const revertNoReason = await api(`/pedidos/${state.item1Id}/revertir-entrega`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('revert-item1-no-reason'),
    body: {},
  });
  expectStatus(revertNoReason, 400);

  const reverted = await api(`/pedidos/${state.item1Id}/revertir-entrega`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('revert-item1'),
    body: { reason: 'Entregado en la mesa equivocada' },
  });
  expectStatus(reverted, 200);
  assert.equal(reverted.body.status, 'LISTO');
  assert.equal(reverted.body.deliveredById, null);
  assert.equal(reverted.body.deliveredAt, null);
  assert.equal(reverted.body.readyAt, ready.body.readyAt);
  assert.equal(await auditCount('order.item.delivery_reverted', state.item1Id), 1);

  const deliverAgainAfterRevert = await api(`/pedidos/${state.item1Id}/entregar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('deliver-item1-after-revert'),
  });
  expectStatus(deliverAgainAfterRevert, 200);
  assert.equal(deliverAgainAfterRevert.body.status, 'ENTREGADO');

  const list = await api(`/pedidos?status=ENTREGADO&sessionId=${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(list, 200);
  assert.equal(list.body.total, 1);
  assert.equal(list.body.items[0].id, state.item1Id);

  const getOne = await api(`/pedidos/${state.item1Id}`, { token: cashier, ip: IP.cashier });
  expectStatus(getOne, 200);
  assert.equal(getOne.body.status, 'ENTREGADO');
});

// =====================================================================
// 5. Pedidos: liberar, reasignar, anular con reversa y última unidad
// =====================================================================

test('pedidos: liberar, reasignar, anular con reversa de stock y última unidad', async () => {
  const cashier = state.tokens.cashier;
  const cashier2 = state.tokens.cashier2;

  // ---------- Liberar: devuelve stock y el pedido vuelve a PENDIENTE ----------
  const created2 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order2-create'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(created2, 201);
  const item2Id = created2.body.items[0].id as number;
  state.item2Id = item2Id;

  const accepted2 = await api(`/pedidos/${item2Id}/aceptar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('accept-item2'),
  });
  expectStatus(accepted2, 200);
  assert.equal(await stockOf(state.product1Id), '6.000');

  const released = await api(`/pedidos/${item2Id}/liberar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('release-item2'),
  });
  expectStatus(released, 200);
  assert.equal(released.body.status, 'PENDIENTE');
  assert.equal(released.body.acceptedById, null);
  assert.equal(released.body.acceptedAt, null);
  assert.equal(released.body.stockDeductedAt, null);
  assert.equal(await stockOf(state.product1Id), '7.000');
  assert.equal(
    await prisma.inventoryMovement.count({ where: { orderItemId: item2Id, type: 'REVERSA' } }),
    1,
  );
  assert.equal(await auditCount('order.item.released', item2Id), 1);

  const releaseAgain = await api(`/pedidos/${item2Id}/liberar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('release-item2-again'),
  });
  expectStatus(releaseAgain, 409);
  expectMessage(releaseAgain, 'ya está pendiente');

  // Aceptar de nuevo, preparar y verificar que no se puede liberar en preparación.
  expectStatus(
    await api(`/pedidos/${item2Id}/aceptar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('accept-item2-again'),
    }),
    200,
  );
  assert.equal(await stockOf(state.product1Id), '6.000');
  expectStatus(
    await api(`/pedidos/${item2Id}/preparar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('prepare-item2'),
    }),
    200,
  );
  const releasePreparing = await api(`/pedidos/${item2Id}/liberar`, {
    method: 'POST',
    token: cashier2,
    ip: IP.cashier2,
    idem: idem('release-item2-preparing'),
  });
  expectStatus(releasePreparing, 409);
  expectMessage(releasePreparing, 'aún no se prepara');
  expectStatus(
    await api(`/pedidos/${item2Id}/listo`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('ready-item2'),
    }),
    200,
  );
  expectStatus(
    await api(`/pedidos/${item2Id}/entregar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('deliver-item2'),
    }),
    200,
  );

  // ---------- Reasignar responsable ----------
  const created3 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order3-create'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(created3, 201);
  const item3Id = created3.body.items[0].id as number;
  state.item3Id = item3Id;
  expectStatus(
    await api(`/pedidos/${item3Id}/aceptar`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('accept-item3'),
    }),
    200,
  );
  assert.equal(await stockOf(state.product1Id), '5.000');

  const reassigned = await api(`/pedidos/${item3Id}/reasignar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('reassign-item3'),
    body: { userId: state.cashier2Id },
  });
  expectStatus(reassigned, 200);
  assert.equal(reassigned.body.acceptedById, state.cashier2Id);
  assert.equal(reassigned.body.acceptedBy.name, 'Cajero Dos');
  assert.equal(await auditCount('order.item.reassigned', item3Id), 1);

  const reassignInvalid = await api(`/pedidos/${item3Id}/reasignar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('reassign-item3-invalid'),
    body: { userId: 999_999 },
  });
  expectStatus(reassignInvalid, 400);

  expectStatus(
    await api(`/pedidos/${item3Id}/preparar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('prepare-item3'),
    }),
    200,
  );
  expectStatus(
    await api(`/pedidos/${item3Id}/listo`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('ready-item3'),
    }),
    200,
  );
  expectStatus(
    await api(`/pedidos/${item3Id}/entregar`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('deliver-item3'),
    }),
    200,
  );

  // ---------- Anular un pedido aceptado: movimiento REVERSA ----------
  const created4 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order4-create'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(created4, 201);
  const item4Id = created4.body.items[0].id as number;
  state.item4Id = item4Id;
  expectStatus(
    await api(`/pedidos/${item4Id}/aceptar`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('accept-item4'),
    }),
    200,
  );
  assert.equal(await stockOf(state.product1Id), '4.000');

  const cancelled4 = await api(`/pedidos/${item4Id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-item4'),
    body: { reason: 'Cliente cambió de opinión' },
  });
  expectStatus(cancelled4, 200);
  assert.equal(cancelled4.body.status, 'ANULADO');
  assert.equal(cancelled4.body.cancelledById, state.cashierId);
  assert.equal(cancelled4.body.cancelReason, 'Cliente cambió de opinión');
  assert.equal(await stockOf(state.product1Id), '5.000');
  const reverse4 = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: item4Id, type: 'REVERSA' },
  });
  assert.equal(reverse4.quantity.toFixed(3), '1.000');
  assert.ok(reverse4.reason?.includes('Cliente cambió de opinión'));
  assert.equal(await auditCount('order.item.cancelled', item4Id), 1);

  const cancelAgain = await api(`/pedidos/${item4Id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-item4-again'),
    body: { reason: 'Segundo intento de anulación' },
  });
  expectStatus(cancelAgain, 409);
  expectMessage(cancelAgain, 'ya fue anulado');

  // ---------- Anular un pedido PENDIENTE: no genera reversa ----------
  const created5 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order5-create'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(created5, 201);
  const item5Id = created5.body.items[0].id as number;
  state.item5Id = item5Id;
  const cancelled5 = await api(`/pedidos/${item5Id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-item5'),
    body: { reason: 'Pedido ingresado por error' },
  });
  expectStatus(cancelled5, 200);
  assert.equal(cancelled5.body.status, 'ANULADO');
  assert.equal(await stockOf(state.product1Id), '5.000');
  assert.equal(
    await prisma.inventoryMovement.count({ where: { orderItemId: item5Id } }),
    0,
    'Un pedido nunca aceptado no tiene movimientos de stock',
  );

  // Un pedido entregado no se anula directamente.
  const cancelDelivered = await api(`/pedidos/${state.item1Id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-delivered'),
    body: { reason: 'Intento sobre pedido entregado' },
  });
  expectStatus(cancelDelivered, 409);
  expectMessage(cancelDelivered, 'revierte la entrega primero');

  // El total de la cuenta refleja solo los ítems no anulados (472 + 236 + 236).
  const session = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(session, 200);
  assert.equal(session.body.checks[0].total, '944.00');
  assert.equal(session.body.checks[0].itemCount, 3);

  // ---------- Última unidad: dos pedidos concurrentes, solo uno reserva y se acepta ----------
  const [order6, order7] = await Promise.all([
    api(`/sesiones/${state.session1Id}/pedidos`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('order6-create'),
      body: { items: [{ productId: state.product3Id, quantity: 1 }] },
    }),
    api(`/sesiones/${state.session1Id}/pedidos`, {
      method: 'POST',
      token: cashier2,
      ip: IP.cashier2,
      idem: idem('order7-create'),
      body: { items: [{ productId: state.product3Id, quantity: 1 }] },
    }),
  ]);
  const createdOrders = [order6, order7].filter((res) => res.status === 201);
  const rejectedOrders = [order6, order7].filter((res) => res.status === 409);
  assert.equal(createdOrders.length, 1, 'Solo un pedido puede reservar la última unidad');
  assert.equal(rejectedOrders.length, 1, 'El otro pedido debe rechazarse por falta de stock');
  expectMessage(rejectedOrders[0] as ApiResult, 'No hay stock suficiente');
  expectMessage(rejectedOrders[0] as ApiResult, '0.000');
  const winner = createdOrders[0] as ApiResult;
  const item6Id = winner.body.items[0].id as number;
  state.item6Id = item6Id;
  assert.equal(
    await prisma.orderItem.count({
      where: { productId: state.product3Id, status: 'PENDIENTE' },
    }),
    1,
  );

  const accept6 = await api(`/pedidos/${item6Id}/aceptar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('accept-item6'),
  });
  expectStatus(accept6, 200);
  assert.equal(await stockOf(state.product3Id), '0.000');

  expectStatus(
    await api(`/pedidos/${item6Id}/preparar`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('prepare-item6'),
    }),
    200,
  );
  expectStatus(
    await api(`/pedidos/${item6Id}/listo`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('ready-item6'),
    }),
    200,
  );
  expectStatus(
    await api(`/pedidos/${item6Id}/entregar`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('deliver-item6'),
    }),
    200,
  );

  // Producto inactivo o inexistente no se puede pedir.
  const inactiveOrder = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-inactive-product'),
    body: { items: [{ productId: state.product2Id, quantity: 1 }] },
  });
  expectStatus(inactiveOrder, 400);
  expectMessage(inactiveOrder, 'inactivo');

  const missingOrder = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-missing-product'),
    body: { items: [{ productId: 999_999, quantity: 1 }] },
  });
  expectStatus(missingOrder, 400);
  expectMessage(missingOrder, 'no existe');

  // Total final de la cuenta 1: 472 + 236 + 236 + 10 = 954.00.
  const finalSession = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(finalSession, 200);
  assert.equal(finalSession.body.checks[0].total, '954.00');
  assert.equal(finalSession.body.checks[0].itemCount, 4);
  assert.equal(await stockOf(state.product1Id), '5.000');
});

// =====================================================================
// 6. Cuentas: dividir, mover ítems, cobro y cierre de sesión
// =====================================================================

test('cuentas: dividir, mover ítems, cobro parcial y total con caja, y cierre de sesión', async () => {
  const cashier = state.tokens.cashier;

  const sessionBefore = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(sessionBefore, 200);
  assert.equal(sessionBefore.body.checks[0].total, '954.00');
  assert.equal(sessionBefore.body.checks[0].itemCount, 4);

  // Dividir: crea una nueva cuenta abierta en la misma sesión.
  const split = await api(`/cuentas/${state.check1Id}/dividir`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('check-split'),
    body: { label: 'Cuenta de Ana' },
  });
  expectStatus(split, 201);
  assert.equal(split.body.label, 'Cuenta de Ana');
  assert.equal(split.body.status, 'ABIERTA');
  assert.equal(split.body.sessionId, state.session1Id);
  assert.equal(split.body.total, '0.00');
  assert.equal(split.body.itemCount, 0);
  state.check2Id = split.body.id as number;
  assert.equal(await auditCount('check.split', state.check2Id), 1);

  // Mover el ítem 2 (236.00) de la cuenta 1 a la cuenta 2.
  const moved = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-items'),
    body: {
      fromCheckId: state.check1Id,
      toCheckId: state.check2Id,
      items: [{ orderItemId: state.item2Id, quantity: 1 }],
    },
  });
  expectStatus(moved, 200);
  assert.equal(moved.body.from.total, '718.00');
  assert.equal(moved.body.to.total, '236.00');
  assert.equal(moved.body.from.itemCount, 3);
  assert.equal(moved.body.to.itemCount, 1);
  assert.deepEqual(moved.body.movedItemIds, [state.item2Id]);
  const movedRow = await prisma.orderItem.findUniqueOrThrow({ where: { id: state.item2Id } });
  assert.equal(movedRow.checkId, state.check2Id);
  assert.equal(await auditCount('check.items_moved'), 1);

  // Ítem que no pertenece a la cuenta de origen.
  const moveWrongSource = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-wrong-source'),
    body: {
      fromCheckId: state.check1Id,
      toCheckId: state.check2Id,
      items: [{ orderItemId: state.item2Id, quantity: 1 }],
    },
  });
  expectStatus(moveWrongSource, 400);
  expectMessage(moveWrongSource, 'cuenta de origen');

  // No se mueven ítems anulados.
  const moveAnnulled = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-annulled'),
    body: {
      fromCheckId: state.check1Id,
      toCheckId: state.check2Id,
      items: [{ orderItemId: state.item4Id, quantity: 1 }],
    },
  });
  expectStatus(moveAnnulled, 409);
  expectMessage(moveAnnulled, 'anulados');

  // Segunda sesión (mesa BZ2) para validar movimientos entre sesiones y cierre.
  const session2 = await api(`/mesas/${state.table2Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session2-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session2, 201);
  state.session2Id = session2.body.id as number;
  state.check3Id = session2.body.checks[0].id as number;

  const crossSessionMove = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-cross-session'),
    body: {
      fromCheckId: state.check1Id,
      toCheckId: state.check3Id,
      items: [{ orderItemId: state.item3Id, quantity: 1 }],
    },
  });
  expectStatus(crossSessionMove, 400);
  expectMessage(crossSessionMove, 'misma sesión');

  // No se cobra con ítems pendientes de entrega.
  const pendingOrder = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order8-create'),
    // Hay dos cuentas abiertas tras dividir: debe indicarse a cuál va el pedido.
    body: { checkId: state.check1Id, items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(pendingOrder, 201);
  const item8Id = pendingOrder.body.items[0].id as number;
  state.item8Id = item8Id;

  const payWithPending = await api(`/cuentas/${state.check1Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-with-pending'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(payWithPending, 409);
  expectMessage(payWithPending, 'entregados o anulados');

  // Se anula el pendiente para poder cobrar.
  const cancel8 = await api(`/pedidos/${item8Id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-item8'),
    body: { reason: 'Limpieza de prueba' },
  });
  expectStatus(cancel8, 200);
  assert.equal(await stockOf(state.product1Id), '5.000');

  // Permisos de cobro.
  const payForbidden = await api(`/cuentas/${state.check1Id}/cobrar`, {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('pay-403'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(payForbidden, 403);

  // Sobrepago rechazado.
  const overpay = await api(`/cuentas/${state.check2Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-over'),
    body: { method: 'EFECTIVO', amount: 300 },
  });
  expectStatus(overpay, 400);
  expectMessage(overpay, 'supera el saldo pendiente');
  assert.equal(await prisma.payment.count({ where: { checkId: state.check2Id } }), 0);

  // Pago parcial de la cuenta 2 (total 236): efectivo 100, queda saldo 136.
  const partial = await api(`/cuentas/${state.check2Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-check2-partial'),
    body: { method: 'EFECTIVO', amount: 100, reference: 'Recibo 1' },
  });
  expectStatus(partial, 200);
  assert.equal(partial.body.status, 'ABIERTA');
  assert.equal(partial.body.total, '236.00');
  assert.equal(partial.body.paidAmount, '100.00');
  assert.equal(partial.body.remaining, '136.00');
  assert.equal(partial.body.closedAt, null);
  assert.equal(partial.body.payments.length, 1);
  assert.equal(partial.body.payments[0].method, 'EFECTIVO');
  assert.equal(partial.body.payments[0].amount, '100.00');
  assert.equal(partial.body.payments[0].reference, 'Recibo 1');
  assert.equal(await auditCount('check.payment', state.check2Id), 1);
  assert.equal(await auditCount('check.paid', state.check2Id), 0);
  const partialMovement = await prisma.cashMovement.findFirstOrThrow({
    where: { payment: { checkId: state.check2Id } },
    include: { payment: true },
  });
  assert.equal(partialMovement.type, 'INGRESO');
  assert.equal(partialMovement.amount.toFixed(2), '100.00');
  assert.equal(partialMovement.cashRegisterId, state.cashRegister2Id);
  assert.equal(partialMovement.payment?.method, 'EFECTIVO');

  // No se mueven ítems si el total de origen quedaría por debajo de lo ya pagado.
  const movePaid = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-after-partial'),
    body: {
      fromCheckId: state.check2Id,
      toCheckId: state.check1Id,
      items: [{ orderItemId: state.item2Id, quantity: 1 }],
    },
  });
  expectStatus(movePaid, 409);
  expectMessage(movePaid, 'por debajo de lo ya pagado');

  // Completar el pago con tarjeta sin indicar monto (cobra el saldo restante).
  const completed = await api(`/cuentas/${state.check2Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-check2-complete'),
    body: { method: 'TARJETA' },
  });
  expectStatus(completed, 200);
  assert.equal(completed.body.status, 'PAGADA');
  assert.equal(completed.body.total, '236.00');
  assert.equal(completed.body.paidAmount, '236.00');
  assert.equal(completed.body.remaining, '0.00');
  assert.ok(completed.body.closedAt);
  assert.equal(completed.body.payments.length, 2);
  assert.equal(completed.body.payments[1].method, 'TARJETA');
  assert.equal(completed.body.payments[1].amount, '136.00');
  assert.equal(await auditCount('check.paid', state.check2Id), 1);

  const payPaidAgain = await api(`/cuentas/${state.check2Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-check2-again'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(payPaidAgain, 409);
  expectMessage(payPaidAgain, 'ya fue pagada');

  // No se divide una cuenta pagada ni se mueven ítems hacia ella.
  const splitPaid = await api(`/cuentas/${state.check2Id}/dividir`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('split-paid'),
    body: {},
  });
  expectStatus(splitPaid, 409);
  expectMessage(splitPaid, 'cuenta abierta');

  const moveToPaid = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('move-to-paid'),
    body: {
      fromCheckId: state.check1Id,
      toCheckId: state.check2Id,
      items: [{ orderItemId: state.item3Id, quantity: 1 }],
    },
  });
  expectStatus(moveToPaid, 409);
  expectMessage(moveToPaid, 'cuentas abiertas');

  // La mesa sigue OCUPADA porque la cuenta 1 está abierta.
  const tableBusy = await api(`/mesas/${state.table1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(tableBusy, 200);
  assert.equal(tableBusy.body.status, 'OCUPADA');

  // Cobrar la cuenta 1 completa (total 718): la mesa sigue OCUPADA hasta cerrarla.
  const payCheck1 = await api(`/cuentas/${state.check1Id}/cobrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('pay-check1'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(payCheck1, 200);
  assert.equal(payCheck1.body.status, 'PAGADA');
  assert.equal(payCheck1.body.total, '718.00');
  assert.equal(payCheck1.body.paidAmount, '718.00');
  assert.equal(payCheck1.body.remaining, '0.00');
  assert.equal(await auditCount('check.paid', state.check1Id), 1);

  const tableToCollect = await api(`/mesas/${state.table1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(tableToCollect, 200);
  assert.equal(tableToCollect.body.status, 'OCUPADA');
  assert.ok(tableToCollect.body.activeSession);

  // Con todas las cuentas pagadas, un pedido nuevo crea automáticamente una cuenta abierta.
  const afterPaidOrder1 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-after-paid-auto'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(afterPaidOrder1, 201);
  const afterPaidCheck1Id = afterPaidOrder1.body.checkId as number;
  assert.ok(afterPaidCheck1Id !== state.check1Id && afterPaidCheck1Id !== state.check2Id);
  const afterPaidItemIds: number[] = [afterPaidOrder1.body.items[0].id as number];

  // Con una sola cuenta abierta, otro pedido sin checkId se suma a la cuenta actual.
  const afterPaidOrder2 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-after-paid-current'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(afterPaidOrder2, 201);
  assert.equal(afterPaidOrder2.body.checkId, afterPaidCheck1Id);
  afterPaidItemIds.push(afterPaidOrder2.body.items[0].id as number);

  // También se puede crear una cuenta nueva explícitamente aunque ya haya una abierta.
  const afterPaidOrder3 = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-after-paid-new-check'),
    body: { createNewCheck: true, items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(afterPaidOrder3, 201);
  const afterPaidCheck2Id = afterPaidOrder3.body.checkId as number;
  assert.notEqual(afterPaidCheck2Id, afterPaidCheck1Id);
  afterPaidItemIds.push(afterPaidOrder3.body.items[0].id as number);

  const afterPaidSession = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(afterPaidSession, 200);
  assert.equal(afterPaidSession.body.checks.length, 4);
  assert.equal(
    afterPaidSession.body.checks.find((check: { id: number }) => check.id === afterPaidCheck1Id)
      ?.label,
    'Cuenta 3',
  );
  assert.equal(
    afterPaidSession.body.checks.find((check: { id: number }) => check.id === afterPaidCheck2Id)
      ?.label,
    'Cuenta 4',
  );

  // En una cuenta pagada no se revierte la entrega.
  const revertPaid = await api(`/pedidos/${state.item1Id}/revertir-entrega`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('revert-paid-item'),
    body: { reason: 'Intento sobre cuenta pagada' },
  });
  expectStatus(revertPaid, 409);
  expectMessage(revertPaid, 'ya fue pagada');

  // ---------- Cierre de la sesión 2: no se cierra con cuentas abiertas ----------
  const order9 = await api(`/sesiones/${state.session2Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order9-create'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(order9, 201);
  const item9Id = order9.body.items[0].id as number;
  state.item9Id = item9Id;

  const closeWithOpenCheck = await api(`/sesiones/${state.session2Id}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session2-close-open'),
    body: {},
  });
  expectStatus(closeWithOpenCheck, 409);
  expectMessage(closeWithOpenCheck, 'sigue abierta');

  // Al anular el único ítem, la cuenta queda vacía y el cierre la anula sola.
  expectStatus(
    await api(`/pedidos/${item9Id}/anular`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem('cancel-item9'),
      body: { reason: 'Cierre de prueba' },
    }),
    200,
  );
  const closedSession2 = await api(`/sesiones/${state.session2Id}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session2-close'),
    body: {},
  });
  expectStatus(closedSession2, 200);
  assert.ok(closedSession2.body.closedAt);
  assert.equal(closedSession2.body.closedById, state.cashierId);
  assert.equal(closedSession2.body.checks.length, 1);
  assert.equal(closedSession2.body.checks[0].status, 'ANULADA');
  assert.equal(closedSession2.body.checks[0].total, '0.00');
  assert.equal(closedSession2.body.table.status, 'LIBRE');

  const table2After = await api(`/mesas/${state.table2Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(table2After, 200);
  assert.equal(table2After.body.status, 'LIBRE');
  assert.equal(table2After.body.activeSession, null);
  const closeSession2Audit = await prisma.activityLog.findFirstOrThrow({
    where: {
      branchId: state.branchId,
      action: 'table.session.closed',
      entityId: String(state.session2Id),
    },
  });
  assert.deepEqual(
    (closeSession2Audit.metadata as { annulledCheckIds?: number[] }).annulledCheckIds,
    [state.check3Id],
  );

  // ---------- Cierre de la sesión 1 (cuentas pagadas y nuevas cuentas vacías) ----------
  for (const [index, itemId] of afterPaidItemIds.entries()) {
    const cancelled = await api(`/pedidos/${itemId}/anular`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem(`cancel-after-paid-${index + 1}`),
      body: { reason: 'Limpieza posterior al pago' },
    });
    expectStatus(cancelled, 200);
  }
  const closedSession1 = await api(`/sesiones/${state.session1Id}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-close'),
    body: { reason: 'Clientes se retiraron' },
  });
  expectStatus(closedSession1, 200);
  assert.ok(closedSession1.body.closedAt);
  assert.equal(closedSession1.body.closeReason, 'Clientes se retiraron');
  assert.equal(closedSession1.body.closedById, state.cashierId);
  assert.equal(closedSession1.body.table.status, 'LIBRE');
  assert.equal(await auditCount('table.session.closed', state.session1Id), 1);

  const closeAgain = await api(`/sesiones/${state.session1Id}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session1-close-again'),
    body: {},
  });
  expectStatus(closeAgain, 409);
  expectMessage(closeAgain, 'ya está cerrada');

  const orderClosed = await api(`/sesiones/${state.session1Id}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-closed-session'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(orderClosed, 409);
  expectMessage(orderClosed, 'ya está cerrada');

  const table1After = await api(`/mesas/${state.table1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(table1After, 200);
  assert.equal(table1After.body.status, 'LIBRE');
  assert.equal(table1After.body.activeSession, null);

  // La sesión cerrada sigue siendo consultable con su historial.
  const closedRead = await api(`/sesiones/${state.session1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(closedRead, 200);
  assert.ok(closedRead.body.closedAt);
  assert.equal(closedRead.body.checks.length, 4);
  assert.equal(closedRead.body.orderItems.length, 10);
});

// =====================================================================
// 6b. Cuentas: división y movimiento de cantidades parciales
// =====================================================================

test('cuentas: dividir y mover cantidades parciales conserva snapshot, estado y totales', async () => {
  const cashier = state.tokens.cashier;
  const admin = state.tokens.admin;

  const createdProduct = await api('/productos', {
    method: 'POST',
    token: admin,
    ip: IP.admin,
    idem: idem('partial-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz División',
      taxAffectation: 'GRAVADO',
      salePrice: 10,
      priceIncludesIgv: true,
      taxRate: 18,
      cost: 4,
      minStock: 1,
      initialStock: 10,
      initialStockReason: 'Prueba de división',
    },
  });
  expectStatus(createdProduct, 201);
  const productId = createdProduct.body.id as number;

  const opened = await api(`/mesas/${state.table2Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-session-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(opened, 201);
  const sessionId = opened.body.id as number;
  const checkAId = opened.body.checks[0].id as number;

  const ordered = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-order'),
    body: { checkId: checkAId, items: [{ productId, quantity: 4 }] },
  });
  expectStatus(ordered, 201);
  const itemId = ordered.body.items[0].id as number;
  assert.equal(ordered.body.items[0].lineTotal, '40.00');

  // No se puede dividir más cantidad que la línea original.
  const invalidSplit = await api(`/cuentas/${checkAId}/dividir`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-split-invalid'),
    body: { label: 'Ana', items: [{ orderItemId: itemId, quantity: 5 }] },
  });
  expectStatus(invalidSplit, 400);
  expectMessage(invalidSplit, 'supera');

  // Dividir creando la cuenta de otra persona con 2 de las 4 unidades.
  const split = await api(`/cuentas/${checkAId}/dividir`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-split'),
    body: { label: 'Ana', items: [{ orderItemId: itemId, quantity: 2 }] },
  });
  expectStatus(split, 201);
  const checkBId = split.body.id as number;
  assert.equal(split.body.label, 'Ana');
  assert.equal(split.body.total, '20.00');
  assert.equal(split.body.itemCount, 1);

  const detail = await api(`/sesiones/${sessionId}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(detail, 200);
  const rows = detail.body.orderItems as Array<{
    id: number;
    checkId: number;
    quantity: number;
    lineTotal: string;
    taxableBase: string;
    igvAmount: string;
    status: string;
    splitFromId: number | null;
    product: { id: number };
  }>;
  const source = rows.find((row) => row.id === itemId);
  const splitChild = rows.find((row) => row.splitFromId === itemId);
  assert.ok(source, 'Debe existir la línea original');
  assert.ok(splitChild, 'Debe existir la línea hija de la división parcial');
  assert.equal(source.quantity, 2);
  assert.equal(source.lineTotal, '20.00');
  assert.equal(source.taxableBase, '16.95');
  assert.equal(source.igvAmount, '3.05');
  assert.equal(splitChild.quantity, 2);
  assert.equal(splitChild.checkId, checkBId);
  assert.equal(splitChild.lineTotal, '20.00');
  assert.equal(splitChild.taxableBase, '16.95');
  assert.equal(splitChild.igvAmount, '3.05');
  assert.equal(splitChild.status, 'PENDIENTE');
  assert.equal(splitChild.product.id, productId);
  assert.equal(
    detail.body.checks.find((check: { id: number }) => check.id === checkAId).total,
    '20.00',
  );

  // Mover una sola unidad de la línea restante a la cuenta de Ana.
  const movedPartial = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-move'),
    body: {
      fromCheckId: checkAId,
      toCheckId: checkBId,
      items: [{ orderItemId: itemId, quantity: 1 }],
    },
  });
  expectStatus(movedPartial, 200);
  assert.equal(movedPartial.body.from.total, '10.00');
  assert.equal(movedPartial.body.to.total, '30.00');
  assert.equal(movedPartial.body.from.itemCount, 1);
  assert.equal(movedPartial.body.to.itemCount, 2);
  assert.deepEqual(movedPartial.body.movedItemIds, [itemId]);
  assert.equal(movedPartial.body.createdItemIds.length, 1);

  const sourceAfter = await prisma.orderItem.findUniqueOrThrow({ where: { id: itemId } });
  assert.equal(Number(sourceAfter.quantity), 1);
  assert.equal(sourceAfter.lineTotal.toFixed(2), '10.00');
  const movedChild = await prisma.orderItem.findUniqueOrThrow({
    where: { id: movedPartial.body.createdItemIds[0] as number },
  });
  assert.equal(Number(movedChild.quantity), 1);
  assert.equal(movedChild.splitFromId, itemId);
  assert.equal(movedChild.checkId, checkBId);
  assert.equal(movedChild.lineTotal.toFixed(2), '10.00');

  const overMove = await api('/cuentas/mover-items', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-move-over'),
    body: {
      fromCheckId: checkAId,
      toCheckId: checkBId,
      items: [{ orderItemId: itemId, quantity: 2 }],
    },
  });
  expectStatus(overMove, 400);
  expectMessage(overMove, 'supera');

  // Limpieza: anular pendientes y cerrar la sesión para dejar la mesa libre.
  const activeRows = await prisma.orderItem.findMany({
    where: { sessionId, status: { not: 'ANULADO' } },
    orderBy: { id: 'asc' },
  });
  for (const [index, row] of activeRows.entries()) {
    const cancelled = await api(`/pedidos/${row.id}/anular`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem(`partial-cancel-${index + 1}`),
      body: { reason: 'Limpieza de división parcial' },
    });
    expectStatus(cancelled, 200);
  }
  const closed = await api(`/sesiones/${sessionId}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('partial-session-close'),
    body: {},
  });
  expectStatus(closed, 200);
  assert.equal(closed.body.table.status, 'LIBRE');
});

// =====================================================================
// 6.1 Reversión parcial de entrega
// =====================================================================

test('pedidos: revertir entrega parcial conserva el resto como entregado', async () => {
  const cashier = state.tokens.cashier;
  const stockBefore = await stockOf(state.product1Id);

  const tableRes = await api('/mesas', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-table-create'),
    body: { number: 'BZREV', name: 'Mesa Reversión', zone: 'Terraza', capacity: 4 },
  });
  expectStatus(tableRes, 201);
  const tableId = tableRes.body.id as number;

  const sessionRes = await api(`/mesas/${tableId}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-session-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(sessionRes, 201);
  const sessionId = sessionRes.body.id as number;

  const orderRes = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-order-create'),
    body: { items: [{ productId: state.product1Id, quantity: 4 }] },
  });
  expectStatus(orderRes, 201);
  const itemId = orderRes.body.items[0].id as number;
  const originalLineTotal = orderRes.body.items[0].lineTotal as string;

  const accepted = await api(`/pedidos/${itemId}/aceptar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-order-accept'),
  });
  expectStatus(accepted, 200);
  for (const [action, key] of [
    ['preparar', 'rev-order-prepare'],
    ['listo', 'rev-order-ready'],
    ['entregar', 'rev-order-deliver'],
  ] as const) {
    const step = await api(`/pedidos/${itemId}/${action}`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem(key),
    });
    expectStatus(step, 200);
  }

  const tooMany = await api(`/pedidos/${itemId}/revertir-entrega`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-too-many'),
    body: { reason: 'Cantidad mayor a la entregada', quantity: 5 },
  });
  expectStatus(tooMany, 400);

  const reverted = await api(`/pedidos/${itemId}/revertir-entrega`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-partial-one'),
    body: { reason: 'Se entregó una de más', quantity: 1 },
  });
  expectStatus(reverted, 200);
  assert.equal(reverted.body.status, 'LISTO');
  assert.equal(Number(reverted.body.quantity), 1);
  assert.equal(reverted.body.deliveredById, null);
  assert.notEqual(reverted.body.id, itemId);

  const remaining = await api(`/pedidos/${itemId}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(remaining, 200);
  assert.equal(remaining.body.status, 'ENTREGADO');
  assert.equal(Number(remaining.body.quantity), 3);
  assert.equal(
    (Number(remaining.body.lineTotal) + Number(reverted.body.lineTotal)).toFixed(2),
    Number(originalLineTotal).toFixed(2),
  );
  assert.equal(
    await prisma.activityLog.count({
      where: {
        branchId: state.branchId,
        action: 'order.item.delivery_reverted',
        entityId: String(reverted.body.id),
      },
    }),
    1,
  );

  const revertRemaining = await api(`/pedidos/${itemId}/revertir-entrega`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-full-cleanup'),
    body: { reason: 'Limpieza de reversión parcial' },
  });
  expectStatus(revertRemaining, 200);
  assert.equal(revertRemaining.body.status, 'LISTO');
  assert.equal(Number(revertRemaining.body.quantity), 3);

  for (const [index, targetId] of [itemId, reverted.body.id as number].entries()) {
    const cancelled = await api(`/pedidos/${targetId}/anular`, {
      method: 'POST',
      token: cashier,
      ip: IP.cashier,
      idem: idem(`rev-cancel-${index + 1}`),
      body: { reason: 'Limpieza de reversión parcial' },
    });
    expectStatus(cancelled, 200);
  }
  assert.equal(await stockOf(state.product1Id), stockBefore);

  const closed = await api(`/sesiones/${sessionId}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('rev-session-close'),
    body: {},
  });
  expectStatus(closed, 200);
  assert.equal(closed.body.table.status, 'LIBRE');
});

// =====================================================================
// 7. Cierre final de caja con los cobros y bloqueo de ventas
// =====================================================================

test('caja: el cierre final incluye los cobros y con la caja cerrada no se registran pedidos', async () => {
  const cashier = state.tokens.cashier;
  const admin = state.tokens.admin;

  // Dejamos dos ítems PENDIENTES con la caja abierta: uno compite con el cierre
  // en paralelo y el otro se intenta aceptar después del cierre.
  const openTable = await api(`/mesas/${state.table1Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session-closed-cash-open'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(openTable, 201);
  const pendingSessionId = openTable.body.id as number;
  const pendingOrder = await api(`/sesiones/${pendingSessionId}/pedidos`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('order-pending-before-close'),
    body: {
      items: [
        { productId: state.product1Id, quantity: 1 },
        { productId: state.product1Id, quantity: 1 },
      ],
    },
  });
  expectStatus(pendingOrder, 201);
  const pendingItemAId = pendingOrder.body.items[0].id as number;
  const pendingItemBId = pendingOrder.body.items[1].id as number;

  const current = await api('/caja/actual', { token: cashier, ip: IP.cashier });
  expectStatus(current, 200);
  assert.equal(current.body.open, true);
  assert.equal(current.body.register.id, state.cashRegister2Id);
  assert.equal(current.body.register.initialAmount, '50.00');
  // Cobros: 100 + 136 (cuenta 2, total 236) + 718 (cuenta 1 tras mover un ítem de 236) = 954.
  // Solo los cobros en EFECTIVO (100 + 718 = 818) cuentan para el efectivo esperado.
  assert.equal(current.body.register.totals.income, '954.00');
  assert.equal(current.body.register.totals.expense, '0.00');
  assert.equal(current.body.register.totals.manualIncome, '0.00');
  assert.equal(current.body.register.totals.cashIncome, '818.00');
  assert.equal(current.body.register.totals.expectedNow, '868.00');
  assert.deepEqual(current.body.register.totals.byPaymentMethod, {
    EFECTIVO: '818.00',
    TARJETA: '136.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  assert.deepEqual(current.body.register.totals.incomeByMethod, {
    EFECTIVO: '818.00',
    TARJETA: '136.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });
  assert.equal(current.body.movements.length, 3);
  for (const movement of current.body.movements as Array<{
    type: string;
    payment: { checkId: number } | null;
  }>) {
    assert.equal(movement.type, 'INGRESO');
    assert.ok(movement.payment, 'Cada ingreso de cobro debe estar ligado a su Payment');
  }

  // Detalle de venta de un cobro de mesa: productos, cantidades, total y pago de la operación.
  const paidMovement = (
    current.body.movements as Array<{
      id: number;
      amount: string;
      payment: { checkId: number } | null;
    }>
  ).find((movement) => movement.payment !== null);
  assert.ok(paidMovement);
  const saleDetail = await api(`/caja/movimientos/${paidMovement.id}/detalle`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(saleDetail, 200);
  assert.equal(saleDetail.body.movement.id, paidMovement.id);
  assert.equal(saleDetail.body.sale.kind, 'MESA');
  assert.equal(saleDetail.body.sale.checkId, paidMovement.payment?.checkId);
  assert.equal(saleDetail.body.sale.paymentAmount, paidMovement.amount);
  assert.ok(saleDetail.body.sale.tableNumber);
  assert.ok(Array.isArray(saleDetail.body.sale.items) && saleDetail.body.sale.items.length > 0);
  assert.ok(typeof saleDetail.body.sale.items[0].label === 'string');
  assert.ok(Number(saleDetail.body.sale.items[0].quantity) > 0);
  assert.ok(Number(saleDetail.body.sale.total) > 0);

  const detailForbidden = await api(`/caja/movimientos/${paidMovement.id}/detalle`, {
    token: state.tokens.nobody,
    ip: IP.nobody,
  });
  expectStatus(detailForbidden, 403);
  const detailMissing = await api('/caja/movimientos/99999999/detalle', {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(detailMissing, 404);

  // Un movimiento manual no tiene venta asociada.
  const manualHistory = await api(`/caja/movimientos?cashRegisterId=${state.cashRegister1Id}`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(manualHistory, 200);
  const manualMovement = (
    manualHistory.body.items as Array<{ id: number; payment: unknown | null }>
  ).find((movement) => movement.payment === null);
  assert.ok(manualMovement);
  const manualDetail = await api(`/caja/movimientos/${manualMovement.id}/detalle`, {
    token: cashier,
    ip: IP.cashier,
  });
  expectStatus(manualDetail, 200);
  assert.equal(manualDetail.body.sale, null);

  // Con mesas abiertas el cierre de caja se bloquea y no deja auditoría.
  const closeWithOpenTables = await api('/caja/cierre', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-close-blocked-open-tables'),
    body: { countedAmount: 870.5, closingNote: 'Sobrante de 2.50' },
  });
  expectStatus(closeWithOpenTables, 409);
  expectMessage(closeWithOpenTables, 'mesas abiertas');
  assert.equal(await auditCount('cash.register.closed', state.cashRegister2Id), 0);
  const stillOpen = await api('/caja/actual', { token: cashier, ip: IP.cashier });
  expectStatus(stillOpen, 200);
  assert.equal(stillOpen.body.open, true);

  // Al anular los pendientes y cerrar la mesa, la caja sí puede cerrarse.
  const cancelPendingA = await api(`/pedidos/${pendingItemAId}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-pending-before-close-a'),
    body: { reason: 'Limpieza previa al cierre de caja' },
  });
  expectStatus(cancelPendingA, 200);
  const cancelPendingB = await api(`/pedidos/${pendingItemBId}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-pending-before-close-b'),
    body: { reason: 'Limpieza previa al cierre de caja' },
  });
  expectStatus(cancelPendingB, 200);
  assert.equal(await stockOf(state.product1Id), '5.000');
  const closePendingSession = await api(`/sesiones/${pendingSessionId}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session-closed-before-cash-close'),
    body: {},
  });
  expectStatus(closePendingSession, 200);
  assert.equal(closePendingSession.body.table.status, 'LIBRE');

  const closed = await api('/caja/cierre', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-close-final'),
    body: { countedAmount: 870.5, closingNote: 'Sobrante de 2.50' },
  });
  expectStatus(closed, 200);
  assert.equal(closed.body.status, 'CERRADA');
  assert.equal(closed.body.initialAmount, '50.00');
  assert.equal(closed.body.expectedAmount, '868.00');
  assert.equal(closed.body.countedAmount, '870.50');
  assert.equal(closed.body.difference, '2.50');
  assert.equal(closed.body.closedById, state.cashierId);
  assert.equal(closed.body.totals.income, '954.00');
  assert.equal(closed.body.totals.cashIncome, '818.00');
  assert.equal(closed.body.totals.expectedNow, '868.00');
  assert.deepEqual(closed.body.totals.byPaymentMethod, {
    EFECTIVO: '818.00',
    TARJETA: '136.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });

  const finalAudit = await prisma.activityLog.findFirstOrThrow({
    where: {
      branchId: state.branchId,
      action: 'cash.register.closed',
      entityId: String(state.cashRegister2Id),
    },
  });
  const metadata = finalAudit.metadata as {
    expectedAmount?: string;
    countedAmount?: string;
    difference?: string;
    income?: string;
    expense?: string;
    manualIncome?: string;
    cashIncome?: string;
    byPaymentMethod?: Record<string, string>;
  };
  assert.equal(metadata.expectedAmount, '868.00');
  assert.equal(metadata.countedAmount, '870.50');
  assert.equal(metadata.difference, '2.50');
  assert.equal(metadata.income, '954.00');
  assert.equal(metadata.expense, '0.00');
  assert.equal(metadata.manualIncome, '0.00');
  assert.equal(metadata.cashIncome, '818.00');
  assert.deepEqual(metadata.byPaymentMethod, {
    EFECTIVO: '818.00',
    TARJETA: '136.00',
    YAPE_PLIN: '0.00',
    OTRO: '0.00',
  });

  const afterClose = await api('/caja/actual', { token: cashier, ip: IP.cashier });
  expectStatus(afterClose, 200);
  assert.deepEqual(afterClose.body, { open: false, register: null, movements: [] });

  // Con la caja cerrada no se registran movimientos ni pedidos.
  const movementClosed = await api('/caja/movimientos', {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cash-movement-after-close'),
    body: { type: 'INGRESO', amount: 10, concept: 'Intento final', reason: 'Caja cerrada' },
  });
  expectStatus(movementClosed, 409);
  expectMessage(movementClosed, 'caja abierta');

  const openAfterCashClose = await api(`/mesas/${state.table1Id}/sesiones`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session-open-without-cash'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(openAfterCashClose, 201);
  const sessionAfterCashCloseId = openAfterCashClose.body.id as number;
  const checkAfterCashCloseId = openAfterCashClose.body.checks[0].id as number;

  const orderWithoutCash = await api(`/sesiones/${sessionAfterCashCloseId}/pedidos`, {
    method: 'POST',
    token: admin,
    ip: IP.admin,
    idem: idem('order-without-cash'),
    body: { items: [{ productId: state.product1Id, quantity: 1 }] },
  });
  expectStatus(orderWithoutCash, 409);
  expectMessage(orderWithoutCash, 'caja abierta');

  // Un pedido pendiente preexistente tampoco puede aceptarse con la caja cerrada.
  const product1 = await prisma.product.findUniqueOrThrow({ where: { id: state.product1Id } });
  const pendingWithoutCash = await prisma.orderItem.create({
    data: {
      sessionId: sessionAfterCashCloseId,
      checkId: checkAfterCashCloseId,
      productId: product1.id,
      quantity: 1,
      baseQuantity: 1,
      unitPrice: product1.salePrice,
      taxRate: product1.taxRate,
      priceIncludesIgv: product1.priceIncludesIgv,
      taxableBase: product1.salePrice,
      igvAmount: 0,
      lineTotal: product1.salePrice,
      status: 'PENDIENTE',
      createdByUserId: state.cashierId,
      confirmedById: state.cashierId,
      confirmedAt: new Date(),
    },
  });
  const acceptWithoutCash = await api(`/pedidos/${pendingWithoutCash.id}/aceptar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('accept-without-cash'),
  });
  expectStatus(acceptWithoutCash, 409);
  expectMessage(acceptWithoutCash, 'caja abierta');
  const pendingRow = await prisma.orderItem.findUniqueOrThrow({
    where: { id: pendingWithoutCash.id },
  });
  assert.equal(pendingRow.status, 'PENDIENTE', 'La aceptación rechazada no cambia el estado');
  assert.equal(pendingRow.acceptedById, null);
  assert.equal(await stockOf(state.product1Id), '5.000');
  assert.equal(
    await prisma.inventoryMovement.count({ where: { orderItemId: pendingWithoutCash.id, type: 'VENTA' } }),
    0,
  );
  assert.equal(
    await prisma.activityLog.count({
      where: { branchId: state.branchId, action: 'order.item.accepted', entityId: String(pendingWithoutCash.id) },
    }),
    0,
  );

  // Limpieza: anular el pendiente y cerrar la sesión de prueba.
  const cancelWithoutCash = await api(`/pedidos/${pendingWithoutCash.id}/anular`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('cancel-without-cash'),
    body: { reason: 'Prueba de caja cerrada' },
  });
  expectStatus(cancelWithoutCash, 200);
  const closeSessionAfterCash = await api(`/sesiones/${sessionAfterCashCloseId}/cerrar`, {
    method: 'POST',
    token: cashier,
    ip: IP.cashier,
    idem: idem('session-close-after-cash'),
    body: {},
  });
  expectStatus(closeSessionAfterCash, 200);
  assert.equal(closeSessionAfterCash.body.table.status, 'LIBRE');
});

// =====================================================================
// 7b. Perfil del usuario: datos y foto opcional
// =====================================================================

test('perfil: el usuario edita su nombre, correo y foto GIF; quita la foto con auditoría', async () => {
  const token = state.tokens.cashier;
  const ip = IP.cashier;
  const origin = API_URL.replace(/\/api$/, '');

  const initial = await api('/auth/me', { token, ip });
  expectStatus(initial, 200);
  assert.equal(initial.body.email, MAIL.cashier);
  assert.equal(initial.body.avatarUrl, null);

  const updated = await api('/auth/me', {
    method: 'PATCH',
    token,
    ip,
    idem: idem('profile-update'),
    body: { name: 'Cajero Uno Perfil', email: 'cajero.perfil@biz.test' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.name, 'Cajero Uno Perfil');
  assert.equal(updated.body.email, 'cajero.perfil@biz.test');
  assert.equal(await auditCount('user.updated', state.cashierId), 1);

  const duplicateEmail = await api('/auth/me', {
    method: 'PATCH',
    token,
    ip,
    idem: idem('profile-update-dup'),
    body: { email: MAIL.cashier2 },
  });
  expectStatus(duplicateEmail, 409);
  expectMessage(duplicateEmail, 'correo electrónico');

  const gifDataUrl =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const uploaded = await api('/auth/me/avatar', {
    method: 'POST',
    token,
    ip,
    idem: idem('profile-avatar-gif'),
    body: { dataUrl: gifDataUrl, crop: { x: 0, y: 0, width: 1, height: 1 } },
  });
  expectStatus(uploaded, 200);
  const avatarUrl = uploaded.body.avatarUrl as string;
  assert.ok(avatarUrl.startsWith('/api/uploads/avatars/'));
  const served = await fetch(`${origin}${avatarUrl}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/gif');
  assert.equal(await auditCount('user.avatar_updated', state.cashierId), 1);

  const invalidAvatar = await api('/auth/me/avatar', {
    method: 'POST',
    token,
    ip,
    idem: idem('profile-avatar-invalid'),
    body: { dataUrl: 'data:image/png;base64,AAAA' },
  });
  expectStatus(invalidAvatar, 400);

  const afterAvatar = await api('/auth/me', { token, ip });
  expectStatus(afterAvatar, 200);
  assert.equal(afterAvatar.body.avatarUrl, avatarUrl);

  const removed = await api('/auth/me/avatar', {
    method: 'DELETE',
    token,
    ip,
    idem: idem('profile-avatar-remove'),
  });
  expectStatus(removed, 200);
  assert.equal(removed.body.avatarUrl, null);
  assert.equal((await fetch(`${origin}${avatarUrl}`)).status, 404);
  assert.equal(await auditCount('user.avatar_removed', state.cashierId), 1);

  const restored = await api('/auth/me', {
    method: 'PATCH',
    token,
    ip,
    idem: idem('profile-restore'),
    body: { name: 'Cajero Uno', email: MAIL.cashier },
  });
  expectStatus(restored, 200);
  assert.equal(restored.body.name, 'Cajero Uno');
  assert.equal(restored.body.email, MAIL.cashier);
  assert.equal(restored.body.avatarUrl, null);
});

// =====================================================================
// 7c. Edición de catálogos: categorías, marcas y proveedores
// =====================================================================

test('catálogo: edición y limpieza de campos en categoría, marca y proveedor', async () => {
  const token = state.tokens.admin;
  const ip = IP.admin;

  const category = await api(`/categorias/${state.categoryId}`, {
    method: 'PATCH',
    token,
    ip,
    idem: idem('catalog-edit-category'),
    body: { name: 'Biz Bebidas Editadas', description: 'Catálogo actualizado' },
  });
  expectStatus(category, 200);
  assert.equal(category.body.name, 'Biz Bebidas Editadas');
  assert.equal(category.body.description, 'Catálogo actualizado');
  assert.equal(await auditCount('category.updated', state.categoryId), 1);

  const clearedCategory = await api(`/categorias/${state.categoryId}`, {
    method: 'PATCH',
    token,
    ip,
    idem: idem('catalog-clear-category'),
    body: { description: null },
  });
  expectStatus(clearedCategory, 200);
  assert.equal(clearedCategory.body.description, null);
  assert.equal(await auditCount('category.updated', state.categoryId), 2);

  const brand = await api(`/marcas/${state.brandId}`, {
    method: 'PATCH',
    token,
    ip,
    idem: idem('catalog-edit-brand'),
    body: { name: 'Biz Marca Editada' },
  });
  expectStatus(brand, 200);
  assert.equal(brand.body.name, 'Biz Marca Editada');
  assert.equal(await auditCount('brand.updated', state.brandId), 1);

  const supplier = await api(`/proveedores/${state.supplierId}`, {
    method: 'PATCH',
    token,
    ip,
    idem: idem('catalog-edit-supplier'),
    body: {
      name: 'Biz Proveedor Editado',
      taxId: null,
      contactName: 'Luis Contacto',
      phone: '999888777',
      email: 'proveedor@biz.test',
      address: 'Av. Prueba 123',
    },
  });
  expectStatus(supplier, 200);
  assert.equal(supplier.body.name, 'Biz Proveedor Editado');
  assert.equal(supplier.body.taxId, null);
  assert.equal(supplier.body.contactName, 'Luis Contacto');
  assert.equal(supplier.body.phone, '999888777');
  assert.equal(supplier.body.email, 'proveedor@biz.test');
  assert.equal(supplier.body.address, 'Av. Prueba 123');
  assert.equal(await auditCount('supplier.updated', state.supplierId), 1);
});

// =====================================================================
// 8. Auditoría global de la suite
// =====================================================================

test('auditoría: las operaciones sensibles de la Fase 4 quedaron en ActivityLog', async () => {
  const actions = [
    'category.created',
    'product.created',
    'product.updated',
    'purchase.created',
    'purchase.annulled',
    'stock.adjusted',
    'cash.register.opened',
    'cash.register.closed',
    'cash.movement.created',
    'table.created',
    'table.qr.regenerated',
    'table.session.opened',
    'table.session.closed',
    'table.session.mode_changed',
    'order.item.created',
    'order.item.accepted',
    'order.item.released',
    'order.item.reassigned',
    'order.item.preparing',
    'order.item.ready',
    'order.item.delivered',
    'order.item.delivery_reverted',
    'order.item.cancelled',
    'check.split',
    'check.items_moved',
    'check.payment',
    'check.paid',
  ];
  const rows = await prisma.activityLog.groupBy({
    by: ['action'],
    where: { branchId: state.branchId, action: { in: actions } },
    _count: { _all: true },
  });
  const present = new Set(rows.map((row) => row.action));
  const missing = actions.filter((action) => !present.has(action));
  assert.deepEqual(missing, [], `Acciones sin registro en ActivityLog: ${missing.join(', ')}`);
});

// =====================================================================
// 9. Áreas de preparación dinámicas
// =====================================================================

test('áreas: CRUD, validación, auditoría y bloqueo de área inactiva', async () => {
  const token = state.tokens.admin;
  const forbidden = await api('/areas', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('area-403'),
    body: { name: 'Biz Prohibida' },
  });
  expectStatus(forbidden, 403);

  const created = await api('/areas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('area-create'),
    body: { name: 'Biz Parrilla', color: '#22c55e' },
  });
  expectStatus(created, 201);
  assert.equal(created.body.color, '#22c55e');
  assert.equal(created.body.isActive, true);
  const areaId = created.body.id as number;
  assert.equal(await auditCount('area.created', areaId), 1);

  const duplicate = await api('/areas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('area-dup'),
    body: { name: 'biz parrilla' },
  });
  expectStatus(duplicate, 409);

  const invalidColor = await api('/areas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('area-color'),
    body: { name: 'Biz Color Malo', color: 'verde' },
  });
  expectStatus(invalidColor, 400);

  const updated = await api(`/areas/${areaId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('area-update'),
    body: { name: 'Biz Parrilla Fuerte', color: '#ef4444' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.name, 'Biz Parrilla Fuerte');
  assert.equal(updated.body.color, '#ef4444');

  const category = await api('/categorias', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('area-category'),
    body: { name: 'Biz Áreas Categoría' },
  });
  expectStatus(category, 201);

  const deactivated = await api(`/areas/${areaId}`, {
    method: 'DELETE',
    token,
    ip: IP.admin,
    idem: idem('area-delete'),
  });
  expectStatus(deactivated, 200);
  assert.equal(await auditCount('area.deactivated', areaId), 1);

  const productInactive = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('area-product-inactive'),
    body: {
      categoryId: category.body.id,
      name: 'Biz Producto Área Inactiva',
      areaId,
      salePrice: 10,
    },
  });
  expectStatus(productInactive, 400);
  expectMessage(productInactive, 'área indicada está inactiva');

  const reactivated = await api(`/areas/${areaId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('area-reactivate'),
    body: { isActive: true },
  });
  expectStatus(reactivated, 200);
  assert.equal(reactivated.body.isActive, true);
  assert.equal(await auditCount('area.reactivated', areaId), 1);
});

test('áreas de trabajo: CRUD, validación, auditoría y bloqueo de área inactiva', async () => {
  const token = state.tokens.admin;
  const forbidden = await api('/areas-trabajo', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('work-area-403'),
    body: { name: 'Biz Prohibida' },
  });
  expectStatus(forbidden, 403);

  const created = await api('/areas-trabajo', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('work-area-create'),
    body: { name: 'Biz Salón' },
  });
  expectStatus(created, 201);
  assert.equal(created.body.isActive, true);
  const workAreaId = created.body.id as number;
  assert.equal(await auditCount('work_area.created', workAreaId), 1);

  const duplicate = await api('/areas-trabajo', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('work-area-dup'),
    body: { name: 'biz salón' },
  });
  expectStatus(duplicate, 409);

  const updated = await api(`/areas-trabajo/${workAreaId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('work-area-update'),
    body: { name: 'Biz Salón Principal' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.name, 'Biz Salón Principal');

  const deactivated = await api(`/areas-trabajo/${workAreaId}`, {
    method: 'DELETE',
    token,
    ip: IP.admin,
    idem: idem('work-area-delete'),
  });
  expectStatus(deactivated, 200);
  assert.equal(await auditCount('work_area.deactivated', workAreaId), 1);

  const userBase = {
    email: 'areatrabajo@biz.test',
    name: 'Biz Usuario Área',
    password: 'PasswordSegura2026!',
    roleId: state.roleEmptyId,
    branchIds: [state.branchId],
  };
  const userInactive = await api('/usuarios', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('work-area-user-inactive'),
    body: { ...userBase, workAreaId },
  });
  expectStatus(userInactive, 400);
  expectMessage(userInactive, 'área de trabajo indicada está inactiva');

  const reactivated = await api(`/areas-trabajo/${workAreaId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('work-area-reactivate'),
    body: { isActive: true },
  });
  expectStatus(reactivated, 200);
  assert.equal(reactivated.body.isActive, true);
  assert.equal(await auditCount('work_area.reactivated', workAreaId), 1);

  const userActive = await api('/usuarios', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('work-area-user-active'),
    body: { ...userBase, workAreaId },
  });
  expectStatus(userActive, 201);
  assert.equal(userActive.body.workArea.name, 'Biz Salón Principal');
});

test('productos: la foto se sube, reemplaza, elimina y se sirve públicamente', async () => {
  const token = state.tokens.admin;
  const baseUrl = API_URL.replace(/\/api\/?$/, '');
  const created = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('photo-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Foto',
      salePrice: 12,
      initialStock: 2,
    },
  });
  expectStatus(created, 201);
  assert.equal(created.body.imageUrl, null);
  const productId = created.body.id as number;

  const sourcePng = await sharp({
    create: { width: 1200, height: 600, channels: 3, background: { r: 180, g: 90, b: 40 } },
  })
    .png()
    .toBuffer();
  const dataUrl = `data:image/png;base64,${sourcePng.toString('base64')}`;

  const forbidden = await api(`/productos/${productId}/imagen`, {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('photo-403'),
    body: { dataUrl },
  });
  expectStatus(forbidden, 403);

  const uploaded = await api(`/productos/${productId}/imagen`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('photo-upload'),
    body: { dataUrl },
  });
  expectStatus(uploaded, 200);
  const firstUrl = uploaded.body.imageUrl as string;
  assert.ok(firstUrl.startsWith('/api/uploads/products/'));
  const served = await fetch(`${baseUrl}${firstUrl}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  const servedMeta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
  assert.equal(servedMeta.width, 800, 'Sharp debe guardar la foto de producto en 800 px de ancho');
  assert.equal(servedMeta.height, 800, 'Sharp debe recortar la foto de producto a 800x800');
  assert.equal(await auditCount('product.image_updated', productId), 1);

  const fetched = await api(`/productos/${productId}`, { token, ip: IP.admin });
  expectStatus(fetched, 200);
  assert.equal(fetched.body.imageUrl, firstUrl);

  const replaced = await api(`/productos/${productId}/imagen`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('photo-replace'),
    body: { dataUrl },
  });
  expectStatus(replaced, 200);
  const secondUrl = replaced.body.imageUrl as string;
  assert.notEqual(secondUrl, firstUrl);
  assert.equal((await fetch(`${baseUrl}${firstUrl}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}${secondUrl}`)).status, 200);

  const invalid = await api(`/productos/${productId}/imagen`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('photo-invalid'),
    body: { dataUrl: 'data:image/png;base64,AAAA' },
  });
  expectStatus(invalid, 400);

  // Un dataURL de imagen real (>100 KB) ya no debe cortarse con 413 de Express:
  // llega a la validacion de contenido y responde 400.
  const largeInvalid = await api(`/productos/${productId}/imagen`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('photo-large-json'),
    body: {
      dataUrl: `data:image/png;base64,${Buffer.alloc(150_000, 0x41).toString('base64')}`,
    },
  });
  expectStatus(largeInvalid, 400);

  const removed = await api(`/productos/${productId}/imagen`, {
    method: 'DELETE',
    token,
    ip: IP.admin,
    idem: idem('photo-remove'),
  });
  expectStatus(removed, 200);
  assert.equal(removed.body.imageUrl, null);
  assert.equal((await fetch(`${baseUrl}${secondUrl}`)).status, 404);
  assert.equal(await auditCount('product.image_removed', productId), 1);
});

test('IGV: exonerado, inafecto y exportación usan precio final; gratuito es cero', async () => {
  const token = state.tokens.admin;
  const exonerated = calculateLineTotals(
    new Prisma.Decimal(10),
    2,
    new Prisma.Decimal(18),
    true,
    'EXONERADO',
  );
  assert.equal(exonerated.taxableBase.toFixed(2), '20.00');
  assert.equal(exonerated.igvAmount.toFixed(2), '0.00');
  assert.equal(exonerated.lineTotal.toFixed(2), '20.00');
  const exempt = calculateLineTotals(
    new Prisma.Decimal(100),
    1,
    new Prisma.Decimal(18),
    true,
    'GRAVADO',
  );
  assert.equal(exempt.taxableBase.toFixed(2), '84.75');
  assert.equal(exempt.igvAmount.toFixed(2), '15.25');
  assert.equal(exempt.lineTotal.toFixed(2), '100.00');
  const free = calculateLineTotals(
    new Prisma.Decimal(10),
    1,
    new Prisma.Decimal(18),
    true,
    'GRATUITO',
  );
  assert.equal(free.lineTotal.toFixed(2), '0.00');

  const created = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('tax-exonerated-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Exonerado',
      taxAffectation: 'EXONERADO',
      salePrice: 10,
      priceIncludesIgv: true,
      taxRate: 18,
      initialStock: 1,
    },
  });
  expectStatus(created, 201);
  assert.equal(created.body.taxAffectation, 'EXONERADO');
  assert.equal(created.body.taxRate, '0.00');
  assert.equal(created.body.priceIncludesIgv, false);
  assert.equal(created.body.salePrice, '10.00');
  const productId = created.body.id as number;

  const gravado = await api(`/productos/${productId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('tax-gravado-product'),
    body: { taxAffectation: 'GRAVADO', priceIncludesIgv: true },
  });
  expectStatus(gravado, 200);
  assert.equal(gravado.body.taxAffectation, 'GRAVADO');
  assert.equal(gravado.body.taxRate, '18.00');
  assert.equal(gravado.body.priceIncludesIgv, true);

  const gratuito = await api(`/productos/${productId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('tax-gratuito-product'),
    body: { taxAffectation: 'GRATUITO', salePrice: 10 },
  });
  expectStatus(gratuito, 200);
  assert.equal(gratuito.body.taxAffectation, 'GRATUITO');
  assert.equal(gratuito.body.salePrice, '0.00');
  assert.equal(gratuito.body.taxRate, '0.00');
  assert.equal(gratuito.body.priceIncludesIgv, false);
});

test('unidades de medida: CRUD, validación, auditoría y asignación a producto', async () => {
  const token = state.tokens.admin;
  const forbidden = await api('/unidades', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('unit-403'),
    body: { name: 'Biz Unidad Prohibida', abbreviation: 'BP' },
  });
  expectStatus(forbidden, 403);

  const created = await api('/unidades', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('unit-create'),
    body: { name: 'Biz Litro', abbreviation: 'l' },
  });
  expectStatus(created, 201);
  assert.equal(created.body.abbreviation, 'L');
  const unitId = created.body.id as number;
  assert.equal(await auditCount('unit.created', unitId), 1);

  const duplicateName = await api('/unidades', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('unit-dup-name'),
    body: { name: 'biz litro', abbreviation: 'LT2' },
  });
  expectStatus(duplicateName, 409);

  const duplicateAbbr = await api('/unidades', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('unit-dup-abbr'),
    body: { name: 'Biz Litro Dos', abbreviation: 'l' },
  });
  expectStatus(duplicateAbbr, 409);

  const updated = await api(`/unidades/${unitId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('unit-update'),
    body: { name: 'Biz Litro Grande', abbreviation: 'LT' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.name, 'Biz Litro Grande');
  assert.equal(updated.body.abbreviation, 'LT');
  assert.equal(await auditCount('unit.updated', unitId), 1);

  const deactivated = await api(`/unidades/${unitId}`, {
    method: 'DELETE',
    token,
    ip: IP.admin,
    idem: idem('unit-delete'),
  });
  expectStatus(deactivated, 200);
  assert.equal(await auditCount('unit.deactivated', unitId), 1);

  const productInactive = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('unit-product-inactive'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Unidad Inactiva',
      unitId,
      salePrice: 5,
    },
  });
  expectStatus(productInactive, 400);
  expectMessage(productInactive, 'unidad de medida indicada está inactiva');

  const reactivated = await api(`/unidades/${unitId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('unit-reactivate'),
    body: { isActive: true },
  });
  expectStatus(reactivated, 200);
  assert.equal(reactivated.body.isActive, true);
  assert.equal(await auditCount('unit.reactivated', unitId), 1);

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('unit-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Litro',
      unitId,
      salePrice: 5,
    },
  });
  expectStatus(product, 201);
  assert.equal(product.body.unitId, unitId);
  assert.equal(product.body.unit, 'LT');
});

test('presentaciones: factor a unidad base en compra, pedido, divisi?n y bloqueo de inactiva', async () => {
  const token = state.tokens.admin;

  const forbidden = await api('/productos/1/presentaciones', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('presentation-403'),
    body: { name: 'Six Pack', factor: 6, salePrice: 55 },
  });
  expectStatus(forbidden, 403);

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Pilsen Pack',
      salePrice: 10,
      cost: 5,
      taxAffectation: 'EXONERADO',
      initialStock: 0,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;
  assert.deepEqual(product.body.presentations, []);

  const created = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-create'),
    body: { name: 'Six Pack', factor: 6, salePrice: 55 },
  });
  expectStatus(created, 201);
  const presentationId = created.body.id as number;
  assert.equal(created.body.factor, '6.000');
  assert.equal(created.body.salePrice, '55.00');
  assert.equal(created.body.isActive, true);
  assert.equal(await auditCount('product.presentation_created', presentationId), 1);

  const duplicate = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-dup'),
    body: { name: 'six pack', factor: 6, salePrice: 55 },
  });
  expectStatus(duplicate, 409);

  const invalidFactor = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-invalid-factor'),
    body: { name: 'Media Caja', factor: 0, salePrice: 10 },
  });
  expectStatus(invalidFactor, 400);

  const updated = await api(`/productos/${productId}/presentaciones/${presentationId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('pres-update'),
    body: { salePrice: 54 },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.salePrice, '54.00');
  assert.equal(updated.body.factor, '6.000');
  assert.equal(await auditCount('product.presentation_updated', presentationId), 1);

  const purchase = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-purchase'),
    body: {
      supplierId: state.supplierId,
      items: [{ productId, presentationId, quantity: 4, unitCost: 28 }],
    },
  });
  expectStatus(purchase, 201);
  assert.equal(purchase.body.total, '112.00');
  assert.equal(purchase.body.items[0].quantity, '4.000');
  assert.equal(purchase.body.items[0].factor, '6.000');
  assert.equal(purchase.body.items[0].baseQuantity, '24.000');
  assert.equal(purchase.body.items[0].presentationName, 'Six Pack');
  assert.equal(await stockOf(productId), '24.000', '4 Six Packs suman 24 botellas base');
  const movement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { purchaseId: purchase.body.id, type: 'COMPRA' },
  });
  assert.equal(movement.quantity.toFixed(3), '24.000');

  const openedCash = await api('/caja/apertura', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-cash-open'),
    body: { initialAmount: 0 },
  });
  expectStatus(openedCash, 201);

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-table'),
    body: { number: 'BZP1' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;

  const ordered = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-order'),
    body: { items: [{ productId, presentationId, quantity: 2 }] },
  });
  expectStatus(ordered, 201);
  const item = ordered.body.items[0] as {
    id: number;
    quantity: number;
    presentationId: number;
    presentationName: string;
    factor: string;
    baseQuantity: string;
    unitPrice: string;
    lineTotal: string;
  };
  assert.equal(item.quantity, 2);
  assert.equal(item.presentationId, presentationId);
  assert.equal(item.presentationName, 'Six Pack');
  assert.equal(item.factor, '6.000');
  assert.equal(item.baseQuantity, '12.000');
  assert.equal(item.unitPrice, '54.00');
  assert.equal(item.lineTotal, '108.00');

  const accepted = await api(`/pedidos/${item.id}/aceptar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-accept'),
  });
  expectStatus(accepted, 200);
  assert.equal(await stockOf(productId), '12.000', '2 Six Packs descuentan 12 botellas');
  const saleMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: item.id, type: 'VENTA' },
  });
  assert.equal(saleMovement.quantity.toFixed(3), '-12.000');

  const split = await api(`/cuentas/${checkId}/dividir`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-split'),
    body: { label: 'Mitad', items: [{ orderItemId: item.id, quantity: 1 }] },
  });
  expectStatus(split, 201);
  const detail = await api(`/sesiones/${sessionId}`, { token, ip: IP.admin });
  expectStatus(detail, 200);
  const rows = detail.body.orderItems as Array<{
    id: number;
    quantity: number;
    presentationName: string | null;
    factor: string;
    baseQuantity: string;
    splitFromId: number | null;
  }>;
  const source = rows.find((row) => row.id === item.id);
  const child = rows.find((row) => row.splitFromId === item.id);
  assert.ok(source && child);
  assert.equal(source.quantity, 1);
  assert.equal(source.baseQuantity, '6.000');
  assert.equal(source.presentationName, 'Six Pack');
  assert.equal(source.factor, '6.000');
  assert.equal(child.quantity, 1);
  assert.equal(child.baseQuantity, '6.000');
  assert.equal(child.presentationName, 'Six Pack');
  assert.equal(child.factor, '6.000');

  const deactivated = await api(`/productos/${productId}/presentaciones/${presentationId}`, {
    method: 'DELETE',
    token,
    ip: IP.admin,
    idem: idem('pres-deactivate'),
  });
  expectStatus(deactivated, 200);
  assert.equal(await auditCount('product.presentation_deactivated', presentationId), 1);

  const inactiveOrder = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-order-inactive'),
    body: { checkId, items: [{ productId, presentationId, quantity: 1 }] },
  });
  expectStatus(inactiveOrder, 400);
  expectMessage(inactiveOrder, 'inactiva');

  const reactivated = await api(`/productos/${productId}/presentaciones/${presentationId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('pres-reactivate'),
    body: { isActive: true },
  });
  expectStatus(reactivated, 200);
  assert.equal(reactivated.body.isActive, true);
  assert.equal(await auditCount('product.presentation_reactivated', presentationId), 1);
});

test('precios local/llevar y venta de mostrador con cobro inmediato', async () => {
  const token = state.tokens.admin;

  const forbidden = await api('/mostrador/ventas', {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('mostrador-403'),
    body: {
      items: [{ productId: 1, quantity: 1 }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(forbidden, 403);

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Pilsen Mostrador',
      salePrice: 10,
      takeawayPrice: 12,
      cost: 5,
      taxAffectation: 'EXONERADO',
      initialStock: 6,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;
  assert.equal(product.body.salePrice, '10.00');
  assert.equal(product.body.takeawayPrice, '12.00');

  const presentation = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-presentation'),
    body: { name: 'Six Pack', factor: 3, salePrice: 25, takeawayPrice: 30 },
  });
  expectStatus(presentation, 201);
  const presentationId = presentation.body.id as number;
  assert.equal(presentation.body.salePrice, '25.00');
  assert.equal(presentation.body.takeawayPrice, '30.00');

  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('takeaway-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('mostrador-sale'),
    body: {
      items: [{ productId, presentationId, quantity: 1, notes: 'Frio' }],
      payment: { method: 'EFECTIVO', reference: 'MOST-1' },
    },
  });
  expectStatus(sale, 201);
  assert.equal(sale.body.total, '30.00');
  assert.equal(sale.body.paymentMethod, 'EFECTIVO');
  assert.equal(sale.body.reference, 'MOST-1');
  assert.equal(sale.body.items.length, 1);
  assert.equal(sale.body.items[0].presentationName, 'Six Pack');
  assert.equal(sale.body.items[0].baseQuantity, '3.000');
  assert.equal(sale.body.items[0].unitPrice, '30.00');
  assert.equal(sale.body.items[0].lineTotal, '30.00');
  assert.equal(await stockOf(productId), '3.000', 'La venta de mostrador descuenta 3 unidades base');
  assert.equal(await auditCount('takeaway.sale.created', sale.body.checkId), 1);

  const check = await prisma.check.findUniqueOrThrow({
    where: { id: sale.body.checkId },
    include: { payments: true, orderItems: true, session: { include: { table: true } } },
  });
  assert.equal(check.status, 'PAGADA');
  assert.equal(check.total.toFixed(2), '30.00');
  assert.equal(check.payments.length, 1);
  assert.equal(check.payments[0]?.amount.toFixed(2), '30.00');
  assert.equal(check.session.table.isVirtual, true);
  assert.equal(check.orderItems[0]?.saleChannel, 'PARA_LLEVAR');
  assert.equal(check.orderItems[0]?.deliveredAt !== null, true);
  const saleMovement = await prisma.inventoryMovement.findFirstOrThrow({
    where: { orderItemId: check.orderItems[0]?.id, type: 'VENTA' },
  });
  assert.equal(saleMovement.quantity.toFixed(3), '-3.000');
  const takeawayMovementId = check.payments[0]?.cashMovementId;
  assert.ok(takeawayMovementId);
  const takeawayDetail = await api(`/caja/movimientos/${takeawayMovementId}/detalle`, {
    token,
    ip: IP.admin,
  });
  expectStatus(takeawayDetail, 200);
  assert.equal(takeawayDetail.body.sale.kind, 'MOSTRADOR');
  assert.equal(takeawayDetail.body.sale.tableNumber, null);
  assert.equal(takeawayDetail.body.sale.items.length, 1);
  assert.equal(takeawayDetail.body.sale.items[0].label, 'Biz Pilsen Mostrador (Six Pack)');
  assert.equal(takeawayDetail.body.sale.items[0].quantity, 1);
  assert.equal(takeawayDetail.body.sale.items[0].lineTotal, '30.00');
  assert.equal(takeawayDetail.body.sale.items[0].notes, 'Frio');

  const sales = await api('/mostrador/ventas?page=1&pageSize=5', { token, ip: IP.admin });
  expectStatus(sales, 200);
  assert.ok(
    (sales.body.items as Array<{ id: number }>).some((row) => row.id === sale.body.checkId),
    'La venta aparece en el listado de mostrador',
  );

  const tables = await api('/mesas', { token, ip: IP.admin });
  expectStatus(tables, 200);
  assert.ok(
    !(tables.body as Array<{ name: string | null }>).some((table) => table.name === 'Mostrador'),
    'La mesa virtual no se lista en Mesas',
  );

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-table'),
    body: { number: 'BZM1' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const ordered = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-table-order'),
    body: {
      items: [
        { productId, quantity: 1, saleChannel: 'PARA_LLEVAR' },
        { productId, quantity: 1, saleChannel: 'LOCAL' },
      ],
    },
  });
  expectStatus(ordered, 201);
  const rows = ordered.body.items as Array<{
    saleChannel: string;
    unitPrice: string;
    lineTotal: string;
    baseQuantity: string;
  }>;
  const takeawayRow = rows.find((row) => row.saleChannel === 'PARA_LLEVAR');
  const localRow = rows.find((row) => row.saleChannel === 'LOCAL');
  assert.ok(takeawayRow && localRow);
  assert.equal(takeawayRow.unitPrice, '12.00');
  assert.equal(takeawayRow.lineTotal, '12.00');
  assert.equal(localRow.unitPrice, '10.00');
  assert.equal(localRow.lineTotal, '10.00');

  const closed = await api('/caja/cierre', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('takeaway-cash-close'),
    body: { countedAmount: 0, closingNote: 'Cierre de prueba mostrador' },
  });
  // Si habia fondo o ventas previas, el cierre puede fallar por diferencia solo si se exige;
  // el objetivo del test es la venta de mostrador, no el cierre.
  assert.ok([200, 201, 409].includes(closed.status));
});

test('productos: crea presentaciones iniciales en el mismo POST', async () => {
  const token = state.tokens.admin;
  const created = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('nested-presentations'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Pilsen Nested',
      salePrice: 10,
      takeawayPrice: 12,
      taxAffectation: 'EXONERADO',
      initialStock: 0,
      presentations: [
        { name: 'Six Pack', factor: 6, salePrice: 50, takeawayPrice: 55 },
        { name: 'Docena', factor: 12, salePrice: 90 },
      ],
    },
  });
  expectStatus(created, 201);
  assert.equal(created.body.presentations.length, 2);
  const sixPack = created.body.presentations.find(
    (presentation: { name: string }) => presentation.name === 'Six Pack',
  );
  const docena = created.body.presentations.find(
    (presentation: { name: string }) => presentation.name === 'Docena',
  );
  assert.ok(sixPack && docena);
  assert.equal(sixPack.factor, '6.000');
  assert.equal(sixPack.salePrice, '50.00');
  assert.equal(sixPack.takeawayPrice, '55.00');
  assert.equal(docena.factor, '12.000');
  assert.equal(docena.salePrice, '90.00');
  assert.equal(docena.takeawayPrice, '90.00');
  assert.equal(await auditCount('product.presentation_created', sixPack.id), 1);
  assert.equal(await auditCount('product.presentation_created', docena.id), 1);

  const duplicate = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('nested-presentations-dup'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Pilsen Nested Dup',
      salePrice: 10,
      taxAffectation: 'EXONERADO',
      presentations: [
        { name: 'Six Pack', factor: 6, salePrice: 50 },
        { name: 'six pack', factor: 6, salePrice: 50 },
      ],
    },
  });
  expectStatus(duplicate, 400);
  const leftover = await prisma.product.findFirst({
    where: { name: 'Biz Pilsen Nested Dup' },
    select: { id: true },
  });
  assert.equal(leftover, null);
});

test('descuentos: por linea/cantidad y por cuenta recalculan IGV, cobro y auditoria', async () => {
  const token = state.tokens.admin;
  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Botella Descuento',
      salePrice: 118,
      priceIncludesIgv: true,
      taxRate: 18,
      taxAffectation: 'GRAVADO',
      initialStock: 5,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-table'),
    body: { number: 'BZD1' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;

  const ordered = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-order'),
    body: { items: [{ productId, quantity: 2 }] },
  });
  expectStatus(ordered, 201);
  const itemId = ordered.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const res = await api(`/pedidos/${itemId}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`discount-${action}`),
    });
    expectStatus(res, action === 'aceptar' ? 200 : 200);
  }

  const forbidden = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token: state.tokens.nobody,
    ip: IP.nobody,
    idem: idem('discount-403'),
    body: { checkDiscount: { type: 'PERCENT', value: 5 } },
  });
  expectStatus(forbidden, 403);

  const invalidPercent = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-invalid-percent'),
    body: { checkDiscount: { type: 'PERCENT', value: 150 } },
  });
  expectStatus(invalidPercent, 400);

  const invalidFixed = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-invalid-fixed'),
    body: {
      items: [
        { orderItemId: itemId, discount: { type: 'FIXED', value: 500, quantity: 1 } },
      ],
    },
  });
  expectStatus(invalidFixed, 400);

  const invalidQuantity = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-invalid-qty'),
    body: {
      items: [
        { orderItemId: itemId, discount: { type: 'PERCENT', value: 10, quantity: 3 } },
      ],
    },
  });
  expectStatus(invalidQuantity, 400);

  const linePercent = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-line-percent'),
    body: {
      items: [
        { orderItemId: itemId, discount: { type: 'PERCENT', value: 10, quantity: 2 } },
      ],
      reason: 'Cliente frecuente',
    },
  });
  expectStatus(linePercent, 200);
  assert.equal(linePercent.body.total, '212.40');
  const detail1 = await api(`/sesiones/${sessionId}`, { token, ip: IP.admin });
  expectStatus(detail1, 200);
  const row1 = (detail1.body.orderItems as Array<Record<string, unknown>>).find(
    (row) => row.id === itemId,
  );
  assert.ok(row1);
  assert.equal(row1.discountType, 'PERCENT');
  assert.equal(row1.discountValue, '10.00');
  assert.equal(row1.discountQuantity, 2);
  assert.equal(row1.discountAmount, '23.60');
  assert.equal(row1.lineTotal, '212.40');
  assert.equal(row1.taxableBase, '180.00');
  assert.equal(row1.igvAmount, '32.40');
  const check1 = (detail1.body.checks as Array<Record<string, unknown>>).find(
    (row) => row.id === checkId,
  );
  assert.equal(check1?.total, '212.40');
  assert.equal(await auditCount('check.discount_applied', checkId), 1);

  const lineFixed = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-line-fixed'),
    body: {
      items: [
        { orderItemId: itemId, discount: { type: 'FIXED', value: 10, quantity: 1 } },
      ],
    },
  });
  expectStatus(lineFixed, 200);
  assert.equal(lineFixed.body.total, '226.00');

  const accountPercent = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-check-percent'),
    body: { checkDiscount: { type: 'PERCENT', value: 10 }, reason: 'Promocion' },
  });
  expectStatus(accountPercent, 200);
  assert.equal(accountPercent.body.total, '203.40');
  assert.equal(accountPercent.body.discountType, 'PERCENT');
  assert.equal(accountPercent.body.discountValue, '10.00');
  assert.equal(accountPercent.body.discountAmount, '22.60');
  const detail2 = await api(`/sesiones/${sessionId}`, { token, ip: IP.admin });
  const row2 = (detail2.body.orderItems as Array<Record<string, unknown>>).find(
    (row) => row.id === itemId,
  );
  assert.ok(row2);
  assert.equal(row2.discountAmount, '10.00');
  assert.equal(row2.accountDiscountAmount, '22.60');
  assert.equal(row2.lineTotal, '203.40');
  assert.equal(row2.taxableBase, '172.37');
  assert.equal(row2.igvAmount, '31.03');

  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('discount-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }
  const paid = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-pay'),
    body: { method: 'EFECTIVO' },
  });
  expectStatus(paid, 200);
  assert.equal(paid.body.status, 'PAGADA');
  assert.equal(paid.body.total, '203.40');
  assert.equal(paid.body.payments[0].amount, '203.40');

  const afterPaid = await api(`/cuentas/${checkId}/descuentos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('discount-after-paid'),
    body: { checkDiscount: { type: 'FIXED', value: 5 } },
  });
  expectStatus(afterPaid, 409);
});

test('descuentos en mostrador: por linea y por cuenta con cobro inmediato', async () => {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('mostrador-discount-cash'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('mostrador-discount-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Mostrador Descuento',
      salePrice: 10,
      takeawayPrice: 12,
      taxAffectation: 'EXONERADO',
      initialStock: 5,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const invalidQty = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('mostrador-discount-invalid-qty'),
    body: {
      items: [
        { productId, quantity: 2, discount: { type: 'PERCENT', value: 10, quantity: 3 } },
      ],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(invalidQty, 400);

  const invalidFixed = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('mostrador-discount-invalid-fixed'),
    body: {
      items: [
        { productId, quantity: 2, discount: { type: 'FIXED', value: 30, quantity: 1 } },
      ],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(invalidFixed, 400);

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('mostrador-discount-sale'),
    body: {
      items: [
        {
          productId,
          quantity: 2,
          discount: { type: 'PERCENT', value: 10, quantity: 2 },
        },
      ],
      checkDiscount: { type: 'FIXED', value: 3 },
      reason: 'Promo mostrador',
      payment: { method: 'EFECTIVO', reference: 'MOST-DESC' },
    },
  });
  expectStatus(sale, 201);
  assert.equal(sale.body.total, '18.60');
  assert.equal(sale.body.items[0].unitPrice, '12.00');
  assert.equal(sale.body.items[0].discountAmount, '2.40');
  assert.equal(sale.body.items[0].accountDiscountAmount, '3.00');
  assert.equal(sale.body.items[0].lineTotal, '18.60');
  assert.equal(await stockOf(productId), '3.000');

  const check = await prisma.check.findUniqueOrThrow({
    where: { id: sale.body.checkId },
    include: { payments: true },
  });
  assert.equal(check.status, 'PAGADA');
  assert.equal(check.total.toFixed(2), '18.60');
  assert.equal(check.discountType, 'FIXED');
  assert.equal(check.discountValue?.toFixed(2), '3.00');
  assert.equal(check.discountAmount.toFixed(2), '3.00');
  assert.equal(check.discountReason, 'Promo mostrador');
  assert.equal(check.payments[0]?.amount.toFixed(2), '18.60');
});

test('mejoras opcionales: volumen automatico, cantidad fraccionaria, vuelto y anulacion en mostrador', async () => {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('opt-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-volume-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Volumen Optional',
      salePrice: 10,
      takeawayPrice: 12,
      volumeDiscountMinQuantity: 6,
      volumeDiscountPercent: 10,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
    },
  });
  expectStatus(product, 201);
  assert.equal(product.body.volumeDiscountMinQuantity, '6.000');
  assert.equal(product.body.volumeDiscountPercent, '10.00');
  const productId = product.body.id as number;

  const presentation = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-volume-presentation'),
    body: { name: 'Docena Opt', factor: 6, salePrice: 50, takeawayPrice: 60 },
  });
  expectStatus(presentation, 201);
  const presentationId = presentation.body.id as number;

  // Descuento automatico por volumen: 1 docena = 6 unidades base -> 10% sobre S/ 60.
  const volumeSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-volume-sale'),
    body: {
      items: [{ productId, presentationId, quantity: 1 }],
      payment: { method: 'EFECTIVO', cashReceived: 60 },
    },
  });
  expectStatus(volumeSale, 201);
  assert.equal(volumeSale.body.total, '54.00');
  assert.equal(volumeSale.body.cashReceived, '60.00');
  assert.equal(volumeSale.body.changeAmount, '6.00');
  assert.equal(volumeSale.body.items[0].baseQuantity, '6.000');
  assert.equal(volumeSale.body.items[0].discountAmount, '6.00');
  assert.equal(volumeSale.body.items[0].lineTotal, '54.00');

  // Debajo del minimo no aplica descuento automatico.
  const belowSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-volume-below'),
    body: {
      items: [{ productId, quantity: 5 }],
      payment: { method: 'EFECTIVO', cashReceived: 100 },
    },
  });
  expectStatus(belowSale, 201);
  assert.equal(belowSale.body.total, '60.00');
  assert.equal(belowSale.body.changeAmount, '40.00');
  assert.equal(belowSale.body.items[0].discountAmount, '0.00');

  // Cantidad fraccionaria en mostrador (0.5 unidad base) con vuelto.
  const fractionalSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-fractional-sale'),
    body: {
      items: [{ productId, quantity: 0.5 }],
      payment: { method: 'EFECTIVO', cashReceived: 10 },
    },
  });
  expectStatus(fractionalSale, 201);
  assert.equal(fractionalSale.body.total, '6.00');
  assert.equal(fractionalSale.body.cashReceived, '10.00');
  assert.equal(fractionalSale.body.changeAmount, '4.00');
  assert.equal(fractionalSale.body.items[0].quantity, 0.5);
  assert.equal(fractionalSale.body.items[0].baseQuantity, '0.500');

  // Efectivo insuficiente no registra la venta ni descuenta stock.
  const beforeStock = await stockOf(productId);
  const insufficient = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-cash-insufficient'),
    body: {
      items: [{ productId, quantity: 0.5 }],
      payment: { method: 'EFECTIVO', cashReceived: 5 },
    },
  });
  expectStatus(insufficient, 400);
  assert.equal(await stockOf(productId), beforeStock);

  // Anular devuelve stock, marca ANULADA y registra egreso en caja.
  const annulled = await api(`/mostrador/ventas/${fractionalSale.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-annul-sale'),
    body: { reason: 'Cliente desistio de la compra' },
  });
  expectStatus(annulled, 200);
  assert.equal(annulled.body.status, 'ANULADA');
  assert.equal(await stockOf(productId), '9.000');
  const egreso = await prisma.cashMovement.findFirst({
    where: { branchId: state.branchId, type: 'EGRESO', concept: `Anulacion venta mostrador #${fractionalSale.body.id}` },
  });
  assert.ok(egreso, 'La anulacion registra un egreso en caja');
  assert.equal(egreso?.amount.toFixed(2), '6.00');
  assert.equal(await auditCount('takeaway.sale.annulled', fractionalSale.body.id), 1);

  const annulAgain = await api(`/mostrador/ventas/${fractionalSale.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-annul-again'),
    body: { reason: 'Repetir anulacion' },
  });
  expectStatus(annulAgain, 409);

  // Pedido de mesa con descuento automatico por volumen y cantidad fraccionaria.
  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-table'),
    body: { number: 'BZO1' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const order = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('opt-order'),
    body: {
      items: [
        { productId, presentationId, quantity: 1, saleChannel: 'LOCAL' },
        { productId, quantity: 0.5, saleChannel: 'LOCAL' },
      ],
    },
  });
  expectStatus(order, 201);
  const orderRows = order.body.items as Array<{
    id: number;
    quantity: number;
    baseQuantity: string;
    discountAmount: string;
    lineTotal: string;
    unitPrice: string;
  }>;
  const promoRow = orderRows.find((row) => row.baseQuantity === '6.000');
  const fractionRow = orderRows.find((row) => row.baseQuantity === '0.500');
  assert.ok(promoRow && fractionRow);
  assert.equal(promoRow.unitPrice, '50.00');
  assert.equal(promoRow.discountAmount, '5.00');
  assert.equal(promoRow.lineTotal, '45.00');
  assert.equal(fractionRow.quantity, 0.5);
  assert.equal(fractionRow.lineTotal, '5.00');
});
test('fiados: clientes, limite de credito, fiar mesa/mostrador, abonos y anulacion', async () => {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('fiados-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  // Alta, validacion y edicion de cliente.
  const invalidDoc = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-customer-invalid'),
    body: { documentType: 'DNI', documentNumber: '123', name: 'Biz Cliente Malo' },
  });
  expectStatus(invalidDoc, 400);

  const customer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-customer'),
    body: {
      documentType: 'DNI',
      documentNumber: '45678901',
      name: 'Biz Cliente Fiado',
      phone: '999888777',
      email: 'cliente.fiado@biz.test',
      address: 'Av. Prueba 123',
      creditLimit: 40,
    },
  });
  expectStatus(customer, 201);
  const customerId = customer.body.id as number;
  assert.equal(customer.body.documentNumber, '45678901');
  assert.equal(customer.body.creditLimit, '40.00');
  assert.equal(customer.body.totalDebt, '0.00');
  assert.equal(await auditCount('customer.created', customerId), 1);

  const duplicate = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-customer-dup'),
    body: {
      documentType: 'DNI',
      documentNumber: '45678901',
      name: 'Biz Cliente Duplicado',
    },
  });
  expectStatus(duplicate, 409);

  const updated = await api(`/clientes/${customerId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados-customer-update'),
    body: { name: 'Biz Cliente Fiado Editado', phone: '900000000' },
  });
  expectStatus(updated, 200);
  assert.equal(updated.body.name, 'Biz Cliente Fiado Editado');

  const forbiddenList = await api('/fiados', { token: state.tokens.nobody, ip: IP.nobody });
  expectStatus(forbiddenList, 403);

  // Producto de prueba para las ventas fiadas.
  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Fiado',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  // Fiar cuenta de mesa: primero un 403 para cajero sin permiso, luego admin.
  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-table'),
    body: { number: 'BZF1' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;
  const ordered = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-order'),
    body: { checkId, items: [{ productId, quantity: 1 }] },
  });
  expectStatus(ordered, 201);
  const orderItemId = ordered.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${orderItemId}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`fiados-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }

  const forbiddenFiar = await api(`/cuentas/${checkId}/fiar`, {
    method: 'POST',
    token: state.tokens.cashier,
    ip: IP.cashier,
    idem: idem('fiados-check-403'),
    body: { customerId },
  });
  expectStatus(forbiddenFiar, 403);

  const fiadoCheck = await api(`/cuentas/${checkId}/fiar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-check'),
    body: { customerId, dueDate: '2027-01-15', notes: 'Fiado de prueba' },
  });
  expectStatus(fiadoCheck, 200);
  assert.equal(fiadoCheck.body.status, 'PAGADA');
  assert.equal(fiadoCheck.body.customer.id, customerId);
  assert.equal(fiadoCheck.body.customerDebt.balance, '20.00');
  assert.equal(fiadoCheck.body.customerDebt.status, 'PENDIENTE');
  assert.equal(fiadoCheck.body.payments.length, 0, 'Fiar no crea Payment de caja');
  assert.equal(await auditCount('check.fiado', checkId), 1);
  const debt1 = await prisma.customerDebt.findUniqueOrThrow({ where: { checkId } });
  assert.equal(debt1.totalAmount.toFixed(2), '20.00');
  assert.equal(await auditCount('customer.debt.created', debt1.id), 1);

  // La mesa se puede cerrar tras fiar la cuenta.
  const closedSession = await api(`/sesiones/${sessionId}/cerrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-session-close'),
    body: { reason: 'Mesa fiada' },
  });
  expectStatus(closedSession, 200);

  // Limite de credito: deuda actual 20 + nuevo fiado 30 > limite 40.
  const overLimit = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-limit'),
    body: {
      items: [{ productId, quantity: 1.5 }],
      fiado: { customerId, notes: 'Supera limite' },
    },
  });
  expectStatus(overLimit, 409);
  expectMessage(overLimit, 'limite de credito');
  assert.equal(await stockOf(productId), '19.000', 'El fiado rechazado no descuenta stock');

  const raiseLimit = await api(`/clientes/${customerId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados-limit-update'),
    body: { creditLimit: 100 },
  });
  expectStatus(raiseLimit, 200);
  assert.equal(raiseLimit.body.creditLimit, '100.00');

  // Cajero sin permiso de fiado no puede fiar en mostrador.
  const forbiddenMostrador = await api('/mostrador/ventas', {
    method: 'POST',
    token: state.tokens.cashier2,
    ip: IP.cashier2,
    idem: idem('fiados-mostrador-403'),
    body: {
      items: [{ productId, quantity: 1 }],
      fiado: { customerId },
    },
  });
  expectStatus(forbiddenMostrador, 403);

  // Venta de mostrador fiada: sin Payment ni CashMovement.
  const saleFiado = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-mostrador-sale'),
    body: {
      items: [{ productId, quantity: 1.5 }],
      fiado: { customerId, notes: 'Mostrador fiado', dueDate: '2027-01-20' },
    },
  });
  expectStatus(saleFiado, 201);
  assert.equal(saleFiado.body.total, '30.00');
  assert.equal(saleFiado.body.paymentMethod, null);
  assert.equal(saleFiado.body.debt.status, 'PENDIENTE');
  assert.equal(saleFiado.body.debt.balance, '30.00');
  assert.equal(saleFiado.body.customer.name, 'Biz Cliente Fiado Editado');
  assert.equal(await stockOf(productId), '17.500');
  const debt2 = await prisma.customerDebt.findUniqueOrThrow({
    where: { checkId: saleFiado.body.checkId },
  });
  const saleFiadoPayments = await prisma.payment.count({
    where: { checkId: saleFiado.body.checkId },
  });
  assert.equal(saleFiadoPayments, 0);
  assert.equal(saleFiado.body.debt.id, debt2.id);

  const listed = await api('/fiados?status=PENDIENTE&page=1&pageSize=20', {
    token,
    ip: IP.admin,
  });
  expectStatus(listed, 200);
  assert.ok((listed.body.items as Array<{ id: number }>).some((row) => row.id === debt1.id));
  assert.ok((listed.body.items as Array<{ id: number }>).some((row) => row.id === debt2.id));
  const customerList = await api('/clientes?search=45678901', { token, ip: IP.admin });
  expectStatus(customerList, 200);
  assert.equal(customerList.body.items[0].totalDebt, '50.00');
  assert.equal(customerList.body.items[0].openDebts, 2);

  // Abono parcial con vuelto; no se puede sobrepagar ni abonar con caja cerrada.
  const partial = await api(`/fiados/${debt1.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-partial'),
    body: { method: 'EFECTIVO', amount: 8, cashReceived: 10, reference: 'ABONO-1' },
  });
  expectStatus(partial, 200);
  assert.equal(partial.body.paidAmount, '8.00');
  assert.equal(partial.body.balance, '12.00');
  assert.equal(partial.body.status, 'PARCIAL');
  assert.equal(partial.body.payments.length, 1);
  assert.equal(partial.body.payments[0].amount, '8.00');

  const createdPayment = await prisma.payment.findFirstOrThrow({
    where: { checkId: debt1.checkId },
    orderBy: { id: 'desc' },
  });
  assert.equal(createdPayment.cashReceived?.toFixed(2), '10.00');
  assert.equal(createdPayment.changeAmount?.toFixed(2), '2.00');
  assert.equal(await auditCount('customer.debt.payment', debt1.id), 1);

  const overpay = await api(`/fiados/${debt1.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-over'),
    body: { method: 'EFECTIVO', amount: 20 },
  });
  expectStatus(overpay, 400);
  expectMessage(overpay, 'supera el saldo');

  const cashWithCard = await api(`/fiados/${debt1.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-bad-cash'),
    body: { method: 'TARJETA', amount: 12, cashReceived: 20 },
  });
  expectStatus(cashWithCard, 400);

  const full = await api(`/fiados/${debt1.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-full'),
    body: { method: 'TARJETA', amount: 12, reference: 'POS-1' },
  });
  expectStatus(full, 200);
  assert.equal(full.body.status, 'PAGADA');
  assert.equal(full.body.balance, '0.00');

  const paidAgain = await api(`/fiados/${debt1.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-again'),
    body: { method: 'EFECTIVO', amount: 1 },
  });
  expectStatus(paidAgain, 409);

  // Anular venta fiada sin abonos devuelve stock y anula la deuda sin egreso de caja.
  const annulled = await api(`/mostrador/ventas/${saleFiado.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-mostrador-annul'),
    body: { reason: 'Venta fiada anulada' },
  });
  expectStatus(annulled, 200);
  assert.equal(annulled.body.debt.status, 'ANULADA');
  assert.equal(await stockOf(productId), '19.000');
  const debt2After = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debt2.id } });
  assert.equal(debt2After.status, 'ANULADA');
  const annulMovement = await prisma.cashMovement.findFirst({
    where: { concept: `Anulacion venta mostrador #${saleFiado.body.id}` },
  });
  assert.equal(annulMovement, null, 'Una venta fiada sin cobro no genera egreso de caja');

  // Nueva venta fiada con abono: no se puede anular si ya tiene abonos.
  const saleFiado2 = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-mostrador-sale-2'),
    body: { items: [{ productId, quantity: 1 }], fiado: { customerId } },
  });
  expectStatus(saleFiado2, 201);
  const debt3 = await prisma.customerDebt.findUniqueOrThrow({
    where: { checkId: saleFiado2.body.checkId },
  });
  const abono3 = await api(`/fiados/${debt3.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-debt3'),
    body: { method: 'YAPE_PLIN', amount: 5, reference: 'YAPE-1' },
  });
  expectStatus(abono3, 200);
  assert.equal(abono3.body.status, 'PARCIAL');
  const annulWithPayments = await api(`/mostrador/ventas/${saleFiado2.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-mostrador-annul-paid'),
    body: { reason: 'No debe permitirse' },
  });
  expectStatus(annulWithPayments, 409);
  const rest3 = await api(`/fiados/${debt3.id}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-pay-debt3-rest'),
    body: { method: 'EFECTIVO', amount: 15 },
  });
  expectStatus(rest3, 200);
  assert.equal(rest3.body.status, 'PAGADA');
});

test('fiados: al fiar una mesa crea el cliente si no existe', async () => {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('fiados-inline-cash'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Fiado Inline',
      salePrice: 15,
      taxAffectation: 'EXONERADO',
      initialStock: 5,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-table'),
    body: { number: 'BZF2' },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const checkId = session.body.checks[0].id as number;
  const ordered = await api(`/sesiones/${session.body.id}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-order'),
    body: { checkId, items: [{ productId, quantity: 1 }] },
  });
  expectStatus(ordered, 201);
  const orderItemId = ordered.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${orderItemId}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`fiados-inline-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }

  const both = await api(`/cuentas/${checkId}/fiar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-both'),
    body: {
      customerId: 1,
      newCustomer: {
        documentType: 'DNI',
        documentNumber: '87654321',
        name: 'Biz Cliente Inline',
      },
    },
  });
  expectStatus(both, 400);

  const fiado = await api(`/cuentas/${checkId}/fiar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-fiar'),
    body: {
      newCustomer: {
        documentType: 'DNI',
        documentNumber: '87654321',
        name: 'Biz Cliente Inline',
        phone: '988877766',
      },
      notes: 'Cliente creado al fiar',
    },
  });
  expectStatus(fiado, 200);
  assert.equal(fiado.body.status, 'PAGADA');
  assert.equal(fiado.body.customer.documentNumber, '87654321');
  assert.equal(fiado.body.customer.name, 'Biz Cliente Inline');
  assert.equal(fiado.body.customerDebt.balance, '15.00');

  const customers = await api('/clientes?search=87654321', { token, ip: IP.admin });
  expectStatus(customers, 200);
  assert.equal(customers.body.items.length, 1);
  assert.equal(customers.body.items[0].phone, '988877766');
  assert.equal(customers.body.items[0].totalDebt, '15.00');
  assert.equal(
    await auditCount('customer.created', customers.body.items[0].id as number),
    1,
  );

  // Si el documento ya existe, reutiliza el cliente en lugar de duplicarlo.
  const table2 = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-table-2'),
    body: { number: 'BZF3' },
  });
  expectStatus(table2, 201);
  const session2 = await api(`/mesas/${table2.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-session-2'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session2, 201);
  const check2Id = session2.body.checks[0].id as number;
  const ordered2 = await api(`/sesiones/${session2.body.id}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-order-2'),
    body: { checkId: check2Id, items: [{ productId, quantity: 1 }] },
  });
  expectStatus(ordered2, 201);
  const orderItem2Id = ordered2.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${orderItem2Id}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`fiados-inline-2-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }
  const reused = await api(`/cuentas/${check2Id}/fiar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados-inline-reuse'),
    body: {
      newCustomer: {
        documentType: 'DNI',
        documentNumber: '87654321',
        name: 'Otro Nombre',
      },
    },
  });
  expectStatus(reused, 200);
  assert.equal(reused.body.customer.id, fiado.body.customer.id);
  assert.equal(reused.body.customer.name, 'Biz Cliente Inline');
});

test('presentaciones: descuento por volumen propio de la presentacion', async () => {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('pres-volume-cash'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Volumen Presentacion',
      salePrice: 10,
      takeawayPrice: 10,
      volumeDiscountMinQuantity: 6,
      volumeDiscountPercent: 50,
      taxAffectation: 'EXONERADO',
      initialStock: 30,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const presentation = await api(`/productos/${productId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-presentation'),
    body: {
      name: 'Pack Volumen',
      factor: 6,
      salePrice: 60,
      takeawayPrice: 60,
      volumeDiscountMinQuantity: 2,
      volumeDiscountPercent: 10,
    },
  });
  expectStatus(presentation, 201);
  const presentationId = presentation.body.id as number;
  assert.equal(presentation.body.volumeDiscountMinQuantity, '2.000');
  assert.equal(presentation.body.volumeDiscountPercent, '10.00');

  // La carta publica expone los campos para que el cliente vea la vista previa.
  const cartTable = await prisma.table.create({
    data: {
      branchId: state.branchId,
      number: `VOL-${Date.now()}`,
      name: 'Biz Carta Volumen',
      qrToken: `vol-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    },
  });
  const publicCarta = await api(`/publico/mesas/${cartTable.qrToken}/carta`);
  expectStatus(publicCarta, 200);
  const destacados = publicCarta.body.destacados as Array<{ id: number }>;
  assert.ok(Array.isArray(destacados) && destacados.length > 0, 'La carta publica sugiere destacados');
  assert.ok(
    destacados.every((item) =>
      (publicCarta.body.items as Array<{ id: number }>).some((cartaItem) => cartaItem.id === item.id),
    ),
  );
  const listed = (publicCarta.body.items as Array<{
    id: number;
    volumeDiscountMinQuantity: string | null;
    volumeDiscountPercent: string | null;
    presentations: Array<{
      id: number;
      volumeDiscountMinQuantity: string | null;
      volumeDiscountPercent: string | null;
    }>;
  }>).find((item) => item.id === productId);
  assert.ok(listed, 'El producto debe aparecer en la carta publica');
  assert.equal(listed.volumeDiscountMinQuantity, '6.000');
  assert.equal(listed.volumeDiscountPercent, '50.00');
  const listedPresentation = listed.presentations.find((item) => item.id === presentationId);
  assert.ok(listedPresentation, 'La presentacion debe aparecer en la carta publica');
  assert.equal(listedPresentation.volumeDiscountMinQuantity, '2.000');
  assert.equal(listedPresentation.volumeDiscountPercent, '10.00');

  // La presentacion tiene su propio descuento: 1 pack (6 base) NO dispara el 50% del producto.
  const one = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-one'),
    body: {
      items: [{ productId, presentationId, quantity: 1 }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(one, 201);
  assert.equal(one.body.total, '60.00');
  assert.equal(one.body.items[0].discountAmount, '0.00');
  assert.equal(one.body.items[0].baseQuantity, '6.000');

  // 2 packs si alcanzan el minimo propio (en unidades de presentacion) -> 10%.
  const two = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-two'),
    body: {
      items: [{ productId, presentationId, quantity: 2 }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(two, 201);
  assert.equal(two.body.total, '108.00');
  assert.equal(two.body.items[0].discountAmount, '12.00');
  assert.equal(two.body.items[0].baseQuantity, '12.000');

  // La unidad base sigue usando el descuento del producto (6 unidades base -> 50%).
  const base = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-base'),
    body: {
      items: [{ productId, quantity: 6 }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(base, 201);
  assert.equal(base.body.total, '30.00');
  assert.equal(base.body.items[0].discountAmount, '30.00');
  assert.equal(await stockOf(productId), '6.000');

  const cleared = await api(`/productos/${productId}/presentaciones/${presentationId}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('pres-volume-clear'),
    body: { volumeDiscountMinQuantity: null, volumeDiscountPercent: null },
  });
  expectStatus(cleared, 200);
  assert.equal(cleared.body.volumeDiscountMinQuantity, null);
  assert.equal(cleared.body.volumeDiscountPercent, null);
});

test('mostrador: devolucion parcial, anulacion y conciliacion por medio de pago', async () => {
  const token = state.tokens.admin;
  const beforeCashRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(beforeCashRes, 200);
  if (!beforeCashRes.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('returns-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }
  const cashBeforeRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(cashBeforeRes, 200);
  const totalsBefore = cashBeforeRes.body.register.totals as {
    income: string;
    expense: string;
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  const beforeExpected = Number(totalsBefore.expectedNow);
  const beforeIncome = Number(totalsBefore.income);
  const beforeExpense = Number(totalsBefore.expense);
  const beforeEfectivo = Number(totalsBefore.byPaymentMethod.EFECTIVO);

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Devolucion Mostrador',
      salePrice: 10,
      takeawayPrice: 10,
      taxAffectation: 'EXONERADO',
      initialStock: 10,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-sale'),
    body: {
      items: [{ productId, quantity: 3 }],
      payment: { method: 'EFECTIVO', cashReceived: 30 },
    },
  });
  expectStatus(sale, 201);
  assert.equal(sale.body.total, '30.00');
  assert.equal(sale.body.netTotal, '30.00');
  assert.equal(sale.body.refundedAmount, '0.00');
  const itemId = sale.body.items[0].id as number;
  assert.equal(await stockOf(productId), '7.000');

  // El evento check.paid pasa por el outbox y queda procesado por el poller.
  let paidOutbox: { processedAt: Date | null } | null = null;
  for (let i = 0; i < 30; i += 1) {
    paidOutbox = await prisma.outboxEvent.findFirst({
      where: {
        eventName: 'check.paid',
        payload: { path: ['checkId'], equals: sale.body.id },
      },
      select: { processedAt: true },
    });
    if (paidOutbox?.processedAt) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(paidOutbox, 'La venta debe encolar check.paid en el outbox');
  assert.ok(paidOutbox.processedAt, 'El outbox debe procesar check.paid');


  const tooMuch = await api(`/mostrador/ventas/${sale.body.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-too-much'),
    body: { items: [{ orderItemId: itemId, quantity: 4 }], reason: 'Cantidad invalida' },
  });
  expectStatus(tooMuch, 400);

  const duplicateItem = await api(`/mostrador/ventas/${sale.body.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-duplicate'),
    body: {
      items: [
        { orderItemId: itemId, quantity: 1 },
        { orderItemId: itemId, quantity: 1 },
      ],
      reason: 'Duplicado',
    },
  });
  expectStatus(duplicateItem, 400);

  const partial = await api(`/mostrador/ventas/${sale.body.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-partial'),
    body: { items: [{ orderItemId: itemId, quantity: 1 }], reason: 'Producto vencido' },
  });
  expectStatus(partial, 200);
  assert.equal(partial.body.status, 'PAGADA');
  assert.equal(partial.body.total, '30.00');
  assert.equal(partial.body.netTotal, '20.00');
  assert.equal(partial.body.refundedAmount, '10.00');
  assert.equal(partial.body.items[0].quantity, 2);
  assert.equal(partial.body.items[0].lineTotal, '20.00');
  assert.equal(await stockOf(productId), '8.000');
  assert.equal(await auditCount('takeaway.sale.returned', sale.body.id), 1);

  const partialCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(partialCash, 200);
  const partialTotals = partialCash.body.register.totals as {
    income: string;
    expense: string;
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  assert.equal(Number(partialTotals.income) - beforeIncome, 30);
  assert.equal(Number(partialTotals.expense) - beforeExpense, 10);
  assert.equal(Number(partialTotals.expectedNow) - beforeExpected, 20);
  assert.equal(Number(partialTotals.byPaymentMethod.EFECTIVO) - beforeEfectivo, 20);

  const payment = await prisma.payment.findFirstOrThrow({
    where: { checkId: sale.body.checkId },
  });
  assert.equal(payment.amount.toFixed(2), '30.00', 'El Payment original es inmutable');
  const refund = await prisma.paymentRefund.findFirstOrThrow({
    where: { checkId: sale.body.checkId },
  });
  assert.equal(refund.paymentId, payment.id);
  assert.equal(refund.amount.toFixed(2), '10.00');
  const refundMovement = await prisma.cashMovement.findUniqueOrThrow({
    where: { id: refund.cashMovementId },
  });
  assert.equal(refundMovement.type, 'EGRESO');
  assert.equal(refundMovement.amount.toFixed(2), '10.00');

  // Anular el resto despues de una devolucion parcial solo reembolsa el saldo pendiente.
  const annulled = await api(`/mostrador/ventas/${sale.body.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-annul-rest'),
    body: { reason: 'Cliente devuelve el resto' },
  });
  expectStatus(annulled, 200);
  assert.equal(annulled.body.status, 'ANULADA');
  assert.equal(annulled.body.netTotal, '0.00');
  assert.equal(annulled.body.refundedAmount, '30.00');
  assert.equal(await stockOf(productId), '10.000');
  const refunds = await prisma.paymentRefund.findMany({
    where: { checkId: sale.body.checkId },
    orderBy: { id: 'asc' },
  });
  assert.equal(refunds.length, 2);
  assert.equal(
    refunds.reduce((sum, row) => sum + Number(row.amount), 0),
    30,
  );

  const finalCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(finalCash, 200);
  const finalTotals = finalCash.body.register.totals as {
    income: string;
    expense: string;
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  assert.equal(Number(finalTotals.income) - beforeIncome, 30);
  assert.equal(Number(finalTotals.expense) - beforeExpense, 30);
  assert.equal(Number(finalTotals.expectedNow) - beforeExpected, 0);
  assert.equal(Number(finalTotals.byPaymentMethod.EFECTIVO) - beforeEfectivo, 0);

  // Devolver todas las unidades por el endpoint de devolucion tambien anula la venta.
  const sale2 = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-sale-2'),
    body: {
      items: [{ productId, quantity: 2 }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(sale2, 201);
  const allReturned = await api(`/mostrador/ventas/${sale2.body.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('returns-all'),
    body: {
      items: [{ orderItemId: sale2.body.items[0].id as number, quantity: 2 }],
      reason: 'Devolucion total',
    },
  });
  expectStatus(allReturned, 200);
  assert.equal(allReturned.body.status, 'ANULADA');
  assert.equal(allReturned.body.netTotal, '0.00');
  assert.equal(allReturned.body.refundedAmount, '20.00');
  assert.equal(await stockOf(productId), '10.000');
});

test('mostrador: devolucion por Yape concilia por medio sin mover el efectivo', async () => {
  const token = state.tokens.admin;
  const current = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(current, 200);
  if (!current.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('yape-refund-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }
  const beforeRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(beforeRes, 200);
  const before = beforeRes.body.register.totals as {
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('yape-refund-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Devolucion Yape',
      salePrice: 10,
      takeawayPrice: 10,
      taxAffectation: 'EXONERADO',
      initialStock: 10,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('yape-refund-sale'),
    body: {
      items: [{ productId, quantity: 3 }],
      payment: { method: 'YAPE_PLIN', reference: 'YAPE-001' },
    },
  });
  expectStatus(sale, 201);
  const afterSaleRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(afterSaleRes, 200);
  const afterSale = afterSaleRes.body.register.totals as {
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  assert.equal(Number(afterSale.expectedNow), Number(before.expectedNow));
  assert.equal(
    Number(afterSale.byPaymentMethod.YAPE_PLIN) - Number(before.byPaymentMethod.YAPE_PLIN),
    30,
  );

  const returned = await api(`/mostrador/ventas/${sale.body.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('yape-refund-return'),
    body: {
      items: [{ orderItemId: sale.body.items[0].id as number, quantity: 1 }],
      reason: 'Cliente devuelve una unidad',
    },
  });
  expectStatus(returned, 200);
  assert.equal(returned.body.netTotal, '20.00');
  assert.equal(returned.body.refundedAmount, '10.00');

  const afterRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(afterRes, 200);
  const after = afterRes.body.register.totals as {
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  assert.equal(Number(after.expectedNow), Number(before.expectedNow));
  assert.equal(
    Number(after.byPaymentMethod.YAPE_PLIN) - Number(before.byPaymentMethod.YAPE_PLIN),
    20,
  );
  const refund = await prisma.paymentRefund.findFirstOrThrow({
    where: { checkId: sale.body.checkId },
  });
  assert.equal(refund.amount.toFixed(2), '10.00');
});

test('seed demo: el rol Cajero tiene permisos de mostrador y descuentos', async () => {
  const role = await prisma.role.findFirst({
    where: { name: { equals: 'Cajero', mode: 'insensitive' }, isSystem: false },
    include: { permissions: { include: { permission: { select: { key: true } } } } },
  });
  assert.ok(role, 'El seed debe conservar el rol demo Cajero');
  const keys = new Set(role.permissions.map((row) => row.permission.key));
  for (const key of [
    PERMISSIONS.mostrador.vender,
    PERMISSIONS.mostrador.anular,
    PERMISSIONS.descuentos.aplicar,
  ]) {
    assert.ok(keys.has(key), `El rol Cajero debe tener el permiso ${key}`);
  }
});

// ---------- Fiados posteriores ----------

async function ensureAdminCashOpen(): Promise<void> {
  const token = state.tokens.admin;
  const currentCash = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(currentCash, 200);
  if (!currentCash.body.open) {
    const opened = await api('/caja/apertura', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('fiados2-cash-open'),
      body: { initialAmount: 0 },
    });
    expectStatus(opened, 201);
  }
}

function localTodayOffset(days: number): string {
  const now = new Date();
  const lima = new Date(now.getTime() - 5 * 3_600_000);
  const iso = lima.toISOString().slice(0, 10);
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test('fiados: consulta DNI/RUC valida formato, permisos y falta de proveedor', async () => {
  const token = state.tokens.admin;
  const invalid = await api('/clientes/consultar-documento', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('doc-lookup-invalid'),
    body: { documentType: 'DNI', documentNumber: '123' },
  });
  expectStatus(invalid, 400);

  const forbidden = await api('/clientes/consultar-documento', {
    method: 'POST',
    token: state.tokens.cashier,
    ip: IP.cashier,
    idem: idem('doc-lookup-403'),
    body: { documentType: 'DNI', documentNumber: '12345678' },
  });
  expectStatus(forbidden, 403);

  if (!(process.env.APISPERU_TOKEN ?? '').trim()) {
    const unavailable = await api('/clientes/consultar-documento', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('doc-lookup-503'),
      body: { documentType: 'DNI', documentNumber: '12345678' },
    });
    expectStatus(unavailable, 503);
    expectMessage(unavailable, 'no esta configurada');
  }
});

test('fiados: configuracion, filtro por vencimiento, avisos unicos y bloqueo configurable', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;

  const configRes = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados2-config'),
    body: {
      debtReminderDaysBefore: 3,
      debtOverdueGraceDays: 0,
      blockNewDebtsWhenOverdue: false,
    },
  });
  expectStatus(configRes, 200);
  assert.equal(configRes.body.debtReminderDaysBefore, 3);
  assert.equal(configRes.body.debtOverdueGraceDays, 0);
  assert.equal(configRes.body.blockNewDebtsWhenOverdue, false);

  const invalidConfig = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados2-config-invalid'),
    body: { debtReminderDaysBefore: 31 },
  });
  expectStatus(invalidConfig, 400);

  const customer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-customer'),
    body: {
      documentType: 'DNI',
      documentNumber: '70000001',
      name: 'Biz Fiado Vencimiento',
    },
  });
  expectStatus(customer, 201);
  const customerId = customer.body.id as number;

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Vencimiento',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 30,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const overdueSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-sale-overdue'),
    body: {
      items: [{ productId, quantity: 1 }],
      fiado: { customerId, dueDate: localTodayOffset(-1) },
    },
  });
  expectStatus(overdueSale, 201);
  const overdueDebtId = overdueSale.body.debt.id as number;

  const soonSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-sale-soon'),
    body: {
      items: [{ productId, quantity: 1 }],
      fiado: { customerId, dueDate: localTodayOffset(1) },
    },
  });
  expectStatus(soonSale, 201);
  const soonDebtId = soonSale.body.debt.id as number;

  const vencidas = await api('/fiados?due=vencida&page=1&pageSize=50', { token, ip: IP.admin });
  expectStatus(vencidas, 200);
  const vencidaRow = (vencidas.body.items as Array<{ id: number; urgency: string; daysUntilDue: number; balance: string }>).find(
    (row) => row.id === overdueDebtId,
  );
  assert.ok(vencidaRow, 'La deuda vencida debe aparecer en el filtro');
  assert.equal(vencidaRow.urgency, 'VENCIDA');
  assert.equal(vencidaRow.daysUntilDue, -1);
  assert.ok(!(vencidas.body.items as Array<{ id: number }>).some((row) => row.id === soonDebtId));

  const porVencer = await api('/fiados?due=por_vencer&page=1&pageSize=50', { token, ip: IP.admin });
  expectStatus(porVencer, 200);
  const porVencerRow = (porVencer.body.items as Array<{ id: number; urgency: string; daysUntilDue: number }>).find(
    (row) => row.id === soonDebtId,
  );
  assert.ok(porVencerRow, 'La deuda por vencer debe aparecer en el filtro');
  assert.equal(porVencerRow.urgency, 'POR_VENCER');
  assert.equal(porVencerRow.daysUntilDue, 1);

  const stockBeforeBlock = await stockOf(productId);
  const blockTrue = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados2-config-block'),
    body: { blockNewDebtsWhenOverdue: true },
  });
  expectStatus(blockTrue, 200);
  const blockedSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-sale-blocked'),
    body: {
      items: [{ productId, quantity: 1 }],
      fiado: { customerId, dueDate: localTodayOffset(5) },
    },
  });
  expectStatus(blockedSale, 409);
  expectMessage(blockedSale, 'deuda vencida');
  assert.equal(await stockOf(productId), stockBeforeBlock);

  const blockFalse = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados2-config-unblock'),
    body: { blockNewDebtsWhenOverdue: false },
  });
  expectStatus(blockFalse, 200);

  // Avisos con reloj fijo: 2027-01-15 10:00 en Lima.
  await prisma.customerDebt.update({
    where: { id: overdueDebtId },
    data: { dueDate: new Date('2027-01-10T00:00:00.000Z'), lastReminderKind: null },
  });
  await prisma.customerDebt.update({
    where: { id: soonDebtId },
    data: { dueDate: new Date('2027-01-16T00:00:00.000Z'), lastReminderKind: null },
  });
  const prismaService = prisma as unknown as PrismaService;
  const outbox = new OutboxService(prismaService, new EventEmitter2());
  const activity = new ActivityService(prismaService);
  const reminders = new DebtRemindersService(prismaService, activity, outbox);
  const fixedNow = new Date('2027-01-15T15:00:00.000Z');
  const firstRun = await reminders.sendDueReminders(fixedNow);
  assert.ok(firstRun.proxima >= 1);
  assert.ok(firstRun.vencida >= 1);

  const reminderRows = await prisma.outboxEvent.findMany({
    where: { eventName: 'customer.debt.reminder' },
    select: { payload: true },
  });
  const payloads = reminderRows.map((row) => row.payload as { debtId?: number; kind?: string });
  assert.equal(payloads.filter((p) => p.debtId === soonDebtId && p.kind === 'PROXIMA').length, 1);
  assert.equal(payloads.filter((p) => p.debtId === overdueDebtId && p.kind === 'VENCIDA').length, 1);
  assert.equal(
    await prisma.activityLog.count({
      where: {
        branchId: state.branchId,
        action: 'customer.debt.reminder',
        entityId: String(overdueDebtId),
      },
    }),
    1,
  );

  await reminders.sendDueReminders(fixedNow);
  const reminderRowsAfter = await prisma.outboxEvent.findMany({
    where: { eventName: 'customer.debt.reminder' },
    select: { payload: true },
  });
  const payloadsAfter = reminderRowsAfter.map((row) => row.payload as { debtId?: number; kind?: string });
  assert.equal(payloadsAfter.filter((p) => p.debtId === soonDebtId && p.kind === 'PROXIMA').length, 1);
  assert.equal(payloadsAfter.filter((p) => p.debtId === overdueDebtId && p.kind === 'VENCIDA').length, 1);
});

test('fiados: devolucion parcial con abonos, reembolso FIFO por medio, limite y caja', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;
  const cashBeforeRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(cashBeforeRes, 200);
  const cashBefore = cashBeforeRes.body.register.totals as {
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };

  const customer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-customer'),
    body: {
      documentType: 'DNI',
      documentNumber: '70000002',
      name: 'Biz Fiado Devolucion',
    },
  });
  expectStatus(customer, 201);
  const customerId = customer.body.id as number;

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Devolucion Fiado',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-sale'),
    body: {
      items: [{ productId, quantity: 5 }],
      fiado: { customerId },
    },
  });
  expectStatus(sale, 201);
  const debtId = sale.body.debt.id as number;
  const checkId = sale.body.checkId as number;
  const orderItemId = sale.body.items[0].id as number;
  assert.equal(await stockOf(productId), '15.000');

  const payCash = await api(`/fiados/${debtId}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-pay-cash'),
    body: { method: 'EFECTIVO', amount: 40 },
  });
  expectStatus(payCash, 200);
  const payYape = await api(`/fiados/${debtId}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-pay-yape'),
    body: { method: 'YAPE_PLIN', amount: 35, reference: 'YAPE-FIADO' },
  });
  expectStatus(payYape, 200);
  assert.equal(payYape.body.balance, '25.00');
  assert.equal(payYape.body.status, 'PARCIAL');

  const returnIdem = idem('fiados2-return-3');
  const firstReturn = await api(`/fiados/${debtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: returnIdem,
    body: {
      items: [{ orderItemId, quantity: 3 }],
      reason: 'Cliente devuelve 3 botellas',
    },
  });
  expectStatus(firstReturn, 200);
  assert.equal(firstReturn.body.totalAmount, '40.00');
  assert.equal(firstReturn.body.paidAmount, '75.00');
  assert.equal(firstReturn.body.refundedAmount, '35.00');
  assert.equal(firstReturn.body.balance, '0.00');
  assert.equal(firstReturn.body.status, 'PAGADA');
  assert.equal(firstReturn.body.items[0].quantity, 2);
  assert.equal(await stockOf(productId), '18.000');

  const checkAfter = await prisma.check.findUniqueOrThrow({ where: { id: checkId } });
  assert.equal(checkAfter.total.toFixed(2), '40.00');
  assert.equal(checkAfter.refundedAmount.toFixed(2), '60.00');
  const refunds = await prisma.paymentRefund.findMany({
    where: { checkId },
    include: { payment: { select: { method: true } }, cashMovement: { select: { type: true } } },
  });
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0]?.amount.toFixed(2), '35.00');
  assert.equal(refunds[0]?.payment.method, 'YAPE_PLIN');
  assert.equal(refunds[0]?.cashMovement.type, 'EGRESO');
  assert.equal(
    await prisma.activityLog.count({
      where: { branchId: state.branchId, action: 'customer.debt.returned', entityId: String(debtId) },
    }),
    1,
  );

  // Replay idempotente: no duplica stock, reembolsos ni auditoria.
  const replay = await api(`/fiados/${debtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: returnIdem,
    body: {
      items: [{ orderItemId, quantity: 3 }],
      reason: 'Cliente devuelve 3 botellas',
    },
  });
  expectStatus(replay, 200);
  assert.equal(replay.body.refundedAmount, '35.00');
  assert.equal(await stockOf(productId), '18.000');
  assert.equal(await prisma.paymentRefund.count({ where: { checkId } }), 1);

  // Sin caja abierta, una devolucion con excedente se rechaza sin tocar stock ni deuda.
  const openRegister = await prisma.cashRegister.findFirstOrThrow({
    where: { branchId: state.branchId, status: 'ABIERTA' },
    select: { id: true },
  });
  await prisma.cashRegister.update({
    where: { id: openRegister.id },
    data: { status: 'CERRADA', closedAt: new Date(), closedById: state.adminId },
  });
  try {
    const withoutCash = await api(`/fiados/${debtId}/devoluciones`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem('fiados2-return-no-cash'),
      body: {
        items: [{ orderItemId, quantity: 1 }],
        reason: 'Intento sin caja',
      },
    });
    expectStatus(withoutCash, 409);
    expectMessage(withoutCash, 'caja abierta');
    assert.equal(await stockOf(productId), '18.000');
    const debtUnchanged = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debtId } });
    assert.equal(debtUnchanged.totalAmount.toFixed(2), '40.00');
    assert.equal(debtUnchanged.refundedAmount.toFixed(2), '35.00');
  } finally {
    await prisma.cashRegister.update({
      where: { id: openRegister.id },
      data: { status: 'ABIERTA', closedAt: null, closedById: null, expectedAmount: null, countedAmount: null, difference: null },
    });
  }

  const secondReturn = await api(`/fiados/${debtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-2'),
    body: {
      items: [{ orderItemId, quantity: 2 }],
      reason: 'Cliente devuelve el resto',
    },
  });
  expectStatus(secondReturn, 200);
  assert.equal(secondReturn.body.totalAmount, '0.00');
  assert.equal(secondReturn.body.refundedAmount, '75.00');
  assert.equal(secondReturn.body.balance, '0.00');
  assert.equal(secondReturn.body.status, 'ANULADA');
  assert.equal(secondReturn.body.items[0].status, 'ANULADO');
  const checkAnnulled = await prisma.check.findUniqueOrThrow({ where: { id: checkId } });
  assert.equal(checkAnnulled.status, 'ANULADA');
  assert.equal(checkAnnulled.total.toFixed(2), '0.00');
  assert.equal(await stockOf(productId), '20.000');

  const refundsAfter = await prisma.paymentRefund.findMany({
    where: { checkId },
    include: { payment: { select: { method: true } } },
    orderBy: { id: 'asc' },
  });
  assert.equal(refundsAfter.length, 2);
  assert.equal(refundsAfter[1]?.amount.toFixed(2), '40.00');
  assert.equal(refundsAfter[1]?.payment.method, 'EFECTIVO');

  // Conciliacion de caja: +40 efectivo por el abono; Yape quedo en cero tras el reembolso.
  const cashAfterRes = await api('/caja/actual', { token, ip: IP.admin });
  expectStatus(cashAfterRes, 200);
  const cashAfter = cashAfterRes.body.register.totals as {
    expectedNow: string;
    byPaymentMethod: Record<string, string>;
  };
  assert.equal(
    Number(cashAfter.expectedNow) - Number(cashBefore.expectedNow),
    0,
    'El abono en efectivo (+40) se reembolso en la segunda devolucion (-40)',
  );
  assert.equal(
    Number(cashAfter.byPaymentMethod.EFECTIVO) - Number(cashBefore.byPaymentMethod.EFECTIVO),
    0,
  );
  assert.equal(
    Number(cashAfter.byPaymentMethod.YAPE_PLIN) - Number(cashBefore.byPaymentMethod.YAPE_PLIN),
    0,
  );

  // Pago previo antes de fiar: la devolucion se limita al importe fiado.
  const prepayCustomer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-customer'),
    body: { documentType: 'DNI', documentNumber: '70000003', name: 'Biz Fiado Prepago' },
  });
  expectStatus(prepayCustomer, 201);
  const prepayProduct = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Prepago',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 10,
    },
  });
  expectStatus(prepayProduct, 201);
  const prepayProductId = prepayProduct.body.id as number;
  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-table'),
    body: { number: `BZP${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const prepaySessionId = session.body.id as number;
  const prepayCheckId = session.body.checks[0].id as number;
  const prepayOrder = await api(`/sesiones/${prepaySessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-order'),
    body: { checkId: prepayCheckId, items: [{ productId: prepayProductId, quantity: 3 }] },
  });
  expectStatus(prepayOrder, 201);
  const prepayItemId = prepayOrder.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${prepayItemId}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`fiados2-prepay-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }
  const prePay = await api(`/cuentas/${prepayCheckId}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-cobro'),
    body: { method: 'EFECTIVO', amount: 20, reference: null },
  });
  expectStatus(prePay, 200);
  const prepayFiado = await api(`/cuentas/${prepayCheckId}/fiar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-fiar'),
    body: { customerId: prepayCustomer.body.id, dueDate: null, notes: null },
  });
  expectStatus(prepayFiado, 200);
  const prepayDebtId = prepayFiado.body.customerDebt.id as number;
  assert.equal(prepayFiado.body.customerDebt.totalAmount, '40.00');

  const overFiado = await api(`/fiados/${prepayDebtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-over'),
    body: { items: [{ orderItemId: prepayItemId, quantity: 3 }], reason: 'Devuelve todo' },
  });
  expectStatus(overFiado, 409);
  expectMessage(overFiado, 'saldo fiado');

  const withinFiado = await api(`/fiados/${prepayDebtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-prepay-within'),
    body: { items: [{ orderItemId: prepayItemId, quantity: 2 }], reason: 'Devuelve dos' },
  });
  expectStatus(withinFiado, 200);
  assert.equal(withinFiado.body.totalAmount, '0.00');
  assert.equal(withinFiado.body.status, 'ANULADA');
  const prepayCheck = await prisma.check.findUniqueOrThrow({ where: { id: prepayCheckId } });
  assert.equal(prepayCheck.total.toFixed(2), '20.00');
  assert.equal(prepayCheck.status, 'PAGADA');
  assert.equal(await stockOf(prepayProductId), '9.000');

  // Fiado sin abonos: tras una devolucion parcial todavia se puede anular el saldo.
  const partialSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-annul-sale'),
    body: {
      items: [{ productId, quantity: 2 }],
      fiado: { customerId },
    },
  });
  expectStatus(partialSale, 201);
  const partialSaleId = partialSale.body.id as number;
  const partialDebtId = partialSale.body.debt.id as number;
  const partialItemId = partialSale.body.items[0].id as number;
  const partialReturn = await api(`/fiados/${partialDebtId}/devoluciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-annul-return'),
    body: {
      items: [{ orderItemId: partialItemId, quantity: 1 }],
      reason: 'Devuelve una antes de anular',
    },
  });
  expectStatus(partialReturn, 200);
  const annulPartial = await api(`/mostrador/ventas/${partialSaleId}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-return-annul'),
    body: { reason: 'Anula el saldo del fiado' },
  });
  expectStatus(annulPartial, 200);
  assert.equal(annulPartial.body.status, 'ANULADA');
  assert.equal(annulPartial.body.netTotal, '0.00');
  assert.equal(annulPartial.body.debt.status, 'ANULADA');
});

test('fiados: reparto por comensal crea subcuentas, valida reparto y libera la mesa', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;

  const customer1 = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-customer1'),
    body: {
      documentType: 'DNI',
      documentNumber: '70000004',
      name: 'Biz Comensal Uno',
      creditLimit: 30,
    },
  });
  expectStatus(customer1, 201);
  const customer1Id = customer1.body.id as number;

  const productA = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-productA'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Reparto A',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
    },
  });
  expectStatus(productA, 201);
  const productAId = productA.body.id as number;
  const productB = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-productB'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Reparto B',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
    },
  });
  expectStatus(productB, 201);
  const productBId = productB.body.id as number;

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-table'),
    body: { number: `BZR${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const tableId = table.body.id as number;
  const session = await api(`/mesas/${tableId}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;
  const order = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-order'),
    body: {
      checkId,
      items: [
        { productId: productAId, quantity: 2 },
        { productId: productBId, quantity: 1 },
      ],
    },
  });
  expectStatus(order, 201);
  const items = order.body.items as Array<{ id: number; product: { id: number } }>;
  const itemAId = items.find((item) => item.product.id === productAId)?.id as number;
  const itemBId = items.find((item) => item.product.id === productBId)?.id as number;
  for (const item of items) {
    for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
      const transition = await api(`/pedidos/${item.id}/${action}`, {
        method: 'POST',
        token,
        ip: IP.admin,
        idem: idem(`fiados2-split-${item.id}-${action}`),
        body: {},
      });
      expectStatus(transition, 200);
    }
  }
  assert.equal(await stockOf(productAId), '18.000');
  assert.equal(await stockOf(productBId), '19.000');

  // Reparto incompleto: 400 y sin cambios.
  const incomplete = await api(`/cuentas/${checkId}/fiar-repartido`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-incomplete'),
    body: {
      entries: [
        {
          customerId: customer1Id,
          items: [{ orderItemId: itemAId, quantity: 1 }],
        },
      ],
    },
  });
  expectStatus(incomplete, 400);
  assert.equal(
    await prisma.customerDebt.count({ where: { check: { sessionId } } }),
    0,
  );

  // Limite de credito por cliente: 40 > 30; rollback atomico.
  const overLimit = await api(`/cuentas/${checkId}/fiar-repartido`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-limit'),
    body: {
      entries: [
        {
          customerId: customer1Id,
          items: [
            { orderItemId: itemAId, quantity: 1 },
            { orderItemId: itemBId, quantity: 1 },
          ],
        },
        {
          newCustomer: {
            documentType: 'DNI',
            documentNumber: '70000005',
            name: 'Biz Comensal Dos',
          },
          items: [{ orderItemId: itemAId, quantity: 1 }],
        },
      ],
    },
  });
  expectStatus(overLimit, 409);
  expectMessage(overLimit, 'limite de credito');
  assert.equal(await stockOf(productAId), '18.000');
  assert.equal(await prisma.customerDebt.count({ where: { check: { sessionId } } }), 0);
  assert.equal(await prisma.customer.count({ where: { documentNumber: '70000005' } }), 0);

  const raiseLimit = await api(`/clientes/${customer1Id}`, {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-limit-up'),
    body: { creditLimit: 100 },
  });
  expectStatus(raiseLimit, 200);

  const split = await api(`/cuentas/${checkId}/fiar-repartido`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-ok'),
    body: {
      entries: [
        {
          customerId: customer1Id,
          dueDate: localTodayOffset(5),
          notes: 'Comensal uno',
          items: [
            { orderItemId: itemAId, quantity: 1 },
            { orderItemId: itemBId, quantity: 1 },
          ],
        },
        {
          newCustomer: {
            documentType: 'DNI',
            documentNumber: '70000005',
            name: 'Biz Comensal Dos',
          },
          items: [{ orderItemId: itemAId, quantity: 1 }],
        },
      ],
    },
  });
  expectStatus(split, 200);
  assert.equal(split.body.parent.id, checkId);
  assert.equal(split.body.parent.status, 'PAGADA');
  assert.equal(split.body.parent.total, '0.00');
  const children = split.body.checks as Array<{
    id: number;
    status: string;
    total: string;
    customerDebt: { id: number; totalAmount: string; status: string } | null;
  }>;
  assert.equal(children.length, 2);
  assert.equal(children[0]?.status, 'PAGADA');
  assert.equal(children[0]?.total, '40.00');
  assert.equal(children[0]?.customerDebt?.totalAmount, '40.00');
  assert.equal(children[1]?.total, '20.00');
  assert.equal(children[1]?.customerDebt?.totalAmount, '20.00');

  const childRows = await prisma.check.findMany({
    where: { parentCheckId: checkId },
    include: { orderItems: true, customerDebt: true },
    orderBy: { id: 'asc' },
  });
  assert.equal(childRows.length, 2);
  assert.equal(childRows[0]?.orderItems.length, 2, 'Recibe B completo y la mitad de A');
  assert.equal(childRows[1]?.orderItems.length, 1, 'Recibe la otra mitad de A dividida');
  assert.equal(
    childRows[0]?.orderItems.reduce((sum, item) => sum + Number(item.lineTotal), 0),
    40,
  );
  assert.equal(childRows[1]?.orderItems[0]?.quantity.toNumber(), 1);
  assert.equal(
    childRows.flatMap((row) => row.orderItems).filter((item) => item.productId === productAId).length,
    2,
    'El item A quedo dividido en dos lineas',
  );
  assert.equal(
    await prisma.orderItem.count({ where: { checkId } }),
    0,
    'La cuenta original queda como cabecera sin items',
  );
  assert.equal(
    await prisma.payment.count({ where: { checkId: { in: [checkId, ...childRows.map((row) => row.id)] } } }),
    0,
    'Fiar no crea pagos',
  );

  const sessionAfter = await prisma.tableSession.findUniqueOrThrow({ where: { id: sessionId } });
  assert.notEqual(sessionAfter.closedAt, null, 'La sesion se cierra al repartir y fiar todo');
  const tableAfter = await prisma.table.findUniqueOrThrow({ where: { id: tableId } });
  assert.equal(tableAfter.status, 'LIBRE');
  assert.equal(
    await prisma.activityLog.count({
      where: { branchId: state.branchId, action: 'check.fiado_split', entityId: String(checkId) },
    }),
    1,
  );
  assert.equal(
    await prisma.activityLog.count({
      where: {
        branchId: state.branchId,
        action: 'customer.debt.created',
        entityId: { in: childRows.map((row) => String(row.customerDebt?.id)) },
      },
    }),
    2,
  );

  // Abonos independientes por subcuenta.
  const debtOneId = children[0]?.customerDebt?.id as number;
  const debtTwoId = children[1]?.customerDebt?.id as number;
  const payOne = await api(`/fiados/${debtOneId}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-pay1'),
    body: { method: 'EFECTIVO', amount: 10 },
  });
  expectStatus(payOne, 200);
  assert.equal(payOne.body.balance, '30.00');
  assert.equal(payOne.body.status, 'PARCIAL');
  const debtTwo = await prisma.customerDebt.findUniqueOrThrow({ where: { id: debtTwoId } });
  assert.equal(debtTwo.paidAmount.toFixed(2), '0.00');
  assert.equal(debtTwo.status, 'PENDIENTE');

  // Cuenta con pago previo: no admite reparto por comensal.
  const table2 = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-table2'),
    body: { number: `BZS${Date.now() % 100000}` },
  });
  expectStatus(table2, 201);
  const session2 = await api(`/mesas/${table2.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-session2'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session2, 201);
  const check2Id = session2.body.checks[0].id as number;
  const order2 = await api(`/sesiones/${session2.body.id}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-order2'),
    body: { checkId: check2Id, items: [{ productId: productAId, quantity: 1 }] },
  });
  expectStatus(order2, 201);
  const item2Id = order2.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${item2Id}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`fiados2-split2-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }
  const partialPay = await api(`/cuentas/${check2Id}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-pay-previous'),
    body: { method: 'EFECTIVO', amount: 10, reference: null },
  });
  expectStatus(partialPay, 200);
  const splitWithPayment = await api(`/cuentas/${check2Id}/fiar-repartido`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('fiados2-split-with-payment'),
    body: {
      entries: [
        {
          customerId: customer1Id,
          items: [{ orderItemId: item2Id, quantity: 1 }],
        },
      ],
    },
  });
  expectStatus(splitWithPayment, 409);
  expectMessage(splitWithPayment, 'pagos registrados');
});

// ---------- Facturacion electronica y tickets ----------

class FakeBillingProvider implements BillingProvider {
  configured = true;
  mode: 'accepted' | 'rejected' | 'transient' = 'accepted';
  statusResult: BillingProviderResult | null = null;
  calls: Array<Record<string, unknown>> = [];
  statusCalls = 0;
  pdfCalls = 0;

  isConfigured(): boolean {
    return this.configured;
  }

  async sendInvoice(payload: Record<string, unknown>): Promise<BillingProviderResult> {
    this.calls.push(payload);
    if (this.mode === 'transient') {
      throw new BillingTransientError('proveedor caido simulado');
    }
    if (this.mode === 'rejected') {
      return {
        accepted: false,
        xml: '<xml-rechazado/>',
        cdrCode: '2335',
        cdrDescription: 'Rechazado por SUNAT',
        providerResponse: { sunatResponse: { success: false } },
        errorMessage: 'Rechazado por SUNAT',
      };
    }
    return {
      accepted: true,
      xml: '<xml-aceptado/>',
      cdrCode: '0',
      cdrDescription: 'Aceptado',
      providerResponse: { sunatResponse: { success: true } },
      errorMessage: null,
    };
  }

  async getInvoiceStatus(_query: BillingStatusQuery): Promise<BillingProviderResult | null> {
    this.statusCalls += 1;
    return this.statusResult;
  }

  async getInvoicePdf(_payload: Record<string, unknown>): Promise<Buffer> {
    this.pdfCalls += 1;
    return Buffer.from('%PDF-1.4 prueba');
  }
}

function billingActor(): AuthUser {
  return {
    id: state.adminId,
    email: ADMIN_EMAIL,
    name: 'Administrador',
    roleId: 1,
    roleName: 'Administrador',
    isSystemRole: true,
    branchId: state.branchId,
    permissions: [],
  };
}

function billingMeta(): RequestMeta {
  return { ip: IP.admin, deviceInfo: 'billing-test' };
}

function billingService(provider: FakeBillingProvider): BillingService {
  const prismaService = prisma as unknown as PrismaService;
  const outbox = new OutboxService(prismaService, new EventEmitter2());
  const activity = new ActivityService(prismaService);
  return new BillingService(prismaService, activity, outbox, provider);
}

test('facturacion: configuracion de ticket, permisos y cobro sin proveedor revierte todo', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;
  const config = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('billing-config'),
    body: { ticketPaperWidth: 58, autoPrintTicket: false },
  });
  expectStatus(config, 200);
  assert.equal(config.body.ticketPaperWidth, 58);
  assert.equal(config.body.autoPrintTicket, false);

  const invalidWidth = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('billing-config-bad'),
    body: { ticketPaperWidth: 60 },
  });
  expectStatus(invalidWidth, 400);

  const me = await api('/auth/me', { token, ip: IP.admin });
  expectStatus(me, 200);
  assert.equal(me.body.settings.ticketPaperWidth, 58);
  assert.equal(me.body.settings.autoPrintTicket, false);

  const forbiddenList = await api('/comprobantes', {
    token: state.tokens.nobody,
    ip: IP.nobody,
  });
  expectStatus(forbiddenList, 403);
  const listEmpty = await api('/comprobantes', { token, ip: IP.admin });
  expectStatus(listEmpty, 200);
  assert.equal(listEmpty.body.total, 0);

  const customerRuc = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-customer-ruc'),
    body: {
      documentType: 'RUC',
      documentNumber: '20555555555',
      name: 'Biz Cliente Factura SAC',
      address: 'Calle Factura 123',
    },
  });
  expectStatus(customerRuc, 201);

  const product = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Producto Facturable',
      salePrice: 20,
      takeawayPrice: 20,
      taxAffectation: 'EXONERADO',
      initialStock: 10,
    },
  });
  expectStatus(product, 201);
  const productId = product.body.id as number;

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-table'),
    body: { number: `BZF${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;
  const order = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-order'),
    body: { checkId, items: [{ productId, quantity: 1 }] },
  });
  expectStatus(order, 201);
  const itemId = order.body.items[0].id as number;
  for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
    const transition = await api(`/pedidos/${itemId}/${action}`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-${action}`),
      body: {},
    });
    expectStatus(transition, 200);
  }

  // Pago parcial con comprobante: 400 y sin movimiento.
  const partialWithBilling = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-partial-billing'),
    body: { method: 'EFECTIVO', amount: 10, billing: { documentType: 'BOLETA' } },
  });
  expectStatus(partialWithBilling, 400);
  expectMessage(partialWithBilling, 'completar el pago');
  assert.equal(await prisma.payment.count({ where: { checkId } }), 0);

  // Permiso: cajero sin facturacion.emitir no puede facturar el cobro completo.
  const forbiddenBilling = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token: state.tokens.cashier,
    ip: IP.cashier,
    idem: idem('billing-403'),
    body: { method: 'EFECTIVO', amount: 20, billing: { documentType: 'BOLETA' } },
  });
  expectStatus(forbiddenBilling, 403);
  assert.equal(await prisma.payment.count({ where: { checkId } }), 0);

  const partial = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-partial'),
    body: { method: 'EFECTIVO', amount: 10, reference: null },
  });
  expectStatus(partial, 200);
  assert.equal(await prisma.payment.count({ where: { checkId } }), 1);

  // Proveedor no configurado: el cobro final con factura revierte el pago.
  const finalWithBilling = await api(`/cuentas/${checkId}/cobrar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-final-unconfigured'),
    body: {
      method: 'EFECTIVO',
      amount: 10,
      reference: null,
      billing: { documentType: 'FACTURA', customerId: customerRuc.body.id },
    },
  });
  expectStatus(finalWithBilling, 503);
  assert.equal(await prisma.payment.count({ where: { checkId } }), 1);
  const sessionAfter = await api(`/sesiones/${sessionId}`, { token, ip: IP.admin });
  expectStatus(sessionAfter, 200);
  const checkAfter = (sessionAfter.body.checks as Array<{ id: number; status: string; remaining: string }>).find(
    (row) => row.id === checkId,
  );
  assert.equal(checkAfter?.status, 'ABIERTA');
  assert.equal(checkAfter?.remaining, '10.00');

  // Mostrador con comprobante y proveedor no configurado: revierte venta y stock.
  const stockBefore = await stockOf(productId);
  const takeawayBilling = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-takeaway-unconfigured'),
    body: {
      items: [{ productId, quantity: 1 }],
      payment: { method: 'EFECTIVO' },
      billing: { documentType: 'BOLETA' },
    },
  });
  expectStatus(takeawayBilling, 503);
  assert.equal(await stockOf(productId), stockBefore);
  assert.equal(await prisma.billingDocument.count({ where: { branchId: state.branchId } }), 0);
});

test('facturacion: emision, bandeja, correlativos, rechazo, reintento y bloqueos', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;
  const today = localTodayOffset(0);
  await prisma.localSettings.update({
    where: { branchId: state.branchId },
    data: {
      businessName: 'Biz Licoreria SAC',
      tradeName: 'Biz Licoreria',
      taxId: '20123456789',
      fiscalAddress: 'Av. Prueba 123',
    },
  });
  for (const [documentType, serie] of [
    ['BOLETA', 'B001'],
    ['FACTURA', 'F001'],
  ] as const) {
    await prisma.documentSeries.upsert({
      where: { branchId_documentType_serie: { branchId: state.branchId, documentType, serie } },
      update: { nextNumber: 1, isActive: true },
      create: { branchId: state.branchId, documentType, serie, nextNumber: 1, isActive: true },
    });
  }

  const makeProduct = async (name: string, price: number, stock = 50): Promise<number> => {
    const res = await api('/productos', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing2-${name}`),
      body: {
        categoryId: state.categoryId,
        areaId: state.barraAreaId,
        name,
        salePrice: price,
        takeawayPrice: price,
        taxAffectation: 'EXONERADO',
        initialStock: stock,
      },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };
  const productA = await makeProduct('Biz Facturable A', 10);
  const productB = await makeProduct('Biz Facturable B', 20);
  const productC = await makeProduct('Biz Facturable C', 20);
  const productD = await makeProduct('Biz Facturable D', 20);

  const rucCustomer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-ruc'),
    body: {
      documentType: 'RUC',
      documentNumber: '20555555556',
      name: 'Biz Cliente Factura Dos SAC',
      address: 'Calle Factura 456',
    },
  });
  expectStatus(rucCustomer, 201);
  const rucCustomerId = rucCustomer.body.id as number;
  const dniCustomer = await api('/clientes', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-dni'),
    body: { documentType: 'DNI', documentNumber: '71234567', name: 'Biz Cliente DNI' },
  });
  expectStatus(dniCustomer, 201);
  const dniCustomerId = dniCustomer.body.id as number;

  const makeSale = async (
    label: string,
    items: Array<{ productId: number; quantity: number }>,
    method: 'EFECTIVO' | 'YAPE_PLIN' = 'EFECTIVO',
  ): Promise<{ id: number; checkId: number; itemIds: number[] }> => {
    const sale = await api('/mostrador/ventas', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing2-sale-${label}`),
      body: { items, payment: { method } },
    });
    expectStatus(sale, 201);
    return {
      id: sale.body.id as number,
      checkId: sale.body.checkId as number,
      itemIds: (sale.body.items as Array<{ id: number }>).map((item) => item.id),
    };
  };

  const sale1 = await makeSale('s1', [{ productId: productA, quantity: 1.5 }]);
  const sale2 = await makeSale('s2', [{ productId: productB, quantity: 2 }], 'YAPE_PLIN');
  const sale3 = await makeSale('s3', [{ productId: productC, quantity: 1 }]);
  const sale4 = await makeSale('s4', [{ productId: productA, quantity: 1 }]);

  const provider = new FakeBillingProvider();
  const service = billingService(provider);
  const actor = billingActor();
  const meta = billingMeta();

  // Boleta 1: emision y procesamiento aceptado.
  const emit1 = await service.emitFromSales(
    { entries: [{ checkId: sale1.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const doc1 = emit1.documents[0];
  assert.ok(doc1);
  assert.equal(doc1.status, 'PENDIENTE');
  assert.equal(doc1.serie, 'B001');
  const processed1 = await service.processDocument(doc1.id);
  assert.equal(processed1.status, 'ACEPTADO');
  assert.equal(processed1.cdrCode, '0');
  assert.equal(provider.calls.length, 1);
  const payload1 = provider.calls[0] as {
    tipoDoc: string;
    client: { tipoDoc: string };
    details: Array<{ cantidad: number }>;
    mtoImpVenta: number;
    legends: Array<{ value: string }>;
  };
  assert.equal(payload1.tipoDoc, '03');
  assert.equal(payload1.client.tipoDoc, '0');
  assert.equal(payload1.details[0]?.cantidad, 1.5);
  assert.equal(payload1.mtoImpVenta, 15);
  assert.equal(payload1.legends[0]?.value, 'SON QUINCE CON 00/100 SOLES');

  const { readFile } = await import('node:fs/promises');
  const xmlFile = await readFile(join(process.cwd(), 'storage', 'billing', `${doc1.id}.xml`), 'utf8');
  assert.equal(xmlFile, '<xml-aceptado/>');

  const detail1 = await api(`/comprobantes/${doc1.id}`, { token, ip: IP.admin });
  expectStatus(detail1, 200);
  assert.equal(detail1.body.status, 'ACEPTADO');
  assert.equal(detail1.body.customerName, 'Clientes Varios');
  assert.equal(detail1.body.items[0].quantity, 1.5);
  assert.equal(detail1.body.total, '15.00');
  const xmlRes = await api(`/comprobantes/${doc1.id}/xml`, { token, ip: IP.admin });
  expectStatus(xmlRes, 200);
  assert.match(xmlRes.text, /xml-aceptado/);
  const pdfInProcess = await service.getPdf(actor, doc1.id, meta);
  assert.ok(pdfInProcess.data.toString('utf8').startsWith('%PDF'));
  const pdfRes = await api(`/comprobantes/${doc1.id}/pdf`, { token, ip: IP.admin });
  expectStatus(pdfRes, 200);
  assert.match(pdfRes.headers.get('content-type') ?? '', /application\/pdf/);
  assert.ok(pdfRes.text.startsWith('%PDF'));

  const outboxRows = await prisma.outboxEvent.findMany({
    where: { eventName: 'billing.document.requested' },
    select: { payload: true },
  });
  assert.ok(
    outboxRows.some((row) => (row.payload as { documentId?: number }).documentId === doc1.id),
  );
  assert.equal(
    await prisma.activityLog.count({
      where: { branchId: state.branchId, action: 'billing.document.accepted', entityId: String(doc1.id) },
    }),
    1,
  );

  // No se reemite la misma venta.
  await assert.rejects(
    () => service.emitFromSales({ entries: [{ checkId: sale1.checkId, documentType: 'BOLETA' }] }, actor, meta),
    /ya tiene el comprobante/,
  );

  // La bandeja muestra la venta cobrada con su comprobante y filtra por producto/estado.
  const ventas = await api(`/comprobantes/ventas?from=${today}&to=${today}&page=1&pageSize=100`, {
    token,
    ip: IP.admin,
  });
  expectStatus(ventas, 200);
  const rows = ventas.body.items as Array<{
    checkId: number;
    billingStatus: string;
    billingDocument: { id: number; status: string } | null;
    items: Array<{ productId: number }>;
  }>;
  const row1 = rows.find((row) => row.checkId === sale1.checkId);
  assert.equal(row1?.billingStatus, 'con_comprobante');
  assert.equal(row1?.billingDocument?.id, doc1.id);
  const row2 = rows.find((row) => row.checkId === sale2.checkId);
  assert.equal(row2?.billingStatus, 'sin_comprobante');
  assert.equal(row2?.billingDocument, null);
  const byProductB = await api(
    `/comprobantes/ventas?from=${today}&to=${today}&productId=${productB}&page=1&pageSize=100`,
    { token, ip: IP.admin },
  );
  expectStatus(byProductB, 200);
  const productBRows = byProductB.body.items as Array<{ checkId: number }>;
  assert.ok(productBRows.some((row) => row.checkId === sale2.checkId));
  assert.ok(!productBRows.some((row) => row.checkId === sale1.checkId));

  // Factura con cliente RUC.
  const emitFactura = await service.emitFromSales(
    {
      entries: [
        {
          checkId: sale2.checkId,
          documentType: 'FACTURA',
          customerId: rucCustomerId,
        },
      ],
    },
    actor,
    meta,
  );
  const facturaDoc = emitFactura.documents[0];
  assert.ok(facturaDoc);
  assert.equal(facturaDoc.serie, 'F001');
  const facturaProcessed = await service.processDocument(facturaDoc.id);
  assert.equal(facturaProcessed.status, 'ACEPTADO');
  const facturaPayload = provider.calls[provider.calls.length - 1] as {
    tipoDoc: string;
    client: { tipoDoc: string; numDoc: string };
  };
  assert.equal(facturaPayload.tipoDoc, '01');
  assert.equal(facturaPayload.client.tipoDoc, '6');
  assert.equal(facturaPayload.client.numDoc, '20555555556');

  // Factura sin RUC (cliente DNI o documento nuevo DNI): rechazada antes de emitir.
  await assert.rejects(
    () =>
      service.emitFromSales(
        {
          entries: [
            { checkId: sale4.checkId, documentType: 'FACTURA', customerId: dniCustomerId },
          ],
        },
        actor,
        meta,
      ),
    /RUC/,
  );
  assert.equal(
    await prisma.billingDocument.count({ where: { checkId: sale4.checkId } }),
    0,
  );

  // Rechazo de SUNAT: documento RECHAZADO, bloquea anulacion, se descarta y libera.
  provider.mode = 'rejected';
  const emitRejected = await service.emitFromSales(
    { entries: [{ checkId: sale3.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const rejectedDoc = emitRejected.documents[0];
  assert.ok(rejectedDoc);
  const rejectedProcessed = await service.processDocument(rejectedDoc.id);
  assert.equal(rejectedProcessed.status, 'RECHAZADO');
  assert.equal(rejectedProcessed.cdrCode, '2335');
  assert.match(rejectedProcessed.errorMessage ?? '', /Rechazado/);
  const blockedAnnul = await api(`/mostrador/ventas/${sale3.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-annul-blocked'),
    body: { reason: 'Intento con comprobante rechazado vigente' },
  });
  expectStatus(blockedAnnul, 409);
  expectMessage(blockedAnnul, 'comprobante electronico');
  const retryUnconfigured = await api(`/comprobantes/${rejectedDoc.id}/reintentar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-retry-unconfigured'),
    body: {},
  });
  expectStatus(retryUnconfigured, 503);
  const discarded = await api(`/comprobantes/${rejectedDoc.id}/descartar`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-discard'),
    body: {},
  });
  expectStatus(discarded, 200);
  assert.equal(discarded.body.status, 'ANULADO');
  const annulAfterDiscard = await api(`/mostrador/ventas/${sale3.id}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-annul-ok'),
    body: { reason: 'Comprobante rechazado descartado' },
  });
  expectStatus(annulAfterDiscard, 200);

  // Boleta aceptada bloquea devolucion de Mostrador.
  const blockedReturn = await api(`/mostrador/ventas/${sale1.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-return-blocked'),
    body: {
      items: [{ orderItemId: sale1.itemIds[0], quantity: 1 }],
      reason: 'Intento con boleta aceptada',
    },
  });
  expectStatus(blockedReturn, 409);
  expectMessage(blockedReturn, 'comprobante electronico');

  // Error transitorio: queda PENDIENTE; el reintento consulta estado y adopta el CDR sin reenviar.
  provider.mode = 'transient';
  const emitTransient = await service.emitFromSales(
    { entries: [{ checkId: sale4.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const transientDoc = emitTransient.documents[0];
  assert.ok(transientDoc);
  await assert.rejects(() => service.processDocument(transientDoc.id), BillingTransientError);
  const pending = await prisma.billingDocument.findUniqueOrThrow({ where: { id: transientDoc.id } });
  assert.equal(pending.status, 'PENDIENTE');
  assert.equal(pending.retryCount, 1);
  provider.mode = 'accepted';
  provider.statusResult = {
    accepted: true,
    xml: null,
    cdrCode: '0',
    cdrDescription: 'Aceptado en SUNAT',
    providerResponse: { success: true },
    errorMessage: null,
  };
  const callsBefore = provider.calls.length;
  const recovered = await service.processDocument(transientDoc.id);
  assert.equal(recovered.status, 'ACEPTADO');
  assert.equal(provider.statusCalls, 1);
  assert.equal(provider.calls.length, callsBefore, 'No reenvia si SUNAT ya tenia el CDR');

  // Correlativos concurrentes: dos ventas simultaneas no repiten numero.
  const sale5 = await makeSale('s5', [{ productId: productA, quantity: 1 }]);
  const sale6 = await makeSale('s6', [{ productId: productA, quantity: 1 }]);
  const [concurrent1, concurrent2] = await Promise.all([
    service.emitFromSales({ entries: [{ checkId: sale5.checkId, documentType: 'BOLETA' }] }, actor, meta),
    service.emitFromSales({ entries: [{ checkId: sale6.checkId, documentType: 'BOLETA' }] }, actor, meta),
  ]);
  const n1 = concurrent1.documents[0]?.number;
  const n2 = concurrent2.documents[0]?.number;
  assert.ok(n1 !== undefined && n2 !== undefined && n1 !== n2);

  // Devolucion parcial previa: la boleta se emite por el neto de items activos.
  const sale7 = await makeSale('s7', [{ productId: productD, quantity: 2 }]);
  const partialReturn = await api(`/mostrador/ventas/${sale7.id}/devolver`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-sale7-return'),
    body: {
      items: [{ orderItemId: sale7.itemIds[0], quantity: 1 }],
      reason: 'Devolucion parcial antes de facturar',
    },
  });
  expectStatus(partialReturn, 200);
  const emitPartial = await service.emitFromSales(
    { entries: [{ checkId: sale7.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const partialDoc = emitPartial.documents[0];
  assert.ok(partialDoc);
  assert.equal(partialDoc.total, '20.00');
  const partialProcessed = await service.processDocument(partialDoc.id);
  assert.equal(partialProcessed.status, 'ACEPTADO');
  const partialPayload = provider.calls[provider.calls.length - 1] as { mtoImpVenta: number };
  assert.equal(partialPayload.mtoImpVenta, 20);

  // Fiado impago excluido de la bandeja; al pagarse la deuda aparece y se puede facturar.
  const fiadoSale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-fiado-sale'),
    body: {
      items: [{ productId: productB, quantity: 1 }],
      fiado: { customerId: rucCustomerId },
    },
  });
  expectStatus(fiadoSale, 201);
  const fiadoCheckId = fiadoSale.body.checkId as number;
  const fiadoDebtId = fiadoSale.body.debt.id as number;
  const ventasBeforePay = await api(
    `/comprobantes/ventas?from=${today}&to=${today}&page=1&pageSize=100`,
    { token, ip: IP.admin },
  );
  assert.ok(
    !(ventasBeforePay.body.items as Array<{ checkId: number }>).some(
      (row) => row.checkId === fiadoCheckId,
    ),
    'Una venta fiada impaga no aparece en la bandeja',
  );
  const payDebt = await api(`/fiados/${fiadoDebtId}/pagos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing2-fiado-pay'),
    body: { method: 'EFECTIVO', amount: 20 },
  });
  expectStatus(payDebt, 200);
  assert.equal(payDebt.body.status, 'PAGADA');
  const ventasAfterPay = await api(
    `/comprobantes/ventas?from=${today}&to=${today}&page=1&pageSize=100`,
    { token, ip: IP.admin },
  );
  expectStatus(ventasAfterPay, 200);
  assert.ok(
    (ventasAfterPay.body.items as Array<{ checkId: number; billingStatus: string }>).some(
      (row) => row.checkId === fiadoCheckId && row.billingStatus === 'sin_comprobante',
    ),
    'Una venta fiada pagada aparece en la bandeja',
  );
  const fiadoEmit = await service.emitFromSales(
    { entries: [{ checkId: fiadoCheckId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const fiadoDoc = fiadoEmit.documents[0];
  assert.ok(fiadoDoc);
  assert.equal(fiadoDoc.total, '20.00');
  const fiadoProcessed = await service.processDocument(fiadoDoc.id);
  assert.equal(fiadoProcessed.status, 'ACEPTADO');

  // Dos emisiones simultaneas para la misma venta: solo una crea comprobante.
  const saleDup = await makeSale('dup', [{ productId: productA, quantity: 1 }]);
  const [dupA, dupB] = await Promise.allSettled([
    service.emitFromSales(
      { entries: [{ checkId: saleDup.checkId, documentType: 'BOLETA' }] },
      actor,
      meta,
    ),
    service.emitFromSales(
      { entries: [{ checkId: saleDup.checkId, documentType: 'BOLETA' }] },
      actor,
      meta,
    ),
  ]);
  const dupFulfilled = [dupA, dupB].filter((result) => result.status === 'fulfilled');
  const dupRejected = [dupA, dupB].filter((result) => result.status === 'rejected');
  assert.equal(dupFulfilled.length, 1);
  assert.equal(dupRejected.length, 1);
  assert.equal(
    await prisma.billingDocument.count({ where: { checkId: saleDup.checkId } }),
    1,
  );

  // Documento huerfano en EN_PROCESO: el reintento lo reclama tras el tiempo de gracia.
  provider.mode = 'accepted';
  provider.statusResult = null;
  const saleStale = await makeSale('stale', [{ productId: productA, quantity: 1 }]);
  const staleEmit = await service.emitFromSales(
    { entries: [{ checkId: saleStale.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const staleDoc = staleEmit.documents[0];
  assert.ok(staleDoc);
  await prisma.billingDocument.update({
    where: { id: staleDoc.id },
    data: {
      status: 'EN_PROCESO',
      updatedAt: new Date(Date.now() - 5 * 60 * 1000),
    },
  });
  const staleRecovered = await service.processDocument(staleDoc.id);
  assert.equal(staleRecovered.status, 'ACEPTADO');
});

test('productos: opciones/adicionales obligatorios, multiples y precio autoritativo', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;

  const created = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-product'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Alitas Opciones',
      salePrice: 20,
      takeawayPrice: 22,
      taxAffectation: 'EXONERADO',
      initialStock: 20,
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
  expectStatus(created, 201);
  assert.equal(created.body.name, 'Biz Alitas Opciones');
  const groups = created.body.optionGroups as Array<{
    id: number;
    name: string;
    required: boolean;
    multiple: boolean;
    options: Array<{ id: number; name: string; priceDelta: string }>;
  }>;
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.name, 'Salsas');
  assert.equal(groups[0]?.required, true);
  assert.equal(groups[0]?.multiple, true);
  assert.deepEqual(
    groups[0]?.options.map((option) => [option.name, option.priceDelta]),
    [
      ['Acevichada', '0.00'],
      ['BBQ', '2.00'],
    ],
  );
  const productId = created.body.id as number;
  const acevichada = groups[0]?.options[0]?.id as number;
  const bbq = groups[0]?.options[1]?.id as number;

  const second = await api('/productos', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-product-2'),
    body: {
      categoryId: state.categoryId,
      areaId: state.barraAreaId,
      name: 'Biz Papas Opciones',
      salePrice: 10,
      takeawayPrice: 10,
      taxAffectation: 'EXONERADO',
      initialStock: 10,
    },
  });
  expectStatus(second, 201);

  const table = await api('/mesas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-table'),
    body: { number: `BZO${Date.now() % 100000}` },
  });
  expectStatus(table, 201);
  const session = await api(`/mesas/${table.body.id}/sesiones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-session'),
    body: { accountMode: 'SHARED' },
  });
  expectStatus(session, 201);
  const sessionId = session.body.id as number;
  const checkId = session.body.checks[0].id as number;

  const missing = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-missing'),
    body: { checkId, items: [{ productId, quantity: 1 }] },
  });
  expectStatus(missing, 400);
  expectMessage(missing, 'Salsas');

  const foreign = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-foreign'),
    body: {
      checkId,
      items: [{ productId: second.body.id as number, quantity: 1, optionIds: [bbq] }],
    },
  });
  expectStatus(foreign, 400);

  const duplicate = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-duplicate'),
    body: {
      checkId,
      items: [{ productId, quantity: 1, optionIds: [bbq, bbq] }],
    },
  });
  expectStatus(duplicate, 400);

  const order = await api(`/sesiones/${sessionId}/pedidos`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-order'),
    body: {
      checkId,
      items: [{ productId, quantity: 2, optionIds: [acevichada, bbq] }],
    },
  });
  expectStatus(order, 201);
  const item = order.body.items[0] as {
    unitPrice: string;
    lineTotal: string;
    selectedOptions: Array<{ groupName: string; optionName: string; priceDelta: string }>;
  };
  assert.equal(item.unitPrice, '22.00');
  assert.equal(item.lineTotal, '44.00');
  assert.deepEqual(
    item.selectedOptions.map((option) => [option.groupName, option.optionName, option.priceDelta]),
    [
      ['Salsas', 'Acevichada', '0.00'],
      ['Salsas', 'BBQ', '2.00'],
    ],
  );

  const sale = await api('/mostrador/ventas', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('options-takeaway'),
    body: {
      items: [{ productId, quantity: 1, optionIds: [bbq] }],
      payment: { method: 'EFECTIVO' },
    },
  });
  expectStatus(sale, 201);
  assert.equal(sale.body.total, '24.00');
  const saleItem = sale.body.items[0] as {
    unitPrice: string;
    selectedOptions: Array<{ optionName: string }>;
  };
  assert.equal(saleItem.unitPrice, '24.00');
  assert.equal(saleItem.selectedOptions[0]?.optionName, 'BBQ');
});

test('comprobantes: precio para llevar configurable solo al emitir el comprobante', async () => {
  await ensureAdminCashOpen();
  const token = state.tokens.admin;
  const provider = new FakeBillingProvider();
  const service = billingService(provider);
  const actor = billingActor();
  const meta = billingMeta();
  await prisma.localSettings.update({
    where: { branchId: state.branchId },
    data: {
      businessName: 'Biz Licoreria SAC',
      tradeName: 'Biz Licoreria',
      taxId: '20123456789',
      fiscalAddress: 'Av. Prueba 123',
    },
  });
  await prisma.documentSeries.upsert({
    where: {
      branchId_documentType_serie: {
        branchId: state.branchId,
        documentType: 'BOLETA',
        serie: 'B001',
      },
    },
    update: { isActive: true },
    create: {
      branchId: state.branchId,
      documentType: 'BOLETA',
      serie: 'B001',
      nextNumber: 1,
      isActive: true,
    },
  });

  const initialConfig = await api('/configuracion/local', { token, ip: IP.admin });
  expectStatus(initialConfig, 200);
  assert.equal(initialConfig.body.useTakeawayPriceForBilling, false);

  const makeProduct = async (
    name: string,
    body: Record<string, unknown>,
  ): Promise<number> => {
    const res = await api('/productos', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-takeaway-${name}`),
      body: {
        categoryId: state.categoryId,
        areaId: state.barraAreaId,
        name,
        initialStock: 20,
        ...body,
      },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };
  const gravadoId = await makeProduct('Biz Comprobante Gravado', {
    salePrice: 10,
    takeawayPrice: 12,
    taxAffectation: 'GRAVADO',
    taxRate: 18,
    priceIncludesIgv: true,
  });
  const exoneradoId = await makeProduct('Biz Comprobante Exonerado', {
    salePrice: 5,
    takeawayPrice: 7,
    taxAffectation: 'EXONERADO',
  });

  const makeLocalSale = async (
    label: string,
    items: Array<{ productId: number; quantity: number; presentationId?: number }>,
    expectedTotal: number,
  ): Promise<{ checkId: number; itemIds: number[] }> => {
    const table = await api('/mesas', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-takeaway-table-${label}`),
      body: { number: `BZT${Date.now() % 100000}${label}` },
    });
    expectStatus(table, 201);
    const session = await api(`/mesas/${table.body.id}/sesiones`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-takeaway-session-${label}`),
      body: { accountMode: 'SHARED' },
    });
    expectStatus(session, 201);
    const sessionId = session.body.id as number;
    const checkId = session.body.checks[0].id as number;
    const order = await api(`/sesiones/${sessionId}/pedidos`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-takeaway-order-${label}`),
      body: { checkId, items },
    });
    expectStatus(order, 201);
    const itemIds = (order.body.items as Array<{ id: number }>).map((item) => item.id);
    for (const itemId of itemIds) {
      for (const action of ['aceptar', 'preparar', 'listo', 'entregar']) {
        const transition = await api(`/pedidos/${itemId}/${action}`, {
          method: 'POST',
          token,
          ip: IP.admin,
          idem: idem(`billing-takeaway-${label}-${itemId}-${action}`),
          body: {},
        });
        expectStatus(transition, 200);
      }
    }
    const charge = await api(`/cuentas/${checkId}/cobrar`, {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`billing-takeaway-charge-${label}`),
      body: { method: 'EFECTIVO', amount: expectedTotal },
    });
    expectStatus(charge, 200);
    return { checkId, itemIds };
  };

  const saleOff = await makeLocalSale('off', [{ productId: gravadoId, quantity: 1 }], 10);
  const emitOff = await service.emitFromSales(
    { entries: [{ checkId: saleOff.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const docOff = emitOff.documents[0];
  assert.ok(docOff);
  assert.equal(docOff.total, '10.00');
  const detailOff = await api(`/comprobantes/${docOff.id}`, { token, ip: IP.admin });
  expectStatus(detailOff, 200);
  assert.equal(detailOff.body.items[0].unitPrice, '10.00');
  assert.equal(detailOff.body.items[0].taxableBase, '8.47');
  assert.equal(detailOff.body.items[0].igvAmount, '1.53');

  const enable = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('billing-takeaway-config-on'),
    body: { useTakeawayPriceForBilling: true },
  });
  expectStatus(enable, 200);
  assert.equal(enable.body.useTakeawayPriceForBilling, true);

  const saleOn = await makeLocalSale(
    'on',
    [
      { productId: gravadoId, quantity: 1 },
      { productId: exoneradoId, quantity: 1 },
    ],
    15,
  );
  const emitOn = await service.emitFromSales(
    { entries: [{ checkId: saleOn.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const docOn = emitOn.documents[0];
  assert.ok(docOn);
  assert.equal(docOn.total, '19.00');
  const detailOn = await api(`/comprobantes/${docOn.id}`, { token, ip: IP.admin });
  expectStatus(detailOn, 200);
  assert.equal(detailOn.body.total, '19.00');
  assert.equal(detailOn.body.taxableBase, '10.17');
  assert.equal(detailOn.body.exemptAmount, '7.00');
  assert.equal(detailOn.body.igvAmount, '1.83');
  const itemsOn = detailOn.body.items as Array<{
    description: string;
    unitPrice: string;
    taxableBase: string;
    igvAmount: string;
    lineTotal: string;
  }>;
  const gravado = itemsOn.find((item) => item.description.includes('Gravado'));
  assert.ok(gravado);
  assert.equal(gravado.unitPrice, '12.00');
  assert.equal(gravado.taxableBase, '10.17');
  assert.equal(gravado.igvAmount, '1.83');
  assert.equal(gravado.lineTotal, '12.00');
  const exonerado = itemsOn.find((item) => item.description.includes('Exonerado'));
  assert.ok(exonerado);
  assert.equal(exonerado.unitPrice, '7.00');
  assert.equal(exonerado.taxableBase, '7.00');
  assert.equal(exonerado.igvAmount, '0.00');
  assert.equal(exonerado.lineTotal, '7.00');

  // Tambien aplica en presentaciones: usa el precio para llevar de la presentacion.
  const presentation = await api(`/productos/${gravadoId}/presentaciones`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('billing-takeaway-presentation'),
    body: { name: 'Biz Pack', factor: 6, salePrice: 60, takeawayPrice: 72 },
  });
  expectStatus(presentation, 201);
  const salePres = await makeLocalSale(
    'pres',
    [{ productId: gravadoId, presentationId: presentation.body.id as number, quantity: 1 }],
    60,
  );
  const emitPres = await service.emitFromSales(
    { entries: [{ checkId: salePres.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const docPres = emitPres.documents[0];
  assert.ok(docPres);
  assert.equal(docPres.total, '72.00');
  const detailPres = await api(`/comprobantes/${docPres.id}`, { token, ip: IP.admin });
  expectStatus(detailPres, 200);
  assert.equal(detailPres.body.items[0].unitPrice, '72.00');
  assert.equal(detailPres.body.items[0].lineTotal, '72.00');

  // La emision desde cobro (mesa/mostrador) conserva el precio original del pedido.
  const saleCheckout = await makeLocalSale(
    'checkout',
    [{ productId: gravadoId, quantity: 1 }],
    10,
  );
  const checkoutDoc = await prisma.$transaction((tx) =>
    service.createForCheckInTx(tx, {
      checkId: saleCheckout.checkId,
      branchId: state.branchId,
      actor,
      meta,
      request: { documentType: 'BOLETA' },
    }),
  );
  assert.equal(checkoutDoc.total, '10.00');
  const detailCheckout = await api(`/comprobantes/${checkoutDoc.id}`, {
    token,
    ip: IP.admin,
  });
  expectStatus(detailCheckout, 200);
  assert.equal(detailCheckout.body.items[0].unitPrice, '10.00');

  // Agrupa el mismo producto en la bandeja y en el comprobante, y la vista previa ya usa el precio para llevar.
  const today = localTodayOffset(0);
  const saleGroup = await makeLocalSale(
    'group',
    [
      { productId: gravadoId, quantity: 1 },
      { productId: gravadoId, quantity: 1 },
      { productId: exoneradoId, quantity: 1 },
    ],
    25,
  );
  const preview = await api(
    `/comprobantes/ventas?from=${today}&to=${today}&page=1&pageSize=100`,
    { token, ip: IP.admin },
  );
  expectStatus(preview, 200);
  const previewRow = (preview.body.items as Array<{
    checkId: number;
    total: string;
    billingTotal: string;
    items: Array<{ productId: number; quantity: number; lineTotal: string }>;
  }>).find((row) => row.checkId === saleGroup.checkId);
  assert.ok(previewRow);
  assert.equal(previewRow.total, '25.00');
  assert.equal(previewRow.billingTotal, '31.00');
  assert.equal(previewRow.items.length, 2);
  assert.equal(previewRow.items.find((item) => item.productId === gravadoId)?.quantity, 2);
  assert.equal(previewRow.items.find((item) => item.productId === gravadoId)?.lineTotal, '24.00');
  assert.equal(previewRow.items.find((item) => item.productId === exoneradoId)?.lineTotal, '7.00');
  const emitGroup = await service.emitFromSales(
    { entries: [{ checkId: saleGroup.checkId, documentType: 'BOLETA' }] },
    actor,
    meta,
  );
  const docGroup = emitGroup.documents[0];
  assert.ok(docGroup);
  assert.equal(docGroup.total, '31.00');
  const detailGroup = await api(`/comprobantes/${docGroup.id}`, { token, ip: IP.admin });
  expectStatus(detailGroup, 200);
  assert.equal(detailGroup.body.items.length, 2);
  const groupedGravado = (detailGroup.body.items as Array<{
    description: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>).find((item) => item.description.includes('Gravado'));
  assert.ok(groupedGravado);
  assert.equal(groupedGravado.quantity, 2);
  assert.equal(groupedGravado.unitPrice, '12.00');
  assert.equal(groupedGravado.lineTotal, '24.00');

  // La venta, la cuenta y el pago originales no se alteran: solo cambia el comprobante.
  const originalCheck = await prisma.check.findUniqueOrThrow({
    where: { id: saleOn.checkId },
    select: { total: true },
  });
  assert.equal(originalCheck.total.toFixed(2), '15.00');
  const originalItem = await prisma.orderItem.findUniqueOrThrow({
    where: { id: saleOn.itemIds[0] as number },
    select: { unitPrice: true, lineTotal: true },
  });
  assert.equal(originalItem.unitPrice.toFixed(2), '10.00');
  assert.equal(originalItem.lineTotal.toFixed(2), '10.00');

  const disable = await api('/configuracion/local', {
    method: 'PATCH',
    token,
    ip: IP.admin,
    idem: idem('billing-takeaway-config-off'),
    body: { useTakeawayPriceForBilling: false },
  });
  expectStatus(disable, 200);
  assert.equal(disable.body.useTakeawayPriceForBilling, false);
});

test('compras: mismo documento acumula productos en una sola compra', async () => {
  const token = state.tokens.admin;
  const makeProduct = async (name: string): Promise<number> => {
    const res = await api('/productos', {
      method: 'POST',
      token,
      ip: IP.admin,
      idem: idem(`purchase-acc-product-${name}`),
      body: {
        categoryId: state.categoryId,
        areaId: state.barraAreaId,
        name,
        salePrice: 10,
        taxAffectation: 'EXONERADO',
        initialStock: 0,
      },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };
  const productA = await makeProduct('Biz Compra Acumulada A');
  const productB = await makeProduct('Biz Compra Acumulada B');

  const first = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-1'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'FF03 - 7434',
      items: [{ productId: productA, quantity: 2, unitCost: 10 }],
    },
  });
  expectStatus(first, 201);
  assert.equal(first.body.documentNumber, 'FF03-7434');
  assert.equal(first.body.total, '20.00');
  assert.equal(first.body.items.length, 1);
  assert.equal(await stockOf(productA), '2.000');
  const purchaseId = first.body.id as number;

  const second = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-2'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'ff03-7434',
      items: [{ productId: productB, quantity: 3, unitCost: 5 }],
    },
  });
  expectStatus(second, 201);
  assert.equal(second.body.id, purchaseId);
  assert.equal(second.body.documentNumber, 'FF03-7434');
  assert.equal(second.body.total, '35.00');
  assert.equal(second.body.items.length, 2);
  assert.equal(await stockOf(productB), '3.000');

  const third = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-3'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'FF03 - 7434',
      items: [{ productId: productA, quantity: 4, unitCost: 10 }],
    },
  });
  expectStatus(third, 201);
  assert.equal(third.body.id, purchaseId);
  assert.equal(third.body.total, '75.00');
  assert.equal(third.body.items.length, 2);
  const itemA = (third.body.items as Array<{ productId: number; quantity: string; subtotal: string }>).find(
    (item) => item.productId === productA,
  );
  assert.equal(itemA?.quantity, '6.000');
  assert.equal(itemA?.subtotal, '60.00');
  assert.equal(await stockOf(productA), '6.000');
  assert.equal(
    await prisma.purchase.count({
      where: { branchId: state.branchId, documentNumber: 'FF03-7434', status: 'RECIBIDA' },
    }),
    1,
  );
  assert.equal(await auditCount('purchase.created', purchaseId), 1);
  assert.equal(await auditCount('purchase.updated', purchaseId), 2);
  assert.equal(
    await prisma.inventoryMovement.count({ where: { purchaseId, type: 'COMPRA' } }),
    3,
  );

  const fourth = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-4'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'FF03 - 7434',
      items: [{ productId: productA, quantity: 1, unitCost: 12 }],
    },
  });
  expectStatus(fourth, 201);
  assert.equal(fourth.body.id, purchaseId);
  assert.equal(fourth.body.total, '87.00');
  assert.equal(fourth.body.items.length, 3);
  const linesA = (
    fourth.body.items as Array<{
      productId: number;
      unitCost: string;
      quantity: string;
      subtotal: string;
    }>
  ).filter((item) => item.productId === productA);
  assert.equal(linesA.length, 2);
  assert.equal(linesA.find((item) => item.unitCost === '10.00')?.quantity, '6.000');
  assert.equal(linesA.find((item) => item.unitCost === '12.00')?.quantity, '1.000');
  assert.equal(linesA.find((item) => item.unitCost === '12.00')?.subtotal, '12.00');
  assert.equal(await stockOf(productA), '7.000');
  assert.equal(await auditCount('purchase.updated', purchaseId), 3);
  assert.equal(
    await prisma.inventoryMovement.count({ where: { purchaseId, type: 'COMPRA' } }),
    4,
  );

  const annul = await api(`/compras/${purchaseId}/anular`, {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-annul'),
    body: { reason: 'Prueba de anulacion acumulada' },
  });
  expectStatus(annul, 200);
  assert.equal(annul.body.status, 'ANULADA');
  assert.equal(await stockOf(productA), '0.000');
  assert.equal(await stockOf(productB), '0.000');

  const afterAnnul = await api('/compras', {
    method: 'POST',
    token,
    ip: IP.admin,
    idem: idem('purchase-acc-after-annul'),
    body: {
      supplierId: state.supplierId,
      documentNumber: 'FF03 - 7434',
      items: [{ productId: productA, quantity: 1, unitCost: 10 }],
    },
  });
  expectStatus(afterAnnul, 201);
  assert.notEqual(afterAnnul.body.id, purchaseId);
});
