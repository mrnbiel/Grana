// Recuperação em cópia PostgreSQL local preparada com 001–009 e a identidade original.
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

async function main() {
  const [arquivo, dono] = process.argv.slice(2);
  if (!arquivo || !/^[0-9a-f-]{36}$/i.test(dono || '') || !process.env.PGDATABASE) {
    throw Error('Informe o JSON, o UUID esperado da conta e PGDATABASE da cópia local.');
  }
  const snapshot = JSON.parse(fs.readFileSync(arquivo,'utf8'));
  if (snapshot.conta !== dono || snapshot.version !== 3) throw Error('Conta ou versão incompatível.');
  const client = new Client({host:'127.0.0.1'});
  await client.connect();
  try {
    await client.query('begin');
    await client.query(fs.readFileSync(path.join(__dirname,'../supabase/RESTAURAR_COPIA_ISOLADA.sql'),'utf8'));
    await client.query('select pg_temp.grana_restaurar_copia($1::jsonb,$2::uuid)',[JSON.stringify(snapshot),dono]);
    await client.query('commit');
    console.log('Cópia local conferida com o arquivo.');
  } catch(error) {
    await client.query('rollback');
    throw error;
  } finally { await client.end(); }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
