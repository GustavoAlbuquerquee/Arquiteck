// Roda as migrações e os testes em SQL puro num Postgres em memória (PGlite),
// sem instalar Postgres. NÃO toca em nenhum banco real.
//
// O PGlite não é dependência do projeto: instale numa pasta à parte e aponte
// PGLITE_DIR para o pacote.
//   mkdir /tmp/pglite && cd /tmp/pglite && npm init -y && npm i @electric-sql/pglite@0.2.17
//   PGLITE_DIR=/tmp/pglite/node_modules/@electric-sql/pglite node supabase/tests/pglite.mjs
//
// Ordem: stub do Supabase -> schema legado -> seed -> migrações (2 vezes, para
// provar que são idempotentes) -> testes 05+ (SQL puro; os 02-04 usam
// comandos do psql e continuam no run.sh).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = process.env.PGLITE_DIR;
if (!dir) {
  console.error('Defina PGLITE_DIR apontando para node_modules/@electric-sql/pglite');
  process.exit(2);
}
const { PGlite } = await import(pathToFileURL(join(dir, 'dist/index.js')).href);
const { uuid_ossp } = await import(pathToFileURL(join(dir, 'dist/contrib/uuid_ossp.js')).href);

const db = new PGlite({ extensions: { uuid_ossp } });
const ler = (f) => readFileSync(join(raiz, f), 'utf8');

async function rodar(arquivo, { mostrar = false } = {}) {
  try {
    const resultados = await db.exec(ler(arquivo));
    if (mostrar) {
      for (const r of resultados) for (const linha of r.rows) if ('ok' in linha) console.log('  ok  ', linha.ok);
    }
    return true;
  } catch (err) {
    console.error(`FALHOU em ${arquivo}: ${err.message}`);
    if (err.where) console.error('  ', err.where);
    return false;
  }
}

const migracoes = readdirSync(join(raiz, 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => `supabase/migrations/${f}`);

const preparo = [
  'supabase/tests/00_stub_supabase.sql',
  'supabase-schema.sql',
  'supabase-migration-profiles.sql',
  'supabase-migration-roles.sql',
  'fase-12-white-label.sql',
  'fase-14-delete-auth-cascade.sql',
  'supabase/tests/01_seed.sql',
  ...migracoes,
  ...migracoes, // segunda vez: idempotência
];

for (const f of preparo) {
  if (!(await rodar(f))) process.exit(1);
}
console.log(`preparo ok (${migracoes.length} migrações, 2 vezes)`);

const testes = readdirSync(join(raiz, 'supabase/tests'))
  .filter((f) => /^\d\d_.*test\.sql$/.test(f))
  .sort();

let falhas = 0;
for (const f of testes) {
  const caminho = `supabase/tests/${f}`;
  if (/^\\/m.test(ler(caminho))) {
    console.log(`${f}: pulado (formato psql, rode com run.sh)`);
    continue;
  }
  console.log(`${f}:`);
  if (!(await rodar(caminho, { mostrar: true }))) falhas++;
}

await db.close();
if (falhas) {
  console.error(`${falhas} arquivo(s) de teste falharam`);
  process.exit(1);
}
console.log('todos os testes passaram');
