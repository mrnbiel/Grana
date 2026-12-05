import { persistence } from './persistencia.js';
import { userStorage } from './armazenamento.js';
import { appState } from './estado.js';
import { ymd } from './calculos.js';

const backupKeys = ['grana_prioridades_v1', 'grana_receitas_fixas_v1',
  'grana_categorias_personalizadas_v1', 'grana_categorias_padroes_excluidas_v1', 'grana_privacy_mode'];

function writeRecords(records) {
  const before = Object.fromEntries(Object.keys(records).map(k => [k, userStorage.getItem(k)]));
  try {
    for (const [key, value] of Object.entries(records)) {
      if (value === null) userStorage.removeItem(key);
      else userStorage.setItem(key, value);
    }
  } catch (error) {
    for (const [key, value] of Object.entries(before)) {
      if (value === null) userStorage.removeItem(key); else userStorage.setItem(key, value);
    }
    throw error;
  }
}

async function createBackup() {
  return persistence.rpc('grana_backup_financeiro', {});
}

function validateBackup(input) {
  const fail = () => { throw new Error('Estrutura de backup inválida'); };
  const obj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const str = x => typeof x === 'string';
  const num = x => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  const id = x => (str(x) && x.length > 0 && /^[\w-]+$/.test(x)) || (typeof x === 'number' && Number.isSafeInteger(x));
  const month = x => str(x) && /^\d{4}-(0[1-9]|1[0-2])$/.test(x);
  const date = x => str(x) && /^\d{4}-\d{2}-\d{2}$/.test(x) && ymd(new Date(x + 'T12:00:00')) === x;
  const flags = x => x === undefined || (obj(x) && Object.entries(x).every(([k,v]) => month(k) && typeof v === 'boolean'));
  const day = x => Number.isInteger(x) && x >= 1 && x <= 31;
  const list = (x, check) => { if (!Array.isArray(x) || !x.every(v => obj(v) && check(v)) || new Set(x.map(v => v.id)).size !== x.length) fail(); };
  if (!obj(input)) fail();
  if (input.version === 3) {
    if (input.format !== 'grana' || !obj(input.tabelas) || !Array.isArray(input.tabelas.transacoes)) fail();
    if (input.conta !== window.granaUserId) throw Error('Este arquivo pertence a outra conta.');
    return input;
  }
  if (input.version !== undefined && (input.version !== 2 || input.format !== 'grana')) fail();
  const d = { transactions: input.transactions, fixed: input.fixed ?? [], goals: input.goals ?? [] };
  list(d.transactions, t => (id(t.id) || /^legacy:[\w-]+:[\w-]+$/.test(String(t.id))) && ['receita','despesa'].includes(t.type) && num(t.amount) && str(t.desc) && str(t.cat) && date(t.date) && (t.fixedId === undefined || id(t.fixedId)) && (t.incomeFixedId === undefined || id(t.incomeFixedId)) && (t.goalId === undefined || id(t.goalId)) && (t.goalContributionMonth === undefined || month(t.goalContributionMonth)));
  list(d.fixed, f => id(f.id) && str(f.name) && str(f.cat) && num(f.amount) && day(f.due) && (f.start === undefined || month(f.start)) && flags(f.paid) && (f.cardPurchaseId === undefined || id(f.cardPurchaseId)));
  list(d.goals, g => id(g.id) && str(g.name) && num(g.target) && g.target > 0 && num(g.saved) && date(g.deadline) &&
    (g.contributions === undefined || (obj(g.contributions) && Object.entries(g.contributions).every(([key,value]) => month(key) && num(value)))));
  let ext = {};
  if (input.version === 2) {
    if (!obj(input.extensions) || !backupKeys.every(k => k in input.extensions)) fail();
    for (const k of backupKeys) {
      const raw = input.extensions[k];
      if (raw !== null && !str(raw)) fail();
      ext[k] = raw;
      if (k === 'grana_privacy_mode') { if (raw !== null && !['0','1'].includes(raw)) fail(); continue; }
      if (raw === null) continue;
      const value = JSON.parse(raw);
      if (k === 'grana_prioridades_v1') {
        if (!obj(value)) fail();
        list(value.cards, c => id(c.id) && str(c.name) && num(c.limit) && day(c.close) && day(c.due));
        list(value.purchases, p => id(p.id) && id(p.cardId) && value.cards.some(c => c.id === p.cardId) && str(p.desc) && num(p.amount) && Number.isInteger(p.parts) && p.parts >= 1 && p.parts <= 48 && date(p.date) && month(p.firstMonth) && num(p.partValue) && str(p.category) && (p.fixedIds === undefined || (Array.isArray(p.fixedIds) && p.fixedIds.every(id))));
        list(value.budgets, b => id(b.id) && str(b.category) && month(b.month) && num(b.limit) && b.limit > 0);
        if (!Array.isArray(value.paidInvoices) || !value.paidInvoices.every(str)) fail();
      } else if (k === 'grana_receitas_fixas_v1') {
        list(value, r => id(r.id) && str(r.name) && num(r.amount) && str(r.cat) && day(r.due) && month(r.start) && flags(r.received));
      } else if (!obj(value) || !['receita','despesa'].every(t => Array.isArray(value[t]) && value[t].every(str))) fail();
    }
  }
  return { data: JSON.parse(JSON.stringify(d)), extensions: ext };
}

async function restoreBackup(input) {
  const validated = validateBackup(input);
  if (validated.version === 3) {
    const current = await createBackup();
    const canonical = value => Array.isArray(value) ? value.map(canonical) :
      value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k,canonical(value[k])])) : value;
    if (JSON.stringify(canonical(current)) !== JSON.stringify(canonical(validated))) {
      throw Error('O arquivo difere da conta atual. Use o roteiro RESTAURAR_COPIA_ISOLADA.sql para recuperar e conferir a cópia antes de conciliá-la.');
    }
    location.reload();
    return;
  }
  const income = JSON.parse(validated.extensions.grana_receitas_fixas_v1 || '[]');
  const priorities = JSON.parse(validated.extensions.grana_prioridades_v1 || '{}');
  const references = [
    ['transacoes', validated.data.transactions.map(t => t.remoteId)],
    ['recorrencias', [...validated.data.fixed, ...income].map(f => f.remoteRecurrenceId)],
    ['parcelas_cartao', validated.data.fixed.map(f => f.installmentId)],
    ['metas', validated.data.goals.map(g => g.remoteGoalId)],
    ['orcamentos', (priorities.budgets || []).filter(b => b.remoteBudget).map(b => b.id)]
  ];
  if (references.some(([, ids]) => ids.some(Boolean))) {
    const current = await createBackup();
    for (const [table, ids] of references) {
      const existing = new Set(current.tabelas[table].map(row => row.id));
      if (ids.some(id => id && !existing.has(id))) {
        throw Error('O backup legado referencia registros remotos ausentes nesta conta. Preserve o arquivo e reconcilie em uma cópia isolada.');
      }
    }
  }
  // O modo de privacidade é uma escolha deste dispositivo e conta.
  delete validated.extensions.grana_privacy_mode;
  const before = Object.fromEntries(['vertice_data', ...backupKeys].map(k => [k,userStorage.getItem(k)]));
  writeRecords({grana_backup_antes_restauracao: JSON.stringify(before), vertice_data: JSON.stringify(validated.data), ...validated.extensions,
    grana_cartoes_importados: null, grana_cartoes_dispositivo: null});
  appState.data = validated.data;
  // Reinicializa os escopos das extensões com os registros restaurados.
  location.reload();
}

function initBackup() {

}

export { backupKeys, writeRecords, createBackup, validateBackup, restoreBackup, initBackup };
