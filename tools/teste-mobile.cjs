const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async function testarMobile(page) {
  const tab = key => page.locator('[data-tab="'+key+'"]').click();
  const open = key => page.locator('[data-mobile="'+key+'"]:visible').click();
  const active = async (id, section) => {
    await page.locator('#'+id+'.active').waitFor();
    assert.equal(await page.locator('.mobile-tabs [aria-current]').getAttribute('data-tab'),section);
    const size = await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
    assert.ok(size[1]<=size[0],id+': '+size);
  };
  for (const width of [320,360,393,700,701,1280]) {
    await page.setViewportSize({width,height:830});
    if(width>700){
      await page.locator('.sidebar [data-page="inicio"]').click();
      if(process.env.GRANA_BASELINE && process.env.GRANA_SCREENSHOTS && width===1280){
        const base = await page.context().newPage();
        await base.setViewportSize({width,height:830});
        await base.route('**/*',async route=>{
          const url=new URL(route.request().url());
          if(url.origin!==new URL(page.url()).origin) return route.abort();
          if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(process.env.GRANA_BASELINE,'index.html'),'utf8').replace('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2','/sdk.js')});
          if(url.pathname==='/js/app.js'||url.pathname.startsWith('/css/')) return route.fulfill({path:path.join(process.env.GRANA_BASELINE,url.pathname)});
          return route.continue();
        });
        await base.goto(page.url());await base.locator('#calGrid').waitFor({state:'attached'});
        for(const [view,name] of [[base,'main'],[page,'candidato']]){
          await view.evaluate(()=>{scrollTo(0,0);document.activeElement.blur()});
          await view.screenshot({path:path.join(process.env.GRANA_SCREENSHOTS,'desktop-'+name+'.png'),animations:'disabled'});
        }
        await base.close();
      }
      assert.ok(await page.locator('.sidebar').isVisible());
      assert.ok(await page.locator('.mobile-tabs').isHidden());
      await page.locator('.sidebar [data-page="metas"]').click();
      await page.locator('#metas.active').waitFor();
      await page.locator('.sidebar [data-page="inicio"]').click();
      continue;
    }
    await tab('inicio'); await active('inicio','inicio');
    const box = await page.locator('#privacyToggle').boundingBox();
    assert.deepEqual([box.width,box.height],[48,48]);
    await page.locator('#privacyToggle').focus(); await page.keyboard.press('Enter');
    assert.ok(await page.locator('body.privacy-mode').count());
    await open('alertas'); await active('alertas','inicio'); await page.goBack();
    await page.locator('#inicio.active').waitFor(); await page.locator('#privacyToggle').click();
    await open('new'); await active('lancamentos','lancamentos');
    assert.ok(await page.locator('#txAmount').evaluate(e=>e===document.activeElement));
    for(const [key,id] of [['cards','prioridades'],['fixos','fixos'],['calendario','calendario']]){
      await open(key);await active(id,'lancamentos');await page.locator('#mobileBack').click();
      await page.locator('#lancamentos.active').waitFor();
    }
    await tab('planejar');for(const [key,id] of [['metas','metas'],['budgets','prioridades']]){
      await open(key);await active(id,'planejar');await page.goBack();
    }
    await tab('mais'); await active('mais','mais');
    assert.ok(await page.locator('[data-mobile="admin"]').isHidden());
    await open('profile');await page.locator('#profileMenu').waitFor();await open('profile');
    await open('graficos');await active('graficos','mais');await page.goBack();
    await open('arquivos');await open('export');await page.locator('#exportModal').waitFor();
    await page.locator('#exportModal button').last().click();
    if(width===393) await testarLancamentos(page,tab,open);
    await tab('inicio');
    if (process.env.GRANA_SCREENSHOTS) await page.screenshot({path:path.join(process.env.GRANA_SCREENSHOTS,'inicio-'+width+'.png')});
    console.log('OK navegação e controles em '+width+' px');
  }
};

async function testarLancamentos(page,tab,open) {
  const loc = s=>page.locator(s);
  await tab('inicio');await open('new');
  const selectedMonth=await loc('#monthFilter').inputValue();
  await loc('#txDesc').fill('Rascunho local');
  await open('fixos');await loc('#mobileBack').click();
  assert.equal(await loc('#txDesc').inputValue(),'Rascunho local');
  assert.equal(await loc('#monthFilter').inputValue(),selectedMonth);
  for(const type of ['receita','despesa']){
    if(await loc('#txForm').isHidden()) {await loc('#filterClear').click();await open('new');}
    const name='Operação de teste '+type;
    await loc('#txType').selectOption(type);
    await loc('#txAmount').fill('10.01');await loc('#txDesc').fill(name);
    const submit=loc('#txForm button[type=submit]');
    await page.context().setOffline(true);
    await submit.click();await loc('#confirmOk').waitFor();assert.equal(await loc('#txDesc').inputValue(),name);
    await page.context().setOffline(false);await loc('#confirmOk').click();
    await submit.dblclick();const row=loc('#txTable tr').filter({hasText:name});await row.waitFor();
    assert.equal(await row.count(),1);
    await loc('#mobileSearch').fill('inexistente');assert.ok(await row.isHidden());
    await loc('#mobileSearch').fill(name);assert.ok(await row.isVisible());await loc('#mobileSearch').fill('');
    await loc('#filterType').selectOption(type);await open('calendario');await loc('#mobileBack').click();
    assert.equal(await loc('#filterType').inputValue(),type);
    await row.getByLabel('Editar lançamento').click();await loc('#editAmount').fill('12.34');
    await loc('#editTxForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#txTable').textContent.includes('12,34'));
    await tab('inicio');assert.match(await loc('#stats .value').first().innerText(),/12,34/);
    await tab('lancamentos');await row.getByLabel('Excluir lançamento').click();await loc('#confirmCancel').click();await row.waitFor();
    await row.getByLabel('Excluir lançamento').click();await loc('#confirmOk').click();await row.waitFor({state:'detached'});
    await tab('inicio');assert.match(await loc('#stats .value').first().innerText(),/0,00/);await tab('lancamentos');
  }
  await loc('#filterClear').click();await loc('#monthFilter + button').click();await loc('#dpToday').click();
  assert.ok(await loc('#monthFilter + button').evaluate(e=>e===document.activeElement));
}

module.exports.testarModulos = async function testarModulos(page) {
  const L = s=>page.locator(s);
  const click = s=>L(s).click();
  const shot = async name=>{
    if (!process.env.GRANA_SCREENSHOTS) return;
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:path.join(process.env.GRANA_SCREENSHOTS,name+'.png')});
  };
  await page.setViewportSize({width:393,height:830});
  await click('[data-tab="lancamentos"]');
  assert.ok(await L('#txForm').isHidden());assert.ok(await L('#mobileSearch').isVisible());
  await shot('movimentos-393');
  await click('[data-mobile="cards"]');await click('#gpShowCard');
  await L('#gpCardName').fill('Cartão de teste');await L('#gpCardLimit').fill('100');
  await click('#gpCardSave'); await page.waitForFunction(()=>document.querySelector('#gpCardsList').textContent.includes('Cartão de teste'));
  await click('#gpShowPurchase');await L('#gpPurchaseDesc').fill('Compra de teste');
  await L('#gpPurchaseAmount').fill('10.01');await L('#gpPurchaseParts').fill('2');
  await click('#gpPurchaseForm button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('#gpInvoices').textContent.includes('Compra de teste'));
  const invoices=await L('#gpInvoices').innerText();assert.match(invoices,/5,00/);assert.match(invoices,/5,01/);await shot('cartoes-393');
  await click('[data-tab="lancamentos"]');await click('[data-mobile="fixos"]');
  await L('#fixedName').fill('Conta fixa de teste');await L('#fixedAmount').fill('7.50');
  await click('#fixedForm .primary');await page.waitForFunction(()=>document.querySelector('#fixedList').textContent.includes('Conta fixa de teste'));
  await click('[data-tab="planejar"]');await click('[data-mobile="metas"]');
  await L('#goalName').fill('Meta de teste');await L('#goalTarget').fill('250');
  await click('#goalForm .primary');await page.waitForFunction(()=>document.querySelector('#goalsList').textContent.includes('Meta de teste'));const competence=await L('#monthFilter').inputValue();
  await page.getByRole('button',{name:'Adicionar aporte',exact:true}).click();
  assert.equal(await L('#contributionMonth').inputValue(),competence);
  await L('#contributionAmount').fill('19.37');
  await click('#goalContributionForm button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('#goalsList .goal-contribution')?.textContent.includes('19,37'));
  await page.reload();await click('[data-tab="planejar"]');await click('[data-mobile="metas"]');
  const data=await page.evaluate(async()=> (await window.createBackup()).tabelas);
  const contributions=data.aportes_meta.filter(row=>row.competencia.startsWith(competence)&&Number(row.valor)===19.37);
  assert.equal(contributions.length,1);
  const expenses=data.transacoes.filter(row=>row.aporte_id===contributions[0].id);
  assert.equal(expenses.length,1);assert.equal(expenses[0].tipo,'despesa');
  assert.equal(Number(expenses[0].valor),19.37);assert.equal(expenses[0].data_transacao.slice(0,7),competence);
  await shot('metas-393');
  await click('[data-tab="planejar"]');await click('[data-mobile="budgets"]');await click('#gpShowBudget');
  await L('#gpBudgetLimit').fill('100');await click('#gpBudgetForm .primary');
  await L('.gp-budget-card').waitFor();await shot('orcamentos-393');
  await click('[data-tab="lancamentos"]');await click('[data-mobile="calendario"]');
  await L('#calGrid .cal-event').first().waitFor();
  await click('[data-tab="mais"]');await shot('mais-393');
  await page.reload();await L('[data-tab="planejar"]').waitFor();
  await click('[data-tab="planejar"]');await click('[data-mobile="budgets"]');
  assert.match(await L('.gp-budget-card').innerText(),/100,00/);
  console.log('OK Chromium móvel: compra de R$ 10,01 em duas faturas, fixa, meta, calendário, orçamento e recarga.');
};
