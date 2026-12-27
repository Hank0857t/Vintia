import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import {
  PERMISSIONS,
  PERMISSION_LEAF_KEYS,
  SYSTEM_ROLE_ADMIN,
  flattenPermissionTree,
} from '@vintia/shared';

const prisma = new PrismaClient();

const DEFAULT_BRANCH_NAME = 'Local principal';

/** Series iniciales de comprobantes para cada local (boletas y facturas). */
const DEFAULT_DOCUMENT_SERIES: ReadonlyArray<{
  documentType: 'BOLETA' | 'FACTURA';
  serie: string;
}> = [
  { documentType: 'BOLETA', serie: 'B001' },
  { documentType: 'FACTURA', serie: 'F001' },
];

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Revisa tu archivo .env.`);
  }
  return value;
}

/**
 * Local principal (multi-local listo desde la Fase 1) y su configuración.
 * Idempotente: si ya existe un local con ese nombre, lo reutiliza.
 */
async function seedBranchAndSettings(): Promise<{ id: number; name: string }> {
  const existing = await prisma.branch.findFirst({
    where: { name: DEFAULT_BRANCH_NAME },
  });

  const branch =
    existing ??
    (await prisma.branch.create({
      data: {
        name: DEFAULT_BRANCH_NAME,
        timezone: 'America/Lima',
        currency: 'PEN',
        isActive: true,
      },
    }));

  await prisma.localSettings.upsert({
    where: { branchId: branch.id },
    update: {},
    create: {
      branchId: branch.id,
      businessName: 'Vintia',
      taxRate: 18,
      currency: 'PEN',
    },
  });

  return { id: branch.id, name: branch.name };
}

/**
 * Series de comprobantes por local (necesarias para la facturación electrónica futura).
 * Idempotente: solo crea las que faltan y nunca reinicia el correlativo existente.
 */
async function seedDocumentSeries(branchId: number): Promise<number> {
  let created = 0;

  for (const item of DEFAULT_DOCUMENT_SERIES) {
    const existing = await prisma.documentSeries.findUnique({
      where: {
        branchId_documentType_serie: {
          branchId,
          documentType: item.documentType,
          serie: item.serie,
        },
      },
      select: { id: true },
    });

    if (!existing) {
      await prisma.documentSeries.create({
        data: {
          branchId,
          documentType: item.documentType,
          serie: item.serie,
          nextNumber: 1,
          isActive: true,
        },
      });
      created += 1;
    }
  }

  return created;
}

/**
 * Vuelca el árbol de permisos de `@vintia/shared` a la tabla `Permission`.
 * Recorre en preorden para que el padre exista antes que sus hijos.
 */
async function seedPermissions(): Promise<{
  idByKey: Map<string, number>;
  totalNodes: number;
  totalLeaves: number;
}> {
  const nodes = flattenPermissionTree();
  const idByKey = new Map<string, number>();

  for (const node of nodes) {
    const parentId = node.parentKey ? (idByKey.get(node.parentKey) ?? null) : null;

    if (node.parentKey && parentId === null) {
      throw new Error(`El nodo de permiso "${node.key}" referencia un padre inexistente.`);
    }

    const permission = await prisma.permission.upsert({
      where: { key: node.key },
      update: {
        name: node.name,
        parentId,
        sortOrder: node.sortOrder,
      },
      create: {
        key: node.key,
        name: node.name,
        parentId,
        sortOrder: node.sortOrder,
      },
    });

    idByKey.set(node.key, permission.id);
  }

  return {
    idByKey,
    totalNodes: nodes.length,
    totalLeaves: nodes.filter((node) => node.isLeaf).length,
  };
}

/**
 * Rol de sistema "Administrador": no se edita ni elimina desde la interfaz.
 * Siempre recibe todas las hojas del árbol, incluidas las nuevas que se
 * agreguen en el futuro (al volver a ejecutar el seed).
 */
async function seedAdminRole(permissionIdsByKey: Map<string, number>): Promise<{ id: number }> {
  const role = await prisma.role.upsert({
    where: { name: SYSTEM_ROLE_ADMIN },
    update: {
      isSystem: true,
      description: 'Acceso total al sistema. Rol de sistema no editable.',
    },
    create: {
      name: SYSTEM_ROLE_ADMIN,
      isSystem: true,
      description: 'Acceso total al sistema. Rol de sistema no editable.',
    },
  });

  const permissionIds = PERMISSION_LEAF_KEYS.map((key) => {
    const id = permissionIdsByKey.get(key);
    if (id === undefined) {
      throw new Error(`No se encontró el permiso hoja "${key}" durante el seed.`);
    }
    return id;
  });

  await prisma.$transaction([
    prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
    prisma.rolePermission.createMany({
      data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    }),
  ]);

  return { id: role.id };
}

/**
 * Usuario inicial con rol Administrador y vínculo al local principal.
 * Si el usuario ya existe no se sobrescribe su contraseña (evita resetearla
 * accidentalmente al volver a correr el seed).
 */
/**
 * Rol de demo "Cajero": en una base nueva lo crea con los permisos operativos
 * de mostrador, descuentos y facturacion; si ya existe, solo agrega los que
 * falten sin tocar los demas permisos configurados.
 */
async function seedCajeroDemoPermissions(
  permissionIdsByKey: Map<string, number>,
): Promise<{ created: boolean; assigned: number }> {
  const keys = [
    PERMISSIONS.mostrador.vender,
    PERMISSIONS.mostrador.anular,
    PERMISSIONS.descuentos.aplicar,
    PERMISSIONS.facturacion.ver,
    PERMISSIONS.facturacion.emitir,
  ];
  const permissionIds = keys
    .map((key) => permissionIdsByKey.get(key))
    .filter((id): id is number => id !== undefined);
  const existingRole = await prisma.role.findFirst({
    where: { name: { equals: 'Cajero', mode: 'insensitive' }, isSystem: false },
    select: { id: true },
  });
  if (!existingRole) {
    await prisma.role.create({
      data: {
        name: 'Cajero',
        description: 'Rol demo de caja: mostrador, descuentos y facturacion.',
        isSystem: false,
        permissions: {
          create: permissionIds.map((permissionId) => ({ permissionId })),
        },
      },
    });
    return { created: true, assigned: permissionIds.length };
  }
  const existing = await prisma.rolePermission.findMany({
    where: { roleId: existingRole.id },
    select: { permissionId: true },
  });
  const held = new Set(existing.map((row) => row.permissionId));
  const missing = permissionIds.filter((id) => !held.has(id));
  if (missing.length === 0) return { created: false, assigned: 0 };
  await prisma.rolePermission.createMany({
    data: missing.map((permissionId) => ({ roleId: existingRole.id, permissionId })),
    skipDuplicates: true,
  });
  return { created: false, assigned: missing.length };
}

async function seedAdminUser(branchId: number, adminRoleId: number): Promise<string> {
  const email = requireEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const password = requireEnv('SEED_ADMIN_PASSWORD');
  const name = process.env.SEED_ADMIN_NAME?.trim() || 'Administrador';

  const existing = await prisma.user.findUnique({ where: { email } });

  let userId: number;

  if (existing) {
    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: { roleId: adminRoleId, isActive: true },
    });
    userId = updated.id;
    console.log(`  · El usuario inicial ${email} ya existía; se conservó su contraseña.`);
  } else {
    if (password.length < 8) {
      throw new Error('SEED_ADMIN_PASSWORD debe tener al menos 8 caracteres.');
    }
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const created = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash,
        roleId: adminRoleId,
        isActive: true,
      },
    });
    userId = created.id;
    console.log(`  · Usuario inicial creado: ${email}`);
  }

  await prisma.userBranch.upsert({
    where: { userId_branchId: { userId, branchId } },
    update: { isDefault: true },
    create: { userId, branchId, isDefault: true },
  });

  return email;
}

async function main(): Promise<void> {
  console.log('Sembrando datos iniciales de Vintia...');

  const branch = await seedBranchAndSettings();
  console.log(`  · Local: ${branch.name} (id=${branch.id})`);

  const seriesCreated = await seedDocumentSeries(branch.id);
  console.log(
    `  · Series de comprobantes: ${DEFAULT_DOCUMENT_SERIES.map((item) => `${item.documentType}=${item.serie}`).join(', ')} (nuevas: ${seriesCreated})`,
  );

  const { idByKey, totalNodes, totalLeaves } = await seedPermissions();
  console.log(`  · Permisos: ${totalNodes} nodos (${totalLeaves} hojas de acción)`);

  const adminRole = await seedAdminRole(idByKey);
  console.log(`  · Rol de sistema "${SYSTEM_ROLE_ADMIN}" (id=${adminRole.id}) con ${PERMISSION_LEAF_KEYS.length} permisos`);

  const adminEmail = await seedAdminUser(branch.id, adminRole.id);
  console.log(`  · Usuario administrador: ${adminEmail}`);

  const cajero = await seedCajeroDemoPermissions(idByKey);
  if (cajero.created) {
    console.log(`  · Rol demo "Cajero" creado con ${cajero.assigned} permisos`);
  } else if (cajero.assigned > 0) {
    console.log(`  · Rol demo "Cajero": ${cajero.assigned} permisos nuevos asignados`);
  }

  console.log('Seed completado correctamente.');
}

main()
  .catch((error: unknown) => {
    console.error('Error durante el seed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
