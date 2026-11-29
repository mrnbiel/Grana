import { userStorage } from './armazenamento.js';
import { persistence } from './persistencia.js';
import { categoryNameById, ensureCategory } from './categorias-persistencia.js';
import { fromRow } from './transacoes.js';

const RECURRENCE_COLUMNS = 'id,legado_id,tipo,nome,valor,categoria_id,dia_previsto,inicio,fim,ativa';
const MONTH_COLUMNS = 'id,recorrencia_id,competencia,confirmado';
const LEGACY_INCOME = 'grana_receitas_fixas_v1';
const validMonthKey = month => typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && !month.startsWith('0000');

function serializeRecurrence(entry, type) {
  const amount = Number(entry?.amount);
  if (!['receita', 'despesa'].includes(type) || typeof entry?.name !== 'string' || !entry.name.trim() ||
      typeof entry.cat !== 'string' || !entry.cat.trim() || !Number.isFinite(amount) || amount <= 0 ||
      amount > 999999999999.99 || !Number.isInteger(entry.due) || entry.due < 1 || entry.due > 31 ||
      !validMonthKey(entry.start)) {
    throw Error('Confira o nome, o valor, a categoria e o início da recorrência.');
  }
  return {
    tipo: type,
    nome: entry.name.trim(),
    valor: amount.toFixed(2),
    dia_previsto: entry.due,
    inicio: entry.start + '-01'
  };
}

function deserializeRecurrence(row, months = []) {
  const marks = Object.fromEntries(months.filter(month => month.confirmado)
    .map(month => [month.competencia.slice(0, 7), true]));
  return {
    id: row.id, remoteRecurrenceId: row.id, legacyId: row.legado_id,
    name: row.nome, cat: categoryNameById(row.categoria_id) || 'Outros', categoryId: row.categoria_id, amount: Number(row.valor),
    due: row.dia_previsto, start: row.inicio.slice(0, 7), end: row.fim?.slice(0, 7),
    active: row.ativa, [row.tipo === 'receita' ? 'received' : 'paid']: marks
  };
}

async function readRecurrenceRows(table, columns) {
  const rows = [];
  let after;
  do {
    const page = await persistence.select(table, columns, query => {
      const sorted = query.order('id').limit(100);
      return after ? sorted.gt('id', after) : sorted;
    });
    rows.push(...page);
    after = page.length === 100 ? page.at(-1).id : undefined;
  } while (after);
  return rows;
}

async function importLocalRecurrences(fixed, fallbackMonth) {
  const income = JSON.parse(userStorage.getItem(LEGACY_INCOME) ?? '[]');
  if (!Array.isArray(income)) throw Error('O backup de receitas fixas precisa de revisão.');
  const backupKey = 'grana_recorrencias_backup_v1';
  const rawBackup = userStorage.getItem(backupKey);
  const preserved = rawBackup ? JSON.parse(rawBackup) : { fixed: [], income: [] };
  const currentFixedIds = new Set(fixed.filter(item => !item.remoteRecurrenceId).map(item => String(item.id)));
  const local = [
    ...[...fixed, ...preserved.fixed.filter(item => !currentFixedIds.has(String(item.id)))]
      .filter(item => !item.remoteRecurrenceId && item.cardPurchaseId === undefined).map(item => [item, 'despesa']),
    ...income.filter(item => !item.remoteRecurrenceId).map(item => [item, 'receita'])
  ];
  if (!local.length) return { imported: false, conflicts: 0 };
  if (!rawBackup) userStorage.setItem(backupKey, JSON.stringify({ fixed, income }));
  const identities = new Set();
  const records = local.map(([item, type]) => {
    const id = String(item.id ?? '');
    const key = type + ':' + id;
    if (!/^[\w-]+$/.test(id) || identities.has(key)) {
      throw Error('Há identificadores inválidos ou repetidos no backup local de recorrências.');
    }
    identities.add(key);
    const marks = item[type === 'receita' ? 'received' : 'paid'] || {};
    if (typeof marks !== 'object' || Array.isArray(marks) ||
        Object.entries(marks).some(([month, checked]) => !validMonthKey(month) || typeof checked !== 'boolean')) {
      throw Error('O backup contém competências inválidas. Revise as confirmações locais.');
    }
    const start = item.start || (type === 'despesa' ? '0001-01' : fallbackMonth);
    return {
      ...serializeRecurrence({ ...item, start }, type), legado_id: id, categoryName: item.cat,
      meses_marcados: Object.keys(marks).filter(month => marks[month]).map(month => month + '-01')
    };
  });
  for (const record of records) {
    const { id } = await ensureCategory(record.tipo, record.categoryName);
    record.categoria_id = id;
    delete record.categoryName;
  }
  const conflicts = await persistence.rpc('grana_importar_recorrencias', { registros: records });
  const persisted = await readRecurrenceRows('recorrencias', 'id,tipo,legado_id');
  const keys = new Set(persisted.map(row => row.tipo + ':' + row.legado_id));
  if (records.some(row => !keys.has(row.tipo + ':' + row.legado_id))) {
    throw Error('A importação das recorrências ainda não foi confirmada.');
  }
  return { imported: true, conflicts };
}

async function loadRecurrences() {
  const [rules, months] = await Promise.all([
    readRecurrenceRows('recorrencias', RECURRENCE_COLUMNS),
    readRecurrenceRows('recorrencia_meses', MONTH_COLUMNS)
  ]);
  const byRule = new Map();
  const byMonthId = new Map();
  for (const month of months) {
    if (!byRule.has(month.recorrencia_id)) byRule.set(month.recorrencia_id, []);
    byRule.get(month.recorrencia_id).push(month);
    byMonthId.set(month.id, month);
  }
  return {
    fixed: rules.filter(row => row.ativa && row.tipo === 'despesa').map(row => deserializeRecurrence(row, byRule.get(row.id))),
    income: rules.filter(row => row.ativa && row.tipo === 'receita').map(row => deserializeRecurrence(row, byRule.get(row.id))),
    byMonthId,
    byRuleId: new Map(rules.map(row => [row.id, row]))
  };
}

function linkRecurringTransactions(transactions, {byMonthId, byRuleId}) {
  for (const tx of transactions) {
    if (!tx.recurrenceMonthId) continue;
    const month = byMonthId.get(tx.recurrenceMonthId);
    const rule = month && byRuleId.get(month.recorrencia_id);
    if (!rule) throw Error('Um lançamento recorrente está sem a competência correspondente.');
    tx.recurrenceId = rule.id;
    tx.recurrenceCompetence = month.competencia.slice(0, 7);
    delete tx.fixedId;
    delete tx.incomeFixedId;
    if (rule.ativa) tx[rule.tipo === 'receita' ? 'incomeFixedId' : 'fixedId'] = rule.id;
  }
}

async function createRecurrence(entry, type) {
  const row = serializeRecurrence(entry, type);
  const category = await ensureCategory(type, entry.cat);
  const saved = await persistence.insert('recorrencias', { ...row, id: entry.id, categoria_id: category.id }, RECURRENCE_COLUMNS)
    .catch(async error => {
      if (error.code !== '23505') throw error;
      const [existing] = await persistence.select('recorrencias', RECURRENCE_COLUMNS, query => query.eq('id', entry.id));
      if (!existing?.ativa) throw error;
      return existing;
    });
  return deserializeRecurrence(saved);
}

async function editRecurrenceAmount(entry, amount) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999.99) throw Error('Informe um valor mensal válido.');
  const row = await persistence.update('recorrencias', entry.remoteRecurrenceId, { valor: amount.toFixed(2) }, RECURRENCE_COLUMNS);
  return Number(row.valor);
}

async function archiveRecurrence(entry) {
  await persistence.update('recorrencias', entry.remoteRecurrenceId, { ativa: false }, 'id');
}

async function persistRecurrenceConfirmation(ruleId, month, checked) {
  if (!validMonthKey(month)) throw Error('Selecione uma competência válida.');
  const { ocorrencia, transacao } = await persistence.rpc('grana_confirmar_recorrencia', {
    regra_id: ruleId, mes: month + '-01', confirmar: checked
  });
  if (!ocorrencia || ocorrencia.confirmado !== checked || Boolean(transacao) !== checked) {
    throw Error('Não foi possível verificar a confirmação da recorrência.');
  }
  const tx = transacao ? fromRow(transacao) : null;
  if (tx) {
    tx.recurrenceId = ruleId;
    tx.recurrenceCompetence = month;
    tx[tx.type === 'receita' ? 'incomeFixedId' : 'fixedId'] = ruleId;
  }
  return { occurrenceId: ocorrencia.id, tx };
}

export { archiveRecurrence, createRecurrence, editRecurrenceAmount, importLocalRecurrences, linkRecurringTransactions, loadRecurrences, persistRecurrenceConfirmation, serializeRecurrence };
