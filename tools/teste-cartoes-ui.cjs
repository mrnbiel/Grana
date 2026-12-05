// Executar na raiz, com Playwright e Chromium disponíveis. Requer laboratório PGlite em memória.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

module.exports = async function testarInterface(db) {
  const user = (await db.query('select id from auth.users limit 1')).rows[0].id;
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec('set role authenticated');
  const category = (await db.query("insert into public.categorias(usuario_id,nome,tipo) values($1,'Outros','despesa') returning id",[user])).rows[0].id;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const rpc = {
      grana_importar_orcamentos: ['conta','registros'],
      grana_alterar_orcamento: ['conta','categoria','mes','valor','versao_esperada'],
      grana_ler_credito: ['conta'], grana_importar_cartoes: ['conta','dispositivo','cartoes','compras','faturas'],
      grana_gravar_cartao: ['conta','cartao','editar'], grana_gravar_compra: ['conta','compra','parcelas']
    };
    await page.exposeFunction('callLab', async (name,args) => {
      const keys = rpc[name];
      assert.ok(keys);
      const values = keys.map(k => k === 'conta' ? user : args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]);
      return (await db.query('select public.' + name + '(' + keys.map((_,i) => '$' + (i+1)).join(',') + ') as value', values)).rows[0].value;
    });
    await page.exposeFunction('readLab', async table => {
      if (table === 'categorias') return (await db.query('select * from public.categorias order by id')).rows;
      if (table === 'orcamentos') return (await db.query("select o.id,o.categoria_id,o.competencia::text,o.limite,o.versao,jsonb_build_object('nome',c.nome) as categorias from public.orcamentos o join public.categorias c on o.categoria_id=c.id where not o.excluido order by o.id")).rows;
      return [];
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://localhost') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: fs.readFileSync('index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'') });
      if (url.pathname === '/js/core/persistencia.js') return route.fulfill({ contentType:'text/javascript', body:
        'export const persistence={rpc:(n,a)=>window.callLab(n,a),select:t=>window.readLab(t)}; export const SESSION_CHANGED="changed";' });
      if (!/^\/(js|css)\/[\w./-]+\.(js|css)$/.test(url.pathname)) return route.abort();
      return route.fulfill({path:path.resolve('.' + url.pathname)});
    });
    async function abrir() {
      await page.goto('http://localhost');
      await page.evaluate(async () => {
        window.granaUserId='laboratorio'; window.render=()=>{}; window.granaExpenseCategories=()=>['Outros'];
        const {initCartoesOrcamentos}=await import('/js/features/cartoes-orcamentos.js');
        await initCartoesOrcamentos();
      });
    }
    await abrir();
    await page.evaluate(() => {
      document.querySelector('#gpCardName').value='Cartão fictício';
      document.querySelector('#gpCardLimit').value='500';
      document.querySelector('#gpCardForm').requestSubmit();
    });
    await page.waitForFunction(()=>document.querySelector('#gpCardsList').textContent.includes('Cartão fictício'));
    await page.evaluate(() => {
      document.querySelector('#gpPurchaseDesc').value='Compra fictícia';
      document.querySelector('#gpPurchaseAmount').value='10.01';
      document.querySelector('#gpPurchaseParts').value='3';
      document.querySelector('#gpPurchaseDate').value='2028-01-21';
      document.querySelector('#gpPurchaseForm').requestSubmit();
    });
    await page.waitForFunction(()=>document.querySelector('#gpInvoices').textContent.includes('Compra fictícia'));
    await abrir();
    assert.match(await page.locator('#gpInvoices').textContent(), /Compra fictícia/);
    assert.deepEqual((await db.query('select competencia::text as mes,valor::text as valor from public.parcelas_cartao order by numero')).rows, [
      {mes:'2028-02-01',valor:'3.33'},{mes:'2028-03-01',valor:'3.33'},{mes:'2028-04-01',valor:'3.35'}]);
    const month = '2028-02';
    await page.evaluate(month => {
      document.querySelector('#monthFilter').value=month;
      document.querySelector('#gpBudgetLimit').value='100';
      document.querySelector('#gpBudgetForm').requestSubmit();
    },month);
    await page.waitForFunction(()=>document.querySelector('.gp-budget-card') || !document.querySelector('#confirmModal').hidden);
    assert.ok(await page.locator('.gp-budget-card').count(), await page.locator('#confirmMsg').textContent());
    const alerts = await page.evaluate(async ({month,category}) => {
      const {appState}=await import('/js/core/estado.js');
      return [49.99,50,80,100].map(amount=>{
        appState.data.transactions=[{type:'despesa',categoryId:category,amount,date:month+'-10'},
          {type:'receita',categoryId:category,amount:100,date:month+'-10'},
          {type:'despesa',categoryId:category,amount:100,date:'2028-03-01'}];
        return window.granaBudgetAlerts(month).join('');
      });
    },{month,category});
    assert.equal(alerts[0],'');
    assert.match(alerts[1],/50%/); assert.match(alerts[2],/80%/); assert.match(alerts[3],/atingido/);
    await db.query("update public.categorias set nome='Categoria arquivada',nomes_anteriores=array[nome],ativa=false where id=$1",[category]);
    await abrir();
    await page.evaluate(month=>{
      const filter=document.querySelector('#monthFilter'); filter.value=month; filter.dispatchEvent(new Event('change'));
      document.querySelector('[data-gp-action="edit-budget"]').click();
      document.querySelector('#gpBudgetLimit').value='120.01'; document.querySelector('#gpBudgetForm').requestSubmit();
    },month);
    await page.waitForFunction(()=>document.querySelector('#gpBudgetsList').textContent.includes('120,01'));
    assert.match(await page.locator('#gpBudgetsList').textContent(),/Categoria arquivada/);
    await db.query("select public.grana_alterar_orcamento($1,$2,'2028-02-01',150,2)",[user,category]);
    await page.evaluate(()=>{
      document.querySelector('[data-gp-action="edit-budget"]').click();
      document.querySelector('#gpBudgetLimit').value='180';
      document.querySelector('#gpBudgetForm').requestSubmit();
    });
    await page.waitForFunction(()=>!document.querySelector('#confirmModal').hidden);
    assert.match(await page.locator('#confirmMsg').textContent(),/outra sessão/);
    assert.match(await page.locator('#gpBudgetsList').textContent(),/120,01/);
    assert.equal(Number((await db.query('select limite from public.orcamentos where categoria_id=$1',[category])).rows[0].limite),150);
    await abrir();
    await page.evaluate(month=>{
      const filter=document.querySelector('#monthFilter'); filter.value=month; filter.dispatchEvent(new Event('change'));
    },month);
    await page.evaluate(()=>{
      document.querySelector('[data-gp-action="delete-budget"]').click();
      document.querySelector('#confirmOk').click();
    });
    await page.waitForFunction(()=>!document.querySelector('.gp-budget-card'));
    assert.equal((await db.query('select excluido from public.orcamentos where categoria_id=$1',[category])).rows[0].excluido,true);
    console.log('OK Chromium: limite mensal, alertas 50/80/100, edição após renomear e arquivar, exclusão confirmada');
    assert.deepEqual(errors,[]);
    console.log('OK Chromium: cartão, compra, fechamento, rateio e recarga');
  } finally { await browser.close(); }
};
