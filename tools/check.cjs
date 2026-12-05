const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const auth = fs.readFileSync(path.join(root,'js/core/auth.js'),'utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export .*;\r?$/gm,'');
const fields = {registerName:'Maria',registerSurname:'Silva',registerBirth:'2000-01-01',registerCpf:'529.982.247-25'};
const context = vm.createContext({document:{getElementById:id=>({value:fields[id]})}});
vm.runInContext(auth,context);
assert(context.validCpf('52998224725'));
assert(!context.validCpf('33333333333'));
assert(!context.validCpf('52998224724'));
assert.equal(context.profileValues('register').cpf,'52998224725');
assert.deepEqual(Array.from(context.missingProfileFields({nome:'Maria',sobrenome:'Silva',nascimento:null,cpf:null})),['data de nascimento','CPF']);
assert.equal(context.missingProfileFields({nome:'Maria',sobrenome:'Silva',nascimento:'2000-01-01',cpf:'52998224725'}).length,0);
fields.registerBirth='2000-02-30'; assert.throws(()=>context.profileValues('register'));
fields.registerBirth='2099-01-01'; assert.throws(()=>context.profileValues('register'));
const data = new Map();
const storageContext = vm.createContext({window:{},localStorage:{getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}});
vm.runInContext(fs.readFileSync(path.join(root,'js/core/armazenamento.js'),'utf8').replace(/^export .*;\r?$/gm,'')+'\nthis.storage=userStorage;',storageContext);
assert.throws(()=>storageContext.storage.getItem('vertice_data'));
storageContext.window.granaUserId='A'; storageContext.storage.setItem('vertice_data','A');
storageContext.window.granaUserId='B'; assert.equal(storageContext.storage.getItem('vertice_data'),null);
storageContext.storage.setItem('vertice_data','B');
storageContext.window.granaUserId='A'; assert.equal(storageContext.storage.getItem('vertice_data'),'A');
const stripModules = source => source.replace(/^import .*;\r?\n/gm,'').replace(/^export .*;\r?$/gm,'');
const txData = new Map();
const txContext = vm.createContext({
  window:{granaUserId:'user-a'}, crypto:{randomUUID:()=> 'device-1'},
  localStorage:{getItem:key=>txData.get(key)??null,setItem:(key,value)=>txData.set(key,value),removeItem:key=>txData.delete(key)}
});
const txSources = ['js/core/armazenamento.js','js/core/persistencia.js','js/core/categorias-persistencia.js','js/core/transacoes.js','js/core/recorrencias.js']
  .map(file=>stripModules(fs.readFileSync(path.join(root,file),'utf8'))).join('\n');
vm.runInContext(txSources+'\nthis.txApi={validTransaction,toRow,fromRow,createPersistence,serializeRecurrence,linkRecurringTransactions};',txContext);
const localTx={id:123,type:'despesa',amount:10.25,desc:'Mercado',cat:'Alimentação',date:'2026-11-26',fixedId:9};
assert(txContext.txApi.validTransaction(localTx));
assert(!txContext.txApi.validTransaction({...localTx,amount:0}));
assert(!txContext.txApi.validTransaction({...localTx,date:'2026-02-31'}));
const row=txContext.txApi.toRow(localTx);
assert.equal(row.origem_id,'legacy:device-1:123');
assert.equal(row.valor,10.25);
assert.equal(row.data_transacao,localTx.date);
assert.equal(row.origem,'manual');
assert.equal(row.metadados.fixedId,9);
const restored=txContext.txApi.fromRow({...row,id:'remote-1'});
assert.equal(restored.remoteId,'remote-1');
assert.equal(restored.fixedId,9);
const linked=txContext.txApi.fromRow({...row,id:'remote-2',origem_id:null,origem:'cartao',parcela_id:'parcela-2',metadados:{type:'receita'}});
assert.equal(linked.originId,null);
assert.equal(linked.type,'despesa');
assert.equal(linked.databaseOrigin,'cartao');
assert.equal(linked.installmentId,'parcela-2');
const sql=fs.readFileSync(path.join(root,'supabase/migrations/202611290001_transacoes.sql'),'utf8');
assert(!/create table public\.transacoes\s*\(/i.test(sql));
assert(sql.includes('security invoker'));
assert(sql.includes('primary key (usuario_id, origem_id)'));
const categorySql = fs.readFileSync(path.join(root,'supabase/migrations/202611290002_categorias.sql'),'utf8');
assert(categorySql.includes('lower(btrim(nome))'));
assert(categorySql.includes('set nome = novo_nome, nomes_anteriores'));
assert(!/delete\s+from\s+public\.categorias/i.test(categorySql));
const recurrenceSql = fs.readFileSync(path.join(root,'supabase/migrations/202611290003_recorrencias.sql'),'utf8');
assert(recurrenceSql.includes('on conflict (recorrencia_id, competencia) do nothing'));
assert(recurrenceSql.includes('grana_transacao_por_recorrencia_mes'));
assert(recurrenceSql.includes('for update'));
const rule = { name:'Academia', cat:'Saúde', amount:32.4, due:31, start:'2028-02' };
assert.equal(txContext.txApi.serializeRecurrence(rule, 'despesa').inicio, '2028-02-01');
assert.equal(txContext.txApi.serializeRecurrence(rule, 'despesa').valor, '32.40');
assert.throws(() => txContext.txApi.serializeRecurrence({...rule,start:'2028-13'}, 'despesa'));
const history = [{ recurrenceMonthId:'month-1', fixedId:9 }];
txContext.txApi.linkRecurringTransactions(history, {
  byMonthId: new Map([['month-1',{ recorrencia_id:'rule-1', competencia:'2028-02-01' }]]),
  byRuleId: new Map([['rule-1',{ id:'rule-1', tipo:'despesa', ativa:true }]])
});
assert.equal(history[0].fixedId,'rule-1');
assert.equal(history[0].recurrenceCompetence,'2028-02');
for (const name of ['index.html','index.modules.html']) {
 const html=fs.readFileSync(path.join(root,name),'utf8');
 assert.equal((html.match(/supabase-config.js/g)||[]).length,1);
 assert.equal((html.match(/supabase-js@2/g)||[]).length,1);
 assert(!(html.includes('src="js/main.js"')&&html.includes('src="js/app.js"')));
}
new vm.Script(fs.readFileSync(path.join(root,'js/app.js'),'utf8'));

async function checkSessionChange() {
  let currentUser = 'user-a';
  let authChanged;
  let respond;
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  const db = {
    auth: {
      getSession: async () => ({data:{session:currentUser ? {user:{id:currentUser}} : null}}),
      onAuthStateChange: callback => { authChanged = callback; }
    },
    rpc(name, args) {
      assert.equal(name, 'migrar_transacoes_locais');
      assert.equal(args.conta, 'user-a');
      return new Promise(resolve => {
        respond = resolve;
        requestStarted();
      });
    }
  };
  const repository = txContext.txApi.createPersistence(db);
  const request = repository.rpc('migrar_transacoes_locais', {conta:'outra-conta', registros:[]});
  await started;
  currentUser = 'user-b';
  txContext.window.granaUserId = currentUser;
  authChanged('SIGNED_IN', {user:{id:currentUser}});
  respond({data:1});
  await assert.rejects(request, {code:'GRANA_SESSION_CHANGED'});

  currentUser = null;
  authChanged('SIGNED_OUT', null);
  await assert.rejects(repository.rpc('migrar_transacoes_locais', {registros:[]}), {code:'AUTH_REQUIRED'});
}

async function checkCategoryImport() {
  const legacy = new Map([
    ['grana_usuario:A:grana_categorias_personalizadas_v1', '{"despesa":["Academia"],"receita":[]}'],
    ['grana_usuario:A:grana_categorias_padroes_excluidas_v1', '{"despesa":["Pets"],"receita":[]}']
  ]);
  const rows = [
    { id:'1', tipo:'despesa', nome:'Saúde e esporte', ativa:false, nomes_anteriores:['Academia'] },
    { id:'2', tipo:'despesa', nome:'Pets', ativa:true, nomes_anteriores:[] }
  ];
  const captured = [];
  const categoryContext = vm.createContext({
    window:{granaUserId:'A'},
    localStorage:{getItem:key=>legacy.get(key)??null},
    persistence:{
      async rpc(name, {registros}) { assert.equal(name,'grana_importar_categorias'); captured.push(...registros); },
      async select(table, columns, configure) {
        assert.equal(table,'categorias');
        const query = {order:()=>query,limit:()=>rows};
        return configure(query);
      }
    }
  });
  const categorySources = ['js/core/armazenamento.js','js/core/categorias-persistencia.js']
    .map(file=>stripModules(fs.readFileSync(path.join(root,file),'utf8'))).join('\n');
  vm.runInContext(categorySources+'\nthis.api={findCategory,importLocalCategories};',categoryContext);
  const result = await categoryContext.api.importLocalCategories({despesa:['Pets'],receita:[]});
  assert.equal(captured.find(row=>row.nome==='Pets').ativa,false);
  assert.equal(result.conflicts.length,1);
  assert.equal(categoryContext.api.findCategory('despesa',' ACADEMIA ').id,'1');
  assert.equal(categoryContext.api.findCategory('despesa','Academia').ativa,false);
  categoryContext.window.granaUserId = 'B';
  assert.equal(categoryContext.api.findCategory('despesa','Academia'),undefined);
}

async function checkGoalMigration() {
  const cache = new Map();
  const calls = [];
  const goal = { id:123, name:' Reserva ', target:120, saved:30.35,
    deadline:'2028-12-31', contributions:{'2028-02':12.34,'2028-03':8.01} };
  const goalRow = { id:'meta-1', legado_id:'123', nome:'Reserva', valor_alvo:'120.00',
    valor_inicial:'10.00', prazo:'2028-12-31', status:'ativa', atualizado_em:'2028-03-01T12:00:00Z' };
  const row = (id, month, value) => ({ id, meta_id:'meta-1', competencia:month+'-01',
    valor:value, data_aporte:month+'-10' });
  const rows = { metas:[goalRow], aportes_meta:[
    row('aporte-1','2028-02','12.34'), row('aporte-2','2028-03','8.01'),
    {...row('aporte-3','2028-02','999.00'), meta_id:'outra-meta'}
  ] };
  let selectError;
  const ctx = vm.createContext({
    userStorage:{getItem:key=>cache.get(key)??null,setItem:(key,value)=>cache.set(key,value)},
    ensureCategory:async (type,name)=>{
      assert.equal(type,'despesa');
      assert.equal(name,'Investimento');
      return {id:'cat-1'};
    },
    persistence:{
      async rpc(name,args) { calls.push([name,JSON.parse(JSON.stringify(args))]); },
      async select(table,_,configure) {
        if (selectError) throw selectError;
        const query = {order:column=>{ assert.equal(column,'id'); return query; },
          range:(from,to)=>rows[table].slice(from,to+1)};
        return configure(query);
      }
    }
  });
  const source = stripModules(fs.readFileSync(path.join(root,'js/core/metas.js'),'utf8'));
  vm.runInContext(source+'\nthis.api={loadGoals,saveContribution};',ctx);
  const result = await ctx.api.loadGoals([goal]);
  const input = calls[0][1].registros[0];
  assert.equal(calls[0][0],'grana_importar_metas');
  assert.equal(input.valor_inicial,'10.00');
  assert.deepEqual(input.aportes,[{competencia:'2028-02-01',valor:'12.34'},{competencia:'2028-03-01',valor:'8.01'}]);
  assert.equal(result.length,1);
  assert.equal(result[0].saved,30.35);
  assert.equal(result[0].contributionIds['2028-02'],'aporte-1');
  const backup = cache.get('grana_metas_backup_pre_supabase_v1');
  assert.deepEqual(JSON.parse(backup).goals,[goal]);
  await ctx.api.loadGoals(result);
  assert.equal(calls.length,1,'Não deve reimportar metas remotas');
  await assert.rejects(ctx.api.loadGoals([{...goal,saved:1}]),/aportes maiores/);
  assert.equal(calls.length,1,'Não deve gravar um histórico inconsistente');
  assert.equal(cache.get('grana_metas_backup_pre_supabase_v1'),backup,'O backup original deve permanecer');
  await ctx.api.saveContribution(result[0],'2028-02',0,'2028-02-10');
  assert.deepEqual(calls[1],['grana_salvar_aporte',{meta:'meta-1',mes:'2028-02-01',
    valor_aporte:0,data_lancamento:'2028-02-10',categoria:'cat-1'}]);
  selectError = new Error('conexão interrompida');
  await assert.rejects(ctx.api.loadGoals(),/conexão interrompida/);
}

Promise.all([checkSessionChange(), checkCategoryImport(), checkGoalMigration()]).then(() => {
  console.log('PASSOU: regressões da Etapa 1, troca de sessão, categorias simuladas, recorrências e migração simulada de metas e aportes.');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
