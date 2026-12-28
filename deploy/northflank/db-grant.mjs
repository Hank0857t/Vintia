// Genera el SQL que otorga CREATE sobre la base de datos al usuario de la app.
// En el addon PostgreSQL de Northflank el usuario de POSTGRES_URI puede crear
// tablas en public pero no tiene CREATE sobre la base, y la primera migracion
// (`20261219000000_init`) empieza con `CREATE SCHEMA IF NOT EXISTS "public";`,
// que exige ese privilegio. El entrypoint ejecuta este SQL con la URL de
// administracion (POSTGRES_URI_ADMIN) antes de migrar.
import { writeFileSync } from 'node:fs';

const url = new URL(process.env.DATABASE_URL ?? '');
const user = decodeURIComponent(url.username);
const database = decodeURIComponent((url.pathname || '').replace(/^\//, ''));

if (!user || !database) {
  console.error('DATABASE_URL no tiene usuario o base de datos.');
  process.exit(1);
}

const quote = (value) => `'${value.replace(/'/g, "''")}'`;
const sql = `DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO %I', ${quote(database)}, ${quote(user)}); END $$;\n`;

const output = process.argv[2] || '/tmp/vintia-grant.sql';
writeFileSync(output, sql, { encoding: 'utf8' });
