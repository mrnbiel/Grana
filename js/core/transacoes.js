import { appState } from './estado.js';
import { userStorage } from './armazenamento.js';
import { persistence } from './persistencia.js';
import { categoryNameById, ensureCategory, loadCategories } from './categorias-persistencia.js';

const TABLE = 'transacoes';
const COLUMNS = 'id,origem_id,categoria_id,tipo,descricao,valor,data_transacao,observacao,origem,recorrencia_mes_id,parcela_id,aporte_id,metadados,criado_em,atualizado_em';
let remoteSnapshot = [];
const clone = value => JSON.parse(JSON.stringify(value));
const validDate = value => {
  if (!/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value || '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const validTransaction = tx => tx && ['receita', 'despesa'].includes(tx.type) && Number.isFinite(Number(tx.amount)) && Number(tx.amount) > 0 && typeof tx.desc === 'string' && !!tx.desc.trim() && typeof tx.cat === 'string' && !!tx.cat.trim() && validDate(tx.date);

function deviceId() {
  let id = userStorage.getItem('transacoes_dispositivo_id');
  if (!id) { id = crypto.randomUUID(); userStorage.setItem('transacoes_dispositivo_id', id); }
  return id;
}
function stableOrigin(tx) {
  const current = String(tx.originId || tx.id || '');
  return /^(tx_|legacy:)/.test(current) ? current : `legacy:${deviceId()}:${current}`;
}
function toRow(tx) {
  const known = new Set(['id','originId','remoteId','updatedAt','categoryId','type','amount','desc','cat','date','note','databaseOrigin','recurrenceMonthId','installmentId','contributionId','categoria_nome']);
  return {
    origem_id: stableOrigin(tx), categoria_id: tx.categoryId || null, tipo: tx.type,
    descricao: tx.desc.trim(), valor: Math.round(Number(tx.amount) * 100) / 100,
    data_transacao: tx.date, observacao: tx.note || null, origem: tx.databaseOrigin || 'manual',
    recorrencia_mes_id: tx.recurrenceMonthId || null, parcela_id: tx.installmentId || null,
    aporte_id: tx.contributionId || null,
    metadados: { categoria_nome: tx.cat, ...Object.fromEntries(Object.entries(tx).filter(([key, value]) => !known.has(key) && value !== undefined)) }
  };
}
function fromRow(row) {
  return {
    ...(row.metadados || {}),
    id: row.origem_id || `remote-${row.id}`, originId: row.origem_id,
    type: row.tipo, amount: Number(row.valor), desc: row.descricao,
    cat: categoryNameById(row.categoria_id) || row.metadados?.categoria_nome || 'Outros',
    categoryId: row.categoria_id, date: row.data_transacao, note: row.observacao || '',
    databaseOrigin: row.origem, recurrenceMonthId: row.recorrencia_mes_id,
    installmentId: row.parcela_id, contributionId: row.aporte_id,
    remoteId: row.id, updatedAt: row.atualizado_em
  };
}
function cache(data) {
  try {
    const saved = JSON.parse(userStorage.getItem('vertice_data') || '{}');
    userStorage.setItem('vertice_data', JSON.stringify({ ...saved, transactions: data }));
  } catch (_) {
    // O Supabase continua sendo a fonte principal; falha do cache não invalida a carga remota.
  }
}
async function loadTransactions(localTransactions = []) {
  const candidates = localTransactions.filter(tx => !tx?.remoteId);
  if (candidates.length && !userStorage.getItem('transacoes_backup_pre_supabase_v1')) {
    userStorage.setItem('transacoes_backup_pre_supabase_v1', JSON.stringify({ criadoEm: new Date().toISOString(), transactions: clone(candidates) }));
  }
  if (candidates.some(tx => !validTransaction(tx) || !/^[\w:-]+$/.test(String(tx.id ?? '')))) {
    throw Error('Há lançamentos locais inválidos. Um backup foi preservado e nenhum deles foi importado.');
  }
  const validLocal = candidates.map(tx => ({ ...tx, originId: stableOrigin(tx) }));
  if (new Set(validLocal.map(tx => tx.originId)).size !== validLocal.length) {
    throw Error('Há identificadores repetidos nos lançamentos locais. O backup foi preservado para revisão.');
  }
  await loadCategories();
  for (const tx of validLocal) tx.categoryId = (await ensureCategory(tx.type, tx.cat)).id;
  if (validLocal.length) await persistence.rpc('migrar_transacoes_locais', { registros: validLocal.map(toRow) });
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await persistence.select(TABLE, COLUMNS, query => query
      .order('data_transacao', { ascending: false }).order('id').range(offset, offset + 99));
    rows.push(...page);
    if (page.length < 100) break;
  }
  remoteSnapshot = rows.map(fromRow);
  cache(remoteSnapshot);
  return clone(remoteSnapshot);
}
async function refreshInstallmentTransactions() {
  const rows = await loadTransactions();
  const installments = rows.filter(t => t.installmentId);
  const linkedIds = new Set(installments.map(t => t.remoteId));
  return [...appState.data.transactions.filter(t => !t.installmentId && !linkedIds.has(t.remoteId)), ...installments];
}
async function createTransaction(tx) {
  if (!validTransaction(tx)) throw Error('Confira tipo, descrição, valor, data e categoria.');
  const originId = tx.originId || `tx_${crypto.randomUUID()}`;
  const categoryId = (await ensureCategory(tx.type, tx.cat)).id;
  await persistence.rpc('migrar_transacoes_locais', { registros: [toRow({ ...tx, originId, categoryId })] });
  const [row] = await persistence.select(TABLE, COLUMNS, query => query.eq('origem_id', originId));
  if (!row) throw Error('Este lançamento já foi excluído. Inicie um novo lançamento.');
  const saved = fromRow(row); remoteSnapshot.push(saved); return saved;
}
async function updateTransaction(tx) {
  if (!validTransaction(tx) || !tx.remoteId) throw Error('Este lançamento ainda não foi carregado do Supabase.');
  if (tx.databaseOrigin && tx.databaseOrigin !== 'manual') throw Error('Lançamentos derivados devem ser alterados no módulo de origem.');
  const categoryId = (await ensureCategory(tx.type, tx.cat)).id;
  const { origem_id, origem, recorrencia_mes_id, parcela_id, aporte_id, ...values } =
    toRow({ ...tx, categoryId });
  const row = await persistence.update(TABLE, tx.remoteId, values, COLUMNS);
  const saved = fromRow(row); remoteSnapshot = remoteSnapshot.map(item => item.remoteId === saved.remoteId ? saved : item); return saved;
}
async function deleteTransaction(tx) {
  if (!tx?.remoteId) throw Error('Este lançamento ainda não foi carregado do Supabase.');
  if (tx.databaseOrigin && tx.databaseOrigin !== 'manual') throw Error('Exclua este lançamento pelo módulo de origem.');
  await persistence.remove(TABLE, tx.remoteId); remoteSnapshot = remoteSnapshot.filter(item => item.remoteId !== tx.remoteId);
}
const getRemoteSnapshot = () => clone(remoteSnapshot);
export { refreshInstallmentTransactions, validTransaction, toRow, fromRow, loadTransactions, createTransaction, updateTransaction, deleteTransaction, getRemoteSnapshot };
