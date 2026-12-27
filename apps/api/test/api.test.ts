/**
 * Pruebas de integración de la auditoría (Fase 3 endurecida).
 *
 * Requisitos:
 * - API levantada en `API_URL` (por defecto http://localhost:3000/api).
 * - Base migrada y con el seed aplicado (`pnpm db:deploy && pnpm db:seed`).
 * - Variable `DATABASE_URL` disponible (el script `test` carga el `.env` raíz).
 *
 * Son pruebas de caja negra contra la API; usan Prisma directamente solo para
 * verificar efectos en base de datos y para montar/limpiar fixtures. El login
 * limita a 10 intentos/min por IP y correo normalizado; la cuenta de bloqueo
 * usa un correo ?nico por corrida para poder repetir la suite sin esperar.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { withoutImmutableGuards } from './immutable-cleanup';

const prisma = new PrismaClient();
const API_URL = process.env.API_URL ?? 'http://localhost:3000/api';
const RUN_STARTED_AT = new Date(Date.now() - 5_000);
const RUN_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const PASSWORD = 'AuditPass2026!';
const NEW_PASSWORD = 'AuditPassNueva2026!';

const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL ?? 'admin@vintia.local').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'AdminVintia2026!';

const IP = {
  admin: '203.0.113.10',
  actor: '203.0.113.11',
  employee: '203.0.113.12',
  lock: '203.0.113.13',
} as const;

const MAIL = {
  actor: 'actor.audit@audit.test',
  employee: 'empleado.audit@audit.test',
  lock: `lock.${RUN_ID}@audit.test`,
  inactive: 'inactivo.audit@audit.test',
  escalate: 'escalada.audit@audit.test',
} as const;

const ROLE = {
  limited: 'Audit Limitado',
  employee: 'Audit Empleado',
  powerful: 'Audit Poderoso',
  sub: 'Audit Subrol',
  idem: 'Audit Idem',
} as const;

const LIMITED_PERMISSIONS = [
  'asistencia.ver_todos',
  'asistencia.corregir',
  'asistencia.exportar',
  'turnos.gestionar',
  'usuarios.ver',
  'usuarios.crear',
  'usuarios.editar',
  'usuarios.desactivar',
  'roles.ver',
  'roles.crear',
  'roles.editar',
  'roles.eliminar',
] as const;

const EMPLOYEE_PERMISSIONS = ['asistencia.marcar', 'asistencia.ver_propia'] as const;

interface Tokens {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
}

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
  origin?: string;
  headers?: Record<string, string>;
}

async function api(path: string, options: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.idem) headers['Idempotency-Key'] = options.idem;
  if (options.ip) headers['X-Forwarded-For'] = options.ip;
  if (options.origin) headers.Origin = options.origin;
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
  return `status=${res.status} body=${res.text.slice(0, 300)}`;
}

function expectStatus(res: ApiResult, expected: number): void {
  assert.equal(res.status, expected, `Se esperaba ${expected}. ${describeResult(res)}`);
}

function expectMessage(res: ApiResult, fragment: string): void {
  const message = typeof res.body?.message === 'string' ? res.body.message : res.text;
  assert.ok(
    message.includes(fragment),
    `Se esperaba un mensaje con "${fragment}". Recibido: ${message.slice(0, 300)}`,
  );
}

let idemCounter = 0;
function idem(label: string): string {
  idemCounter += 1;
  return `audit-${Date.now()}-${idemCounter}-${label}`;
}

async function login(email: string, password: string, ip: string): Promise<ApiResult> {
  return api('/auth/login', { method: 'POST', body: { email, password }, ip });
}

async function loginOk(email: string, password: string, ip: string): Promise<Tokens> {
  const res = await login(email, password, ip);
  expectStatus(res, 200);
  return res.body as Tokens;
}

// ---------- Fechas (zona horaria del local: America/Lima) ----------

function dateOnlyInLima(offsetDays = 0): string {
  const instant = new Date(Date.now() + offsetDays * 86_400_000);
  // en-CA produce YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function shiftDate(dateOnly: string, days: number): string {
  const parts = dateOnly.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function dbDate(dateOnly: string): Date {
  return new Date(`${dateOnly}T00:00:00.000Z`);
}

// ---------- QR (mismo algoritmo que AttendanceQrService) ----------

function qrCodeForSlot(branchId: number, slot: number, secret: string): string {
  const digest = createHmac('sha256', secret).update(`${branchId}:${slot}`).digest('hex').slice(0, 12);
  return (Number.parseInt(digest, 16) % 1_000_000).toString().padStart(6, '0');
}

function invalidQrCode(branchId: number, rotationSeconds: number): string {
  const secret = process.env.ATTENDANCE_QR_SECRET ?? '';
  assert.ok(secret.length >= 16, 'ATTENDANCE_QR_SECRET no está disponible en el entorno de pruebas.');
  const slot = Math.floor(Date.now() / (rotationSeconds * 1000));
  const valid = new Set<number>();
  for (let s = slot - 3; s <= slot + 3; s += 1) {
    valid.add(Number(qrCodeForSlot(branchId, s, secret)));
  }
  for (let n = 0; n < 1_000_000; n += 1) {
    if (!valid.has(n)) return n.toString().padStart(6, '0');
  }
  throw new Error('No se pudo calcular un código QR inválido.');
}

// ---------- Estado compartido de la suite ----------

interface SuiteState {
  admin: Tokens;
  actor: Tokens;
  employee: Tokens;
  adminId: number;
  branchMainId: number;
  branchSecondId: number;
  roleLimitedId: number;
  roleEmployeeId: number;
  rolePowerfulId: number;
  actorId: number;
  employeeId: number;
  lockId: number;
  inactiveId: number;
  originalClockMethods: string[];
  employeeAccess: string;
}

const state = {} as SuiteState;

async function cleanup(): Promise<void> {
  await withoutImmutableGuards(prisma, async () => {
  const testUsers = await prisma.user.findMany({
    where: { email: { endsWith: '@audit.test' } },
    select: { id: true },
  });
  const testUserIds = testUsers.map((user) => user.id);
  const testRoles = await prisma.role.findMany({
    where: { name: { startsWith: 'Audit ' }, isSystem: false },
    select: { id: true },
  });
  const testRoleIds = testRoles.map((role) => role.id);
  const testBranches = await prisma.branch.findMany({
    where: { name: { startsWith: 'Audit Local' } },
    select: { id: true },
  });
  const testBranchIds = testBranches.map((branch) => branch.id);

  // ActivityLog no tiene FKs: se borra lo ocurrido durante la corrida y lo
  // atribuido a usuarios de prueba. Los registros previos del seed se conservan.
  await prisma.activityLog.deleteMany({
    where: {
      OR: [
        { occurredAt: { gte: RUN_STARTED_AT } },
        ...(testUserIds.length > 0
          ? [{ actorId: { in: testUserIds.map((id) => String(id)) } }]
          : []),
        ...(testBranchIds.length > 0 ? [{ branchId: { in: testBranchIds } }] : []),
      ],
    },
  });
  await prisma.idempotencyKey.deleteMany({ where: { key: { startsWith: 'audit-' } } });
  // Refresh tokens emitidos durante la corrida (p. ej. los del administrador).
  await prisma.refreshToken.deleteMany({ where: { createdAt: { gte: RUN_STARTED_AT } } });

  if (testUserIds.length > 0) {
    await prisma.attendance.deleteMany({ where: { userId: { in: testUserIds } } });
    await prisma.workShift.deleteMany({ where: { userId: { in: testUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: testUserIds } } });
  }
  if (testBranchIds.length > 0) {
    await prisma.attendance.deleteMany({ where: { branchId: { in: testBranchIds } } });
    await prisma.workShift.deleteMany({ where: { branchId: { in: testBranchIds } } });
    await prisma.branch.deleteMany({ where: { id: { in: testBranchIds } } });
  }
  if (testRoleIds.length > 0) {
    await prisma.rolePermission.deleteMany({ where: { roleId: { in: testRoleIds } } });
    await prisma.role.deleteMany({ where: { id: { in: testRoleIds } } });
  }
  if (state.branchMainId) {
    await prisma.localSettings.updateMany({
      where: { branchId: state.branchMainId },
      data: { activeClockMethods: (state.originalClockMethods as ['APP']) ?? ['APP'] },
    });
  }
  });
}

before(async () => {
  const health = await api('/health');
  expectStatus(health, 200);

  // Restos de una corrida anterior que haya fallado a mitad.
  await cleanup();

  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
  const mainBranch = await prisma.branch.findFirstOrThrow({ orderBy: { id: 'asc' } });
  const settings = await prisma.localSettings.findUnique({ where: { branchId: mainBranch.id } });
  state.adminId = admin.id;
  state.branchMainId = mainBranch.id;
  state.originalClockMethods = [...(settings?.activeClockMethods ?? ['APP'])];
  if (!state.originalClockMethods.includes('APP')) state.originalClockMethods.push('APP');

  // Aseguramos que la marcación APP esté habilitada en el local principal.
  await prisma.localSettings.update({
    where: { branchId: mainBranch.id },
    data: { activeClockMethods: state.originalClockMethods as ['APP'] },
  });

  // Local secundario para verificar el filtrado por `branchId`.
  const secondBranch = await prisma.branch.create({
    data: { name: 'Audit Local 2', timezone: mainBranch.timezone },
  });
  state.branchSecondId = secondBranch.id;
  await prisma.localSettings.create({
    data: {
      branchId: secondBranch.id,
      businessName: 'Audit Local 2',
      defaultTaxAffectation: 'GRAVADO',
      activeClockMethods: ['APP'],
    },
  });

  // Login del administrador (login #1).
  state.admin = await loginOk(ADMIN_EMAIL, ADMIN_PASSWORD, IP.admin);

  const adminToken = state.admin.accessToken;
  const createRole = async (name: string, permissions: readonly string[]): Promise<number> => {
    const res = await api('/roles', {
      method: 'POST',
      token: adminToken,
      ip: IP.admin,
      idem: idem('setup-role'),
      body: { name, permissions },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };
  const createUser = async (
    email: string,
    name: string,
    roleId: number,
    branchIds: number[],
  ): Promise<number> => {
    const res = await api('/usuarios', {
      method: 'POST',
      token: adminToken,
      ip: IP.admin,
      idem: idem('setup-user'),
      body: { email, name, password: PASSWORD, roleId, branchIds },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };

  state.roleLimitedId = await createRole(ROLE.limited, LIMITED_PERMISSIONS);
  state.roleEmployeeId = await createRole(ROLE.employee, EMPLOYEE_PERMISSIONS);

  state.actorId = await createUser(MAIL.actor, 'Audit Actor', state.roleLimitedId, [state.branchMainId]);
  state.employeeId = await createUser(MAIL.employee, 'Audit Empleado', state.roleEmployeeId, [
    state.branchMainId,
    state.branchSecondId,
  ]);
  state.lockId = await createUser(MAIL.lock, 'Audit Bloqueo', state.roleEmployeeId, [state.branchMainId]);
  state.inactiveId = await createUser(MAIL.inactive, 'Audit Inactivo', state.roleEmployeeId, [
    state.branchMainId,
  ]);

  // Usuario inactivo: no debe aparecer en el reporte de asistencia.
  const deactivateInactive = await api(`/usuarios/${state.inactiveId}/desactivar`, {
    method: 'PATCH',
    token: adminToken,
    ip: IP.admin,
    idem: idem('setup-inactive'),
  });
  expectStatus(deactivateInactive, 200);

  // Logins restantes (2, 3 y 4 de 10 permitidos por minuto).
  state.actor = await loginOk(MAIL.actor, PASSWORD, IP.actor);
  state.employee = await loginOk(MAIL.employee, PASSWORD, IP.employee);
});

after(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

// =====================================================================
// 1. Sesiones
// =====================================================================

test('logout invalida los access tokens emitidos y solo revoca el refresh indicado', async () => {
  // Segunda sesión independiente del mismo empleado (login #4).
  const employeeB = await loginOk(MAIL.employee, PASSWORD, IP.employee);
  const employeeA = state.employee;

  expectStatus(
    await api('/auth/me', { token: employeeA.accessToken, ip: IP.employee }),
    200,
  );
  expectStatus(
    await api('/auth/me', { token: employeeB.accessToken, ip: IP.employee }),
    200,
  );

  const logout = await api('/auth/logout', {
    method: 'POST',
    token: employeeA.accessToken,
    ip: IP.employee,
    body: { refreshToken: employeeA.refreshToken },
  });
  expectStatus(logout, 200);
  assert.deepEqual(logout.body, { success: true });

  // Ambos access tokens (emitidos antes del logout) dejan de servir.
  const oldA = await api('/auth/me', { token: employeeA.accessToken, ip: IP.employee });
  expectStatus(oldA, 401);
  expectMessage(oldA, 'ya no es válida');
  const oldB = await api('/auth/me', { token: employeeB.accessToken, ip: IP.employee });
  expectStatus(oldB, 401);
  expectMessage(oldB, 'ya no es válida');

  // El refresh revocado ya no renueva.
  const refreshA = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.employee,
    body: { refreshToken: employeeA.refreshToken },
  });
  expectStatus(refreshA, 401);

  // La otra sesión puede renovar su access token con su refresh vigente.
  const refreshB = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.employee,
    body: { refreshToken: employeeB.refreshToken },
  });
  expectStatus(refreshB, 200);
  const renewedB = refreshB.body as Tokens;
  const meB = await api('/auth/me', { token: renewedB.accessToken, ip: IP.employee });
  expectStatus(meB, 200);
  assert.equal(meB.body.id, state.employeeId);

  state.employeeAccess = renewedB.accessToken;
  state.employee = renewedB;

  const logoutLog = await prisma.activityLog.findFirst({
    where: { action: 'auth.logout', entityId: String(state.employeeId) },
    orderBy: { id: 'desc' },
  });
  assert.ok(logoutLog, 'El logout debe quedar en ActivityLog');
});

test('el reuso de un refresh revocado solo revoca su cadena y no las sesiones nuevas', async () => {
  // Rotamos el refresh vigente de la sesión B: rB1 -> rB2.
  const rotate = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.employee,
    body: { refreshToken: state.employee.refreshToken },
  });
  expectStatus(rotate, 200);
  const firstRotation = rotate.body as Tokens;

  // Reutilizar el refresh ya rotado (rB1) debe fallar...
  const reuse = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.employee,
    body: { refreshToken: state.employee.refreshToken },
  });
  expectStatus(reuse, 401);

  // ...y revocar el descendiente (rB2), pero no el access token ya emitido.
  const descendant = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.employee,
    body: { refreshToken: firstRotation.refreshToken },
  });
  expectStatus(descendant, 401);

  const stillValidAccess = await api('/auth/me', {
    token: firstRotation.accessToken,
    ip: IP.employee,
  });
  expectStatus(stillValidAccess, 200);
  state.employeeAccess = firstRotation.accessToken;

  // Una sesión nueva e independiente (la del administrador, abierta antes y sin
  // relación con la cadena del empleado) sigue pudiendo renovar.
  const adminRefresh = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.admin,
    body: { refreshToken: state.admin.refreshToken },
  });
  expectStatus(adminRefresh, 200);
  const renewedAdmin = adminRefresh.body as Tokens;
  const adminMe = await api('/auth/me', { token: renewedAdmin.accessToken, ip: IP.admin });
  expectStatus(adminMe, 200);
  assert.equal(adminMe.body.id, state.adminId);
  state.admin = renewedAdmin;
});

// =====================================================================
// 2. Login: bloqueo atómico
// =====================================================================

test('los intentos fallidos concurrentes son atómicos y bloquean la cuenta', async () => {
  // 5 intentos concurrentes con contraseña incorrecta (logins #5 a #9).
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () => login(MAIL.lock, 'PasswordIncorrecta!', IP.lock)),
  );
  for (const res of attempts) {
    expectStatus(res, 401);
    expectMessage(res, 'Correo o contraseña incorrectos.');
  }

  const locked = await prisma.user.findUniqueOrThrow({ where: { id: state.lockId } });
  assert.ok(locked.lockedUntil, 'La cuenta debe quedar bloqueada tras 5 fallos concurrentes');
  assert.ok(locked.lockedUntil.getTime() > Date.now(), 'lockedUntil debe estar en el futuro');
  assert.equal(locked.failedLoginAttempts, 0, 'El contador se reinicia al aplicar el bloqueo');

  // Aunque la contraseña sea correcta, el bloqueo se respeta (login #10).
  const blocked = await login(MAIL.lock, PASSWORD, IP.lock);
  expectStatus(blocked, 401);
  expectMessage(blocked, 'bloqueada temporalmente');

  const auditRows = await prisma.activityLog.count({
    where: { action: 'auth.login.failed', actorId: String(state.lockId) },
  });
  assert.equal(auditRows, 6, 'Los 5 fallos y el intento bloqueado deben quedar auditados');
});

// =====================================================================
// 3. Roles y usuarios: anti escalada, unicidad e idempotencia
// =====================================================================

test('roles: nombre único sin distinguir mayúsculas y anti escalada de permisos', async () => {
  const adminToken = state.admin.accessToken;

  // El administrador crea un rol con permisos que el actor limitado no tiene.
  const powerful = await api('/roles', {
    method: 'POST',
    token: adminToken,
    ip: IP.admin,
    idem: idem('role-powerful'),
    body: { name: ROLE.powerful, permissions: ['configuracion.local.editar', 'usuarios.ver'] },
  });
  expectStatus(powerful, 201);
  state.rolePowerfulId = powerful.body.id as number;

  // Duplicado cambiando mayúsculas/minúsculas (índice funcional lower(name)).
  const duplicate = await api('/roles', {
    method: 'POST',
    token: adminToken,
    ip: IP.admin,
    idem: idem('role-duplicate'),
    body: { name: ROLE.powerful.toUpperCase(), permissions: [] },
  });
  expectStatus(duplicate, 409);

  // El actor limitado no puede crear un rol con permisos que no posee.
  const escalateRole = await api('/roles', {
    method: 'POST',
    token: state.actor.accessToken,
    ip: IP.actor,
    idem: idem('role-escalate'),
    body: { name: 'Audit Intento', permissions: ['configuracion.local.editar'] },
  });
  expectStatus(escalateRole, 403);
  expectMessage(escalateRole, 'No puedes gestionar permisos que no tienes');

  // Tampoco puede duplicar un rol existente con otro casing.
  const duplicateAsActor = await api('/roles', {
    method: 'POST',
    token: state.actor.accessToken,
    ip: IP.actor,
    idem: idem('role-dup-actor'),
    body: { name: ROLE.limited.toLowerCase(), permissions: [] },
  });
  expectStatus(duplicateAsActor, 409);

  // Sí puede crear y eliminar un rol con permisos que sí posee; queda auditado.
  const allowed = await api('/roles', {
    method: 'POST',
    token: state.actor.accessToken,
    ip: IP.actor,
    idem: idem('role-allowed'),
    body: { name: ROLE.sub, permissions: ['asistencia.ver_todos'] },
  });
  expectStatus(allowed, 201);
  const subRoleId = allowed.body.id as number;

  const createdLog = await prisma.activityLog.findFirst({
    where: { action: 'role.created', entityId: String(subRoleId) },
  });
  assert.ok(createdLog, 'role.created debe registrarse en la misma transacción');
  assert.equal(createdLog.actorId, String(state.actorId));

  const removed = await api(`/roles/${subRoleId}`, {
    method: 'DELETE',
    token: state.actor.accessToken,
    ip: IP.actor,
    idem: idem('role-remove'),
  });
  expectStatus(removed, 200);
  const removedLog = await prisma.activityLog.findFirst({
    where: { action: 'role.deleted', entityId: String(subRoleId) },
  });
  assert.ok(removedLog, 'role.deleted debe registrarse en la misma transacción');
});

test('idempotencia: replay devuelve la misma respuesta y conflicto responde 409', async () => {
  const key = idem('idem-role');
  const body = { name: ROLE.idem, permissions: [] };
  const first = await api('/roles', {
    method: 'POST',
    token: state.admin.accessToken,
    ip: IP.admin,
    idem: key,
    body,
  });
  expectStatus(first, 201);

  const replay = await api('/roles', {
    method: 'POST',
    token: state.admin.accessToken,
    ip: IP.admin,
    idem: key,
    body,
  });
  expectStatus(replay, 201);
  assert.deepEqual(replay.body, first.body, 'El replay debe devolver exactamente la misma respuesta');

  const conflict = await api('/roles', {
    method: 'POST',
    token: state.admin.accessToken,
    ip: IP.admin,
    idem: key,
    body: { name: `${ROLE.idem} Otro`, permissions: [] },
  });
  expectStatus(conflict, 409);
  expectMessage(conflict, 'ya fue usada con una solicitud distinta');
});

test('usuarios: el actor no puede gestionar administradores ni asignar roles de mayor alcance', async () => {
  const actorToken = state.actor.accessToken;

  // No puede editar al administrador (rol de sistema).
  const editAdmin = await api(`/usuarios/${state.adminId}`, {
    method: 'PATCH',
    token: actorToken,
    ip: IP.actor,
    idem: idem('user-edit-admin'),
    body: { name: 'Hackeado' },
  });
  expectStatus(editAdmin, 403);
  expectMessage(editAdmin, 'rol de sistema');

  // No puede desactivar al administrador.
  const deactivateAdmin = await api(`/usuarios/${state.adminId}/desactivar`, {
    method: 'PATCH',
    token: actorToken,
    ip: IP.actor,
    idem: idem('user-deactivate-admin'),
  });
  expectStatus(deactivateAdmin, 403);

  // No puede asignar el rol de sistema al crear un usuario.
  const assignSystem = await api('/usuarios', {
    method: 'POST',
    token: actorToken,
    ip: IP.actor,
    idem: idem('user-assign-system'),
    body: {
      email: MAIL.escalate,
      name: 'Audit Escalada',
      password: PASSWORD,
      roleId: 1,
      branchIds: [state.branchMainId],
    },
  });
  expectStatus(assignSystem, 403);
  expectMessage(assignSystem, 'rol de sistema');

  // No puede asignar un rol con permisos que no posee.
  const assignPowerful = await api('/usuarios', {
    method: 'POST',
    token: actorToken,
    ip: IP.actor,
    idem: idem('user-assign-powerful'),
    body: {
      email: MAIL.escalate,
      name: 'Audit Escalada',
      password: PASSWORD,
      roleId: state.rolePowerfulId,
      branchIds: [state.branchMainId],
    },
  });
  expectStatus(assignPowerful, 403);
  expectMessage(assignPowerful, 'No puedes asignar un rol con permisos que no tienes');

  // Tampoco puede cambiar el rol de un empleado a uno de mayor alcance.
  const changeEmployeeRole = await api(`/usuarios/${state.employeeId}`, {
    method: 'PATCH',
    token: actorToken,
    ip: IP.actor,
    idem: idem('user-change-employee-role'),
    body: { roleId: state.rolePowerfulId },
  });
  expectStatus(changeEmployeeRole, 403);

  // No queda rastro del usuario que intentó crear.
  const leftover = await prisma.user.findUnique({ where: { email: MAIL.escalate } });
  assert.equal(leftover, null);
});

// =====================================================================
// 4. Asistencia: marcación, filtro por local y corrección
// =====================================================================

test('asistencia: descansos y salida respetan el local y la corrección cierra el descanso abierto', async () => {
  const employeeToken = state.employeeAccess;
  const empHeaders = { 'X-Branch-Id': String(state.branchSecondId) };

  // Entrada normal en el local principal.
  const clockIn = await api('/asistencia/entrada', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('clock-in-1'),
    body: { method: 'APP' },
  });
  expectStatus(clockIn, 201);
  const attendanceId = clockIn.body.id as number;
  assert.equal(clockIn.body.status, 'OPEN');
  assert.equal(clockIn.body.branchId, state.branchMainId);

  // Inicio de descanso en el local principal.
  const breakStart = await api('/asistencia/descanso/iniciar', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('break-start'),
  });
  expectStatus(breakStart, 201);
  assert.equal(breakStart.body.breaks.length, 1);
  const breakId = breakStart.body.breaks[0].id as number;
  assert.equal(breakStart.body.breaks[0].endAt, null);

  // Desde el local secundario no debe ver ni tocar la asistencia del principal.
  const breakOtherBranch = await api('/asistencia/descanso/iniciar', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('break-start-other-branch'),
    headers: empHeaders,
  });
  expectStatus(breakOtherBranch, 409);
  expectMessage(breakOtherBranch, 'No tienes un turno abierto');

  const endBreakOtherBranch = await api('/asistencia/descanso/terminar', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('break-end-other-branch'),
    headers: empHeaders,
  });
  expectStatus(endBreakOtherBranch, 409);
  expectMessage(endBreakOtherBranch, 'No tienes un turno abierto');

  const clockOutOtherBranch = await api('/asistencia/salida', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('clock-out-other-branch'),
    headers: empHeaders,
    body: { method: 'APP' },
  });
  expectStatus(clockOutOtherBranch, 409);
  expectMessage(clockOutOtherBranch, 'No tienes un turno abierto');

  const untouched = await prisma.attendance.findUniqueOrThrow({
    where: { id: attendanceId },
    include: { breaks: true },
  });
  assert.equal(untouched.status, 'OPEN');
  assert.equal(untouched.breaks.length, 1, 'No debe haberse creado un segundo descanso');
  assert.equal(untouched.breaks[0]?.endAt, null, 'El descanso sigue abierto en el local principal');

  // El supervisor corrige la salida sin cerrar antes el descanso.
  const clockOutAt = new Date(Date.now() + 10_000).toISOString();
  const corrected = await api(`/asistencia/${attendanceId}/corregir`, {
    method: 'PATCH',
    token: state.admin.accessToken,
    ip: IP.admin,
    idem: idem('correct-close'),
    body: {
      clockOutAt,
      status: 'CLOSED',
      note: 'Cierre de prueba con descanso abierto',
    },
  });
  expectStatus(corrected, 200);
  assert.equal(corrected.body.status, 'CLOSED');
  assert.equal(corrected.body.clockOutAt, clockOutAt);
  assert.equal(corrected.body.breaks.length, 1);
  assert.equal(
    corrected.body.breaks[0].endAt,
    clockOutAt,
    'El descanso abierto se cierra a la hora de salida corregida',
  );

  const audit = await prisma.activityLog.findFirst({
    where: { action: 'attendance.corrected', entityId: String(attendanceId) },
    orderBy: { id: 'desc' },
  });
  assert.ok(audit, 'La corrección debe quedar en ActivityLog');
  const metadata = audit.metadata as { closedBreakIds?: number[]; reason?: string } | null;
  assert.deepEqual(metadata?.closedBreakIds, [breakId]);
  assert.equal(metadata?.reason, 'Cierre de prueba con descanso abierto');

  // Nueva entrada y salida normal (la salida desde el local secundario no debe colar).
  const clockIn2 = await api('/asistencia/entrada', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('clock-in-2'),
    body: { method: 'APP' },
  });
  expectStatus(clockIn2, 201);
  const attendance2Id = clockIn2.body.id as number;

  const clockOutWrongBranch = await api('/asistencia/salida', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('clock-out-2-wrong-branch'),
    headers: empHeaders,
    body: { method: 'APP' },
  });
  expectStatus(clockOutWrongBranch, 409);

  const stillOpen = await prisma.attendance.findUniqueOrThrow({ where: { id: attendance2Id } });
  assert.equal(stillOpen.status, 'OPEN');

  const clockOut2 = await api('/asistencia/salida', {
    method: 'POST',
    token: employeeToken,
    ip: IP.employee,
    idem: idem('clock-out-2'),
    body: { method: 'APP' },
  });
  expectStatus(clockOut2, 201);
  assert.equal(clockOut2.body.status, 'CLOSED');
});

// =====================================================================
// 5. Reporte: personal activo, faltas vencidas y turnos cubiertos
// =====================================================================

test('reporte: excluye inactivos, no cuenta faltas futuras y respeta asistencias ligadas', async () => {
  const adminToken = state.admin.accessToken;
  const today = dateOnlyInLima(0);
  const pastDate = shiftDate(today, -2);
  const pastCoveredDate = shiftDate(today, -3);
  const futureDate = shiftDate(today, 2);
  const from = shiftDate(today, -6);
  const to = shiftDate(today, 3);

  const createShift = async (
    workDate: string,
    startTime: string,
    endTime: string,
  ): Promise<number> => {
    const res = await api('/turnos', {
      method: 'POST',
      token: adminToken,
      ip: IP.admin,
      idem: idem('shift-create'),
      body: { userId: state.employeeId, workDate, startTime, endTime },
    });
    expectStatus(res, 201);
    return res.body.id as number;
  };

  // Turno pasado sin asistencia -> 1 falta.
  await createShift(pastDate, '09:00', '17:00');
  // Turno futuro sin asistencia -> todavía no es falta.
  await createShift(futureDate, '09:00', '17:00');
  // Turno pasado con asistencia ligada -> cubierto.
  const coveredShiftId = await createShift(pastCoveredDate, '09:00', '10:00');
  await prisma.attendance.create({
    data: {
      branchId: state.branchMainId,
      userId: state.employeeId,
      shiftId: coveredShiftId,
      workDate: dbDate(pastCoveredDate),
      clockInAt: new Date(`${pastCoveredDate}T14:05:00.000Z`),
      clockOutAt: new Date(`${pastCoveredDate}T15:00:00.000Z`),
      status: 'CLOSED',
      inMethod: 'APP',
      outMethod: 'APP',
    },
  });

  const report = await api(`/asistencia/reporte?from=${from}&to=${to}`, {
    token: adminToken,
    ip: IP.admin,
  });
  expectStatus(report, 200);
  assert.equal(report.body.from, from);
  assert.equal(report.body.to, to);

  const users = report.body.users as Array<{
    user: { id: number; email: string };
    scheduledShifts: number;
    absences: number;
  }>;
  assert.ok(
    !users.some((row) => row.user.id === state.inactiveId),
    'Los usuarios desactivados no deben aparecer en el reporte',
  );

  const employeeRow = users.find((row) => row.user.id === state.employeeId);
  assert.ok(employeeRow, 'El empleado activo debe aparecer en el reporte');
  assert.equal(employeeRow.scheduledShifts, 3);
  assert.equal(
    employeeRow.absences,
    1,
    'Solo el turno vencido sin asistencia cuenta como falta (ni el futuro ni el cubierto)',
  );
});

// =====================================================================
// 6. Exportación CSV: fórmulas, truncado y cabecera CORS
// =====================================================================

test('CSV: neutraliza fórmulas, trunca a 5000 filas y expone la cabecera de truncado', async () => {
  const adminToken = state.admin.accessToken;
  const today = dateOnlyInLima(0);

  // Asistencia manual con nota que empieza con "=" (intento de inyección de fórmula).
  const manualIn = await api('/asistencia/entrada', {
    method: 'POST',
    token: adminToken,
    ip: IP.admin,
    idem: idem('manual-in'),
    body: { method: 'MANUAL', userId: state.employeeId, note: '=1+1' },
  });
  expectStatus(manualIn, 201);
  const manualId = manualIn.body.id as number;

  const manualOut = await api('/asistencia/salida', {
    method: 'POST',
    token: adminToken,
    ip: IP.admin,
    idem: idem('manual-out'),
    body: { method: 'MANUAL', userId: state.employeeId, note: '+2@x' },
  });
  expectStatus(manualOut, 201);

  const formulaCsv = await api(
    `/asistencia/exportar?from=${today}&to=${today}&userId=${state.employeeId}`,
    { token: adminToken, ip: IP.admin },
  );
  expectStatus(formulaCsv, 200);
  assert.match(formulaCsv.headers.get('content-type') ?? '', /text\/csv/);
  assert.match(formulaCsv.headers.get('content-disposition') ?? '', /attachment; filename="asistencia_/);
  assert.equal(formulaCsv.headers.get('x-export-truncated'), null);
  assert.ok(
    formulaCsv.text.includes(`'=1+1 | +2@x`),
    'La celda con fórmula debe ir prefijada con apóstrofe',
  );
  assert.ok(!formulaCsv.text.includes(',=1+1'), 'La nota no debe exportarse sin neutralizar');
  assert.ok(
    formulaCsv.text.includes(String(manualId)),
    'La asistencia manual debe aparecer en la exportación',
  );

  // 5001 asistencias para el usuario de bloqueo -> se exportan 5000 y se marca truncado.
  const base = Date.now() - 6 * 3_600_000;
  const total = 5001;
  await prisma.attendance.createMany({
    data: Array.from({ length: total }, (_, index) => ({
      branchId: state.branchMainId,
      userId: state.lockId,
      workDate: dbDate(today),
      clockInAt: new Date(base + index * 1000),
      clockOutAt: new Date(base + index * 1000 + 1_800_000),
      status: 'CLOSED' as const,
      inMethod: 'APP' as const,
      outMethod: 'APP' as const,
    })),
  });

  try {
    const truncatedCsv = await api(
      `/asistencia/exportar?from=${today}&to=${today}&userId=${state.lockId}`,
      {
        token: adminToken,
        ip: IP.admin,
        origin: 'http://localhost:5173',
      },
    );
    expectStatus(truncatedCsv, 200);
    assert.equal(truncatedCsv.headers.get('x-export-truncated'), 'true');
    const exposed = (truncatedCsv.headers.get('access-control-expose-headers') ?? '').toLowerCase();
    assert.ok(
      exposed.includes('x-export-truncated'),
      'CORS debe exponer X-Export-Truncated al frontend',
    );

    const lines = truncatedCsv.text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line.length > 0);
    assert.equal(lines.length, 5001, 'Cabecera + 5000 filas exportadas');
    assert.equal(lines[0]?.split(',')[0], 'ID');
  } finally {
    await prisma.attendance.deleteMany({ where: { userId: state.lockId } });
  }
});

// =====================================================================
// 7. QR: límite de intentos fallidos por usuario
// =====================================================================

test('QR: 5 códigos incorrectos bloquean la marcación QR del usuario (429)', async () => {
  const employeeToken = state.employeeAccess;
  const settings = await prisma.localSettings.findUniqueOrThrow({
    where: { branchId: state.branchMainId },
  });
  const rotationSeconds =
    Number.isInteger(settings.attendanceQrRotationSeconds) && settings.attendanceQrRotationSeconds >= 5
      ? settings.attendanceQrRotationSeconds
      : 30;

  const methods = Array.from(new Set([...state.originalClockMethods, 'QR']));
  await prisma.localSettings.update({
    where: { branchId: state.branchMainId },
    data: { activeClockMethods: methods as ['APP'] },
  });

  try {
    const badCode = invalidQrCode(state.branchMainId, rotationSeconds);
    const statuses: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const res = await api('/asistencia/entrada', {
        method: 'POST',
        token: employeeToken,
        ip: IP.employee,
        idem: idem(`qr-bad-${attempt}`),
        body: { method: 'QR', qrCode: badCode },
      });
      statuses.push(res.status);
      if (attempt <= 4) {
        assert.equal(res.status, 400, `Intento ${attempt}: ${describeResult(res)}`);
        expectMessage(res, 'Código QR inválido o vencido');
      } else {
        assert.equal(res.status, 429, `Intento ${attempt}: ${describeResult(res)}`);
        expectMessage(res, 'Demasiados códigos QR incorrectos');
      }
    }
    assert.deepEqual(statuses, [400, 400, 400, 400, 429, 429]);

    const openQr = await prisma.attendance.count({
      where: { userId: state.employeeId, status: 'OPEN' },
    });
    assert.equal(openQr, 0, 'Los intentos fallidos de QR no deben crear asistencias');
  } finally {
    await prisma.localSettings.update({
      where: { branchId: state.branchMainId },
      data: { activeClockMethods: state.originalClockMethods as ['APP'] },
    });
  }
});

// =====================================================================
// 8. Desactivación y cambio de contraseña invalidan sesiones
// =====================================================================

test('desactivar o cambiar la contraseña invalida tokens y refresh del usuario', async () => {
  const adminToken = state.admin.accessToken;

  // Cambio de contraseña: actualiza tokensValidAfter.
  const changePassword = await api(`/usuarios/${state.lockId}`, {
    method: 'PATCH',
    token: adminToken,
    ip: IP.admin,
    idem: idem('lock-password'),
    body: { password: NEW_PASSWORD },
  });
  expectStatus(changePassword, 200);
  const lockUser = await prisma.user.findUniqueOrThrow({ where: { id: state.lockId } });
  assert.ok(lockUser.tokensValidAfter, 'El cambio de contraseña debe fijar tokensValidAfter');

  // Desactivar al actor: su access token deja de valer y su refresh también.
  const actorAccess = state.actor.accessToken;
  expectStatus(await api('/auth/me', { token: actorAccess, ip: IP.actor }), 200);

  const deactivate = await api(`/usuarios/${state.actorId}/desactivar`, {
    method: 'PATCH',
    token: adminToken,
    ip: IP.admin,
    idem: idem('actor-deactivate'),
  });
  expectStatus(deactivate, 200);
  assert.equal(deactivate.body.isActive, false);

  const meAfter = await api('/auth/me', { token: actorAccess, ip: IP.actor });
  expectStatus(meAfter, 401);
  expectMessage(meAfter, 'inactivo');

  const refreshAfter = await api('/auth/refresh', {
    method: 'POST',
    ip: IP.actor,
    body: { refreshToken: state.actor.refreshToken },
  });
  expectStatus(refreshAfter, 401);

  const actor = await prisma.user.findUniqueOrThrow({
    where: { id: state.actorId },
    include: { refreshTokens: { where: { revokedAt: null } } },
  });
  assert.ok(actor.tokensValidAfter, 'La desactivación debe fijar tokensValidAfter');
  assert.equal(actor.refreshTokens.length, 0, 'La desactivación debe revocar los refresh vigentes');
});
