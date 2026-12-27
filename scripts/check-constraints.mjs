#!/usr/bin/env node
/**
 * Verificador del piso de CONSTRAINTS.md para Vintia (sin dependencias nuevas).
 *
 * Comprueba:
 * - Sin comentarios de supresión (src, tests, seed).
 * - Sin `any` en código de producción.
 * - Sin stubs/trabajo sin terminar en producción.
 * - Sin pruebas saltadas (`.skip`/`.todo`/xit/xdescribe).
 * - Sin campos `Float` en schema.prisma.
 * - Todo controlador: rutas del personal con @RequirePermissions (método o clase) y
 *   escrituras con @Idempotent(); excepciones documentadas solo para health/auth.
 *
 * Salida: 0 = limpio, 1 = hallazgos, 2 = no se pudo ejecutar.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const rel = (file) => path.relative(root, file).replace(/\\/g, '/');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const findings = [];
function flag(rule, file, line, text) {
  findings.push({ rule, file: rel(file), line, text: text.trim().slice(0, 160) });
}

const SUPPRESSIONS =
  /@ts-ignore|@ts-expect-error|@ts-nocheck|eslint-disable|biome-ignore|istanbul ignore|nosemgrep|gitleaks:allow|Stryker disable/;
const ANY_PRODUCTION =
  /(?::\s*any\b|\bas\s+any\b|<any>|\bany\s*\[\s*\]|\bRecord\s*<[^>\n]*\bany\b|\btype\s+[A-Za-z_$][\w$]*\s*=\s*any\b)/;
const UNFINISHED =
  /throw new (Error|NotImplemented)[^;\n]*[Nn]ot implemented|throw new NotImplementedException\s*\(|catch\s*\([^)]*\)\s*\{\s*\}|catch\s*\{\s*\}|\bTODO\b|\bFIXME\b/;
const TEST_SKIPS = /\.(skip|todo)\b|\bxit\(|\bxdescribe\(/;

function scan(files, fn) {
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => fn(file, line, index + 1));
  }
}

try {
  const prodRoots = ['apps/api/src', 'apps/admin/src', 'apps/customer/src', 'packages/shared/src'];
  const prodFiles = prodRoots
    .flatMap((dir) => walk(path.join(root, dir)))
    .filter((file) => /\.(ts|tsx)$/.test(file));
  const testFiles = walk(path.join(root, 'apps/api/test')).filter((file) => /\.(ts|tsx)$/.test(file));
  const seedFile = path.join(root, 'apps/api/prisma/seed.ts');
  const seedFiles = fs.existsSync(seedFile) ? [seedFile] : [];
  const codeFiles = [...prodFiles, ...testFiles, ...seedFiles];

  // 1. Supresiones y pruebas saltadas.
  scan(codeFiles, (file, line, lineNo) => {
    if (SUPPRESSIONS.test(line)) flag('silenced-checker', file, lineNo, line);
  });
  scan(testFiles, (file, line, lineNo) => {
    if (TEST_SKIPS.test(line)) flag('test-made-easier', file, lineNo, line);
  });

  // 2. Sin any / trabajo sin terminar en producción (y seed).
  scan([...prodFiles, ...seedFiles], (file, line, lineNo) => {
    if (ANY_PRODUCTION.test(line)) flag('any-in-production', file, lineNo, line);
    if (UNFINISHED.test(line)) flag('unfinished-work', file, lineNo, line);
  });

  // 3. Prisma: sin Float en campos (los comentarios están permitidos).
  const schemaFile = path.join(root, 'apps/api/prisma/schema.prisma');
  if (!fs.existsSync(schemaFile)) {
    console.error('constraints: no se encontró apps/api/prisma/schema.prisma');
    process.exit(2);
  }
  fs.readFileSync(schemaFile, 'utf8')
    .split(/\r?\n/)
    .forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('//') && /\bFloat\b/.test(trimmed)) {
        flag('prisma-float', schemaFile, index + 1, line);
      }
    });

  // 4. Controladores: permisos e idempotencia.
  const apiRequire = createRequire(path.join(root, 'apps/api/package.json'));
  const ts = apiRequire('typescript');
  const controllerFiles = walk(path.join(root, 'apps/api/src')).filter((file) =>
    file.endsWith('.controller.ts'),
  );
  const ROUTE_DECORATORS = new Set(['Get', 'Post', 'Patch', 'Put', 'Delete']);
  const WRITE_DECORATORS = new Set(['Post', 'Patch', 'Put', 'Delete']);
  // EX-03: perfil propio (cualquier JWT del personal, sin permiso específico).
  const AUTH_ONLY_ROUTES = new Set([
    'logout',
    'me',
    'updateMe',
    'uploadAvatar',
    'removeAvatar',
  ]);
  // Excepción EX-02 de CONSTRAINTS.md: progreso de guías solo con JWT del personal.
  const JWT_ONLY_ROUTE_EXCEPTIONS = new Set([
    'guides.controller.ts:getProgress',
    'guides.controller.ts:saveProgress',
  ]);
  // Escrituras de AuthController que no usan Idempotency-Key por diseño.
  const AUTH_NON_IDEMPOTENT_ROUTES = new Set(['login', 'refresh', 'logout']);
  const decoratorsOf = (node) => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []);
  const decoratorName = (decorator) => {
    const expr = decorator.expression;
    if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) return expr.expression.text;
    if (ts.isIdentifier(expr)) return expr.text;
    return null;
  };

  let routeCount = 0;
  for (const file of controllerFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const baseName = path.basename(file);
    for (const statement of source.statements) {
      if (!ts.isClassDeclaration(statement)) continue;
      const classDecorators = decoratorsOf(statement).map(decoratorName).filter(Boolean);
      if (!classDecorators.includes('Controller')) continue;
      const classRequiresPermission =
        classDecorators.includes('RequirePermissions') ||
        classDecorators.includes('RequireAnyPermissions');
      const classIsPublic = classDecorators.includes('Public');
      for (const member of statement.members) {
        if (!ts.isMethodDeclaration(member)) continue;
        const methodDecorators = decoratorsOf(member);
        const names = methodDecorators.map(decoratorName).filter(Boolean);
        const route = names.find((name) => ROUTE_DECORATORS.has(name));
        if (!route) continue;
        routeCount += 1;
        const methodName =
          member.name && ts.isIdentifier(member.name) ? member.name.text : member.name.getText(source);
        const anchor = methodDecorators[0] ?? member;
        const lineNo = source.getLineAndCharacterOfPosition(anchor.getStart(source)).line + 1;
        const isPublic = classIsPublic || names.includes('Public');
        const hasPermission =
          classRequiresPermission ||
          names.includes('RequirePermissions') ||
          names.includes('RequireAnyPermissions');
        const isAuthOnlyException = baseName === 'auth.controller.ts' && AUTH_ONLY_ROUTES.has(methodName);
        const isJwtOnlyException = JWT_ONLY_ROUTE_EXCEPTIONS.has(`${baseName}:${methodName}`);
        if (!isPublic && !hasPermission && !isAuthOnlyException && !isJwtOnlyException) {
          flag(
            'endpoint-without-permission',
            file,
            lineNo,
            `${methodName} (@${route}) sin @RequirePermissions`,
          );
        }
        const isAuthNonIdempotent =
          baseName === 'auth.controller.ts' && AUTH_NON_IDEMPOTENT_ROUTES.has(methodName);
        if (WRITE_DECORATORS.has(route) && !isPublic && !isAuthNonIdempotent) {
          if (!names.includes('Idempotent')) {
            flag(
              'write-without-idempotency',
              file,
              lineNo,
              `${methodName} (@${route}) sin @Idempotent()`,
            );
          }
        }
      }
    }
  }

  if (findings.length > 0) {
    console.error(`constraints: ${findings.length} hallazgo(s):`);
    for (const finding of findings) {
      console.error(
        `  [${finding.rule}] ${finding.file}:${finding.line}  ${finding.text}`,
      );
    }
    console.error('\nCorrige el código o sigue el procedimiento de excepciones de CONSTRAINTS.md.');
    process.exit(1);
  }

  console.log(
    `constraints: clean (${prodFiles.length} archivos de producción, ${testFiles.length} de pruebas, ` +
      `${controllerFiles.length} controladores, ${routeCount} rutas)`,
  );
  process.exit(0);
} catch (error) {
  console.error('constraints: no se pudo ejecutar el verificador:', error);
  process.exit(2);
}
