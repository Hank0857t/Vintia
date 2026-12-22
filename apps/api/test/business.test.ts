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
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient, type Prisma } from '@prisma/client';
import { withoutImmutableGuards } from './immutable-cleanup';
import { PERMISSIONS } from '@vintia/shared';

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
  let parsed: unknown = null;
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

  if (productIds.length > 0) {
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
  }
  await prisma.category.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.brand.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: 'Biz ' } } });
  await prisma.area.deleteMany({ where: { name: { startsWith: 'Biz ' } } });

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
      unit: 'BOTELLA',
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
  const cashier2 = state.tokens.cashier2;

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
      orderItemIds: [state.item2Id],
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
      orderItemIds: [state.item2Id],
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
      orderItemIds: [state.item4Id],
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
      orderItemIds: [state.item3Id],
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
      orderItemIds: [state.item2Id],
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
      orderItemIds: [state.item3Id],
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

  // Cobrar la cuenta 1 completa (total 718) -> la mesa pasa a POR_COBRAR.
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
  assert.equal(tableToCollect.body.status, 'POR_COBRAR');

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

  // ---------- Cierre de la sesión 1 (todas las cuentas pagadas) ----------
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
  assert.equal(closedRead.body.checks.length, 2);
  assert.equal(closedRead.body.orderItems.length, 7);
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
  assert.equal(current.body.movements.length, 3);
  for (const movement of current.body.movements as Array<{
    type: string;
    payment: { checkId: number } | null;
  }>) {
    assert.equal(movement.type, 'INGRESO');
    assert.ok(movement.payment, 'Cada ingreso de cobro debe estar ligado a su Payment');
  }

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
