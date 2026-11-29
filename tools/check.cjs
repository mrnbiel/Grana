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
const txSources = ['js/core/armazenamento.js','js/core/persistencia.js','js/core/categorias-persistencia.js','js/core/transacoes.js']
  .map(file=>stripModules(fs.readFileSync(path.join(root,file),'utf8'))).join('\n');
vm.runInContext(txSources+'\nthis.txApi={validTransaction,toRow,fromRow};',txContext);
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
for (const name of ['index.html','index.modules.html']) {
 const html=fs.readFileSync(path.join(root,name),'utf8');
 assert.equal((html.match(/supabase-config.js/g)||[]).length,1);
 assert.equal((html.match(/supabase-js@2/g)||[]).length,1);
 assert(!(html.includes('src="js/main.js"')&&html.includes('src="js/app.js"')));
}
new vm.Script(fs.readFileSync(path.join(root,'js/app.js'),'utf8'));
console.log('PASSOU: CPF, datas, isolamento local, mapeamento do schema real, inspeção estática do SQL, entradas HTML e sintaxe do bundle.');
