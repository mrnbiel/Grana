import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
const db=new PGlite();
await db.exec("create schema auth; create role anon; create role authenticated; create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}'); create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; grant usage on schema auth to authenticated;");
await db.exec(fs.readFileSync(process.env.GRANA_SCHEMA || '../grana-lab-schema.sql','utf8').replace('CREATE EXTENSION IF NOT EXISTS pgcrypto;',''));
await db.exec('insert into auth.users(id) values(gen_random_uuid()),(gen_random_uuid())');
for(const file of [...fs.readdirSync('supabase/migrations').sort().map(f=>'supabase/migrations/'+f),...process.argv.slice(2)]){
 try {await db.exec(fs.readFileSync(file,'utf8'));console.log('OK',file)}catch(e){console.error(file,e.message,e.where);process.exit(1)}
}
const {default:testar}=await import(process.cwd()+'/tools/teste-cartoes-ui.cjs');
await testar(db);
await db.close();
