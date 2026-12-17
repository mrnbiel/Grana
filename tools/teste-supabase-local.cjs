// Executar na raiz da cópia de revisão. Usa exclusivamente loopback e um cluster novo.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const http = require('node:http'), crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const lab = path.resolve(process.env.GRANA_LAB || '../grana-lab');
const deps = createRequire(path.join(lab,'package.json'));
const { chromium } = require('playwright');
const root = process.cwd();
const stamp = crypto.randomBytes(24).toString('hex');
const site = 'http://127.0.0.1:18990';
function jwt(payload) {
  const enc = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const msg=enc({alg:'HS256',typ:'JWT'})+'.'+enc(payload);
  return msg+'.'+crypto.createHmac('sha256',stamp).update(msg).digest('base64url');
}
const children=[];
function service(file,args,env,cwd=lab) {
  const child=spawn(path.join(lab,file),args,{cwd,env:{PATH:process.env.PATH,...env},stdio:['ignore','pipe','pipe']});
  // Guarda somente diagnósticos em memória; nunca escreve chaves, conexões ou payloads nas saídas.
  let issue='';
  for(const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{
    for(const line of String(chunk).split('\n')) {
      if(/fatal|error|failed|panic/i.test(line)) issue=line.replace(/postgres(?:ql)?:\/\/[^\s"]+/gi,'[conexão]').replace(/[a-f0-9]{40,}/gi,'[redigido]').slice(-390);
    }
  });
  children.push(child); return {child,issue:()=>issue};
}
async function ready(url,svc) {
  for(let i=0;i<120;i++) {
    if(svc.child.exitCode!==null) throw Error('Serviço encerrou: '+svc.issue());
    try {if((await fetch(url)).ok)return;}catch{}
    await new Promise(r=>setTimeout(r,200));
  }
  throw Error('Serviço indisponível: '+svc.issue());
}
async function main() {
  const {default:Embedded}=await import(deps.resolve('embedded-postgres'));
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'grana-lab-'));
  const pg=new Embedded({databaseDir:path.join(temp,'pg'),user:'postgres',password:stamp,port:18993,
    persistent:false,postgresFlags:['-c','listen_addresses=127.0.0.1','-c','unix_socket_directories='],
    onLog:s=>{if(/fatal|could not|invalid|failed/i.test(s))console.error(s.replaceAll(stamp,"[redigido]"));},onError:()=>{}});
  let admin,server,browser;
  try {
    await pg.initialise(); await pg.start(); admin=pg.getPgClient('postgres','127.0.0.1'); await admin.connect();
    await admin.query("create role service_role; create role anon; create role authenticated; create role authenticator login password '"+stamp+"'; grant anon,authenticated to authenticator; create schema auth; create role lab_auth login password '"+stamp+"'; alter schema auth owner to lab_auth; alter role lab_auth set search_path=auth,public; grant usage on schema auth to authenticated,anon; create extension if not exists pgcrypto");
    const conn=user=>'postgres://'+user+':'+stamp+'@127.0.0.1:18993/postgres?sslmode=disable';
    fs.symlinkSync(path.join(lab,'auth-migrations'),path.join(temp,'migrations'));
    const authEnv={GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:conn('lab_auth'),GOTRUE_DB_NAMESPACE:'auth',
      GOTRUE_DB_MIGRATIONS_PATH:path.join(lab,'auth-migrations'),GOTRUE_JWT_SECRET:stamp,GOTRUE_JWT_EXP:'120',GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',
      GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:'18991',GOTRUE_SITE_URL:site,API_EXTERNAL_URL:site+'/auth/v1',
      GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',GOTRUE_RATE_LIMIT_EMAIL_SENT:'100'};
    const migration=service('auth',['migrate'],authEnv,temp);
    const code=await new Promise(resolve=>migration.child.once('exit',resolve));
    if(code!==0)throw Error('Migração de Auth: '+migration.issue());
    const auth=service('auth',['serve'],authEnv,temp);
    await ready('http://127.0.0.1:18991/health',auth);
    await admin.query(fs.readFileSync(process.env.GRANA_SCHEMA || '../grana-lab-schema.sql','utf8'));
    for(const f of fs.readdirSync('supabase/migrations').sort()) await admin.query(fs.readFileSync('supabase/migrations/'+f,'utf8'));
    for(const script of ['RESTAURAR_COPIA_ISOLADA.sql','teste_backup_fechamento.sql','TRIAGEM_CARTOES_SOMENTE_LEITURA.sql']) {
      await admin.query(fs.readFileSync('supabase/'+script,'utf8'));
    }
    console.log('OK PostgreSQL: restauração repetida, conflitos, rollback e triagem somente leitura.');
    await admin.query('insert into auth.users(id) values(gen_random_uuid()),(gen_random_uuid())');
    for(const script of ['teste_categorias_etapa_2.sql','teste_recorrencias_etapa_2.sql','teste_metas_etapa_3.sql',
      'teste_isolamento_metas_etapa_3.sql','teste_cartoes_etapa_4.sql','teste_orcamentos_etapa_5.sql']) {
      await admin.query(fs.readFileSync('supabase/'+script,'utf8'));
      console.log('OK PostgreSQL: '+script);
    }
    const rest=service('postgrest',[],{PGRST_DB_URI:conn('authenticator'),PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',
      PGRST_JWT_SECRET:stamp,PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:'18992'});
    await ready('http://127.0.0.1:18992/',rest);
    const anon=jwt({role:'anon',exp:Math.floor(Date.now()/1000)+3600});
    server=http.createServer((req,res)=>{
      const url=new URL(req.url,site);
      const prefix=['/auth/v1','/rest/v1'].find(p=>url.pathname.startsWith(p+'/'));
      if(prefix){
        const outgoing=http.request({hostname:'127.0.0.1',port:prefix==='/auth/v1'?18991:18992,
          method:req.method,path:req.url.slice(prefix.length),headers:{...req.headers,host:'127.0.0.1'}},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
        outgoing.on('error',()=>{res.statusCode=502;res.end()});req.pipe(outgoing);return;
      }
      if(url.pathname==='/js/supabase-config.js'){res.setHeader('Content-Type','text/javascript');res.end('window.granaDB=supabase.createClient(location.origin,'+JSON.stringify(anon)+');');return;}
      let body,type;
      if(url.pathname==='/'){body=fs.readFileSync('index.html','utf8').replace('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2','/sdk.js');type='text/html';}
      else if(url.pathname==='/sdk.js'){body=fs.readFileSync(process.env.GRANA_SDK || path.join(lab,'node_modules/@supabase/supabase-js/dist/umd/supabase.js'));type='text/javascript';}
      else if(url.pathname==='/js/app.js'||/^\/css\/[\w-]+\.css$/.test(url.pathname)){body=fs.readFileSync(path.join(root,url.pathname));type=url.pathname.endsWith('js')?'text/javascript':'text/css';}
      else {res.writeHead(404);res.end();return;}
      res.setHeader('Content-Type',type);res.end(body);
    });
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18990,'127.0.0.1',resolve)});
    browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
    const ctx1=await browser.newContext(),ctx2=await browser.newContext();
    for(const ctx of [ctx1,ctx2]) await ctx.route('**/*',r=>new URL(r.request().url()).origin===site?r.continue():r.abort());
    const one=await ctx1.newPage(),two=await ctx2.newPage();
    async function fields(page,values,form){
      await page.evaluate(({values,form})=>{
        for(const [id,value] of Object.entries(values))document.getElementById(id).value=value;
        document.getElementById(form).requestSubmit();
      },{values,form});
    }
    async function visible(page,check){
      try { await page.waitForFunction(check,null,{timeout:14000}); }
      catch(e){const msg=await page.evaluate(()=>['loginError','registerError','confirmMsg'].map(id=>document.getElementById(id)?.textContent).filter(Boolean).join(' / '));throw Error('Fluxo da interface: '+msg+' ('+check+')');}
    }
    async function signup(page,tag,cpf){
      if(page.url()==='about:blank') await page.goto(site);
      await page.locator('#registerModeBtn').click();
      await fields(page,{registerName:'Teste',registerSurname:'Laboratório',registerEmail:tag+'@example.test',registerPassword:stamp},'registerForm');
      await visible(page,()=>document.querySelector('#registerBirth').required);
      await fields(page,{registerBirth:'1990-01-01',registerCpf:cpf},'registerForm');
      await visible(page,()=>document.querySelector('#authGate').hidden);
    }
    await signup(one,'contaa','52998224725');
    await require('./teste-mobile.cjs')(one);
    await two.goto(site);
    await fields(two,{loginEmail:'contaa@example.test',loginPassword:stamp},'loginForm');
    await visible(two,()=>document.querySelector('#authGate').hidden);
    await fields(one,{txAmount:'13.27',txDesc:'Despesa fictícia sincronizada'},'txForm');
    await visible(one,()=>document.querySelector('#txDesc').value==='');
    await two.reload();
    await visible(two,()=>document.querySelector('#authGate').hidden);
    const snapshot=await two.evaluate(()=>window.createBackup());
    assert.equal(snapshot.tabelas.transacoes.length,1);
    assert.equal(Number(snapshot.tabelas.transacoes[0].valor),13.27);
    assert.ok(await two.evaluate(()=>document.querySelector('main').textContent.includes('Despesa fictícia sincronizada')));
    assert.ok(await two.locator('#calGrid .cal-event').count());
    await one.evaluate(()=>document.getElementById('privacyToggle').click());
    assert.equal(await one.locator('body').evaluate(b=>b.classList.contains('privacy-mode')),true);
    assert.equal(await two.locator('body').evaluate(b=>b.classList.contains('privacy-mode')),false);
    for(const [button,type] of [['expJson','json'],['expExcel','xls'],['expPdf','pdf']]) {
      const [download]=await Promise.all([two.waitForEvent('download'),two.evaluate(id=>document.getElementById(id).click(),button)]);
      const bytes=fs.readFileSync(await download.path());
      if(type==='json') assert.deepEqual(JSON.parse(bytes),snapshot);
      if(type==='xls') assert.ok(bytes.toString().includes('Despesa fictícia sincronizada'));
      if(type==='pdf') assert.equal(bytes.subarray(0,4).toString(),'%PDF');
    }
    console.log('OK navegador: calendário, privacidade independente, exportações JSON, Excel e PDF.');
    await Promise.all([two.waitForNavigation(),two.evaluate(s=>window.restoreBackup(s),snapshot)]);
    await visible(two,()=>document.querySelector('#authGate').hidden);
    const mismatch=await two.evaluate(async s=>{
      s.tabelas.transacoes[0].valor=99;
      try {await window.restoreBackup(s);return false;} catch(e){return e.message.includes('difere');}
    },snapshot);
    assert.equal(mismatch,true);
    assert.ok(await two.evaluate(async ()=>{
      const legacy={transactions:[{id:5,remoteId:crypto.randomUUID(),type:'despesa',amount:1,desc:'Legado',cat:'Outros',date:'2028-01-01'}]};
      try {await window.restoreBackup(legacy);return false;} catch(e){return e.message.includes('remotos ausentes');}
    }));
    await Promise.all([two.waitForNavigation(),two.evaluate(()=>document.getElementById('profileLogoutBtn').click())]);
    await visible(two,()=>!document.querySelector('#authGate').hidden && !window.granaUserId);
    await signup(two,'contab','11144477735');
    const b=await two.evaluate(()=>window.createBackup());
    assert.notEqual(b.conta,snapshot.conta);assert.equal(b.tabelas.transacoes.length,0);
    assert.equal(await two.evaluate(()=>document.querySelector('main').textContent.includes('Despesa fictícia sincronizada')),false);
    assert.equal(await two.evaluate(async a=>(await window.granaDB.rpc('grana_backup_financeiro',{conta:a})).error!=null,snapshot.conta),true);
    await require('./teste-mobile.cjs').testarModulos(two);
    // Invalida somente a renovação da conta B no cluster descartável.
    const lifetime = await two.evaluate(async () => {
      const auth = window.granaDB.auth;
      await auth.stopAutoRefresh();
      const {data} = await auth.getSession();
      auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') sessionStorage.setItem('qa-signed-out','1'); });
      return data.session.expires_at * 1000 - Date.now();
    });
    assert.ok(lifetime > 0 && lifetime <= 121000);
    const revoked = await admin.query('delete from auth.refresh_tokens where user_id::text=$1',[b.conta]);
    assert.ok(revoked.rowCount > 0);
    const rejected = await two.evaluate(async () => (await window.granaDB.auth.refreshSession()).error?.code);
    assert.equal(rejected,'refresh_token_not_found');
    assert.ok(await two.evaluate(()=>Boolean(window.granaUserId)));
    console.log('OK renovação proativa recusada com acesso ainda válido. Aguardando expiração real do JWT local.');
    await new Promise(resolve=>setTimeout(resolve,lifetime+1500));
    await two.evaluate(()=>{void window.granaDB.auth.refreshSession()});
    await visible(two,()=>!document.querySelector('#authGate').hidden && !window.granaUserId);
    assert.equal(await two.evaluate(()=>sessionStorage.getItem('qa-signed-out')),'1');
    assert.ok(await two.locator('.mobile-tabs').isHidden());
    await fields(two,{loginEmail:'contab@example.test',loginPassword:stamp},'loginForm');
    await visible(two,()=>document.querySelector('#authGate').hidden);
    console.log('OK sessão local: renovação revogada, retorno à tela protegida e novo login.');
    console.log('OK Supabase Auth + PostgREST + PostgreSQL: cadastro, perfil, login em dois contextos Chromium, leitura após recarga, logout, segunda conta, bloqueio entre contas.');
  } finally {
    if(browser) await browser.close();
    if(server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    for(const child of children)child.kill();
    if(admin) await admin.end();
    if(pg.process && pg.process.exitCode === null) await pg.stop();
  }
}
main().catch(e=>{console.error(e?.message || "PostgreSQL encerrou antes de iniciar");process.exitCode=1});
