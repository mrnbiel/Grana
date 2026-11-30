import { userStorage } from './armazenamento.js';
import { persistence } from './persistencia.js';
import { ensureCategory } from './categorias-persistencia.js';

const GOAL_COLUMNS = 'id,legado_id,nome,descricao,valor_alvo,valor_inicial,prazo,status,criado_em,atualizado_em';
const CONTRIBUTION_COLUMNS = 'id,meta_id,competencia,valor,observacao,data_aporte,criado_em,atualizado_em';
const goalAmount = value => Math.round(Number(value) * 100) / 100;
const validGoalDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const validGoalMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value || '');
const validGoal = goal => goal && typeof goal.name === 'string' && goal.name.trim() && Number.isFinite(Number(goal.target)) && Number(goal.target) > 0 && Number(goal.target) <= 999999999999.99 && Number.isFinite(Number(goal.saved ?? 0)) && Number(goal.saved ?? 0) >= 0 && validGoalDate(goal.deadline);

function legacyId(goal) { return String(goal.legacyId ?? goal.id ?? ''); }
function toGoalRecord(goal) {
  if (!validGoal(goal)) throw Error('Confira o nome, o valor, o total guardado e o prazo da meta.');
  return { legado_id: legacyId(goal), nome: goal.name.trim(), descricao: goal.description || null,
    valor_alvo: goalAmount(goal.target).toFixed(2), valor_inicial: goalAmount(goal.initialSaved ?? goal.saved ?? 0).toFixed(2), prazo: goal.deadline };
}
function assemble(rows, contributions) {
  const byGoal = new Map();
  for (const item of contributions) {
    if (!byGoal.has(item.meta_id)) byGoal.set(item.meta_id, []);
    byGoal.get(item.meta_id).push(item);
  }
  return rows.map(row => {
    const history = byGoal.get(row.id) || [];
    const contributionsByMonth = Object.fromEntries(history.map(item => [item.competencia.slice(0, 7), Number(item.valor)]));
    const contributionDates = Object.fromEntries(history.map(item => [item.competencia.slice(0, 7), item.data_aporte]));
    const contributionIds = Object.fromEntries(history.map(item => [item.competencia.slice(0, 7), item.id]));
    return { id: row.legado_id ? Number(row.legado_id) : row.id, remoteGoalId: row.id, legacyId: row.legado_id, name: row.nome,
      description: row.descricao || '', target: Number(row.valor_alvo), initialSaved: Number(row.valor_inicial),
      saved: goalAmount(Number(row.valor_inicial) + history.reduce((sum, item) => sum + Number(item.valor), 0)),
      deadline: row.prazo, status: row.status, updatedAt: row.atualizado_em,
      contributions: contributionsByMonth, contributionDates, contributionIds };
  });
}
async function readAll(table, columns) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await persistence.select(table, columns, query => query.order('id').range(offset, offset + 99));
    rows.push(...page); if (page.length < 100) return rows;
  }
}
async function loadGoals(localGoals = []) {
  const local = localGoals.filter(goal => !goal.remoteGoalId);
  if (local.length && !userStorage.getItem('grana_metas_backup_pre_supabase_v1')) {
    userStorage.setItem('grana_metas_backup_pre_supabase_v1', JSON.stringify({ criadoEm: new Date().toISOString(), goals: local }));
  }
  const ids = new Set();
  const records = local.map(goal => {
    const record = toGoalRecord(goal);
    if (!/^\d+$/.test(record.legado_id) || !Number.isSafeInteger(Number(record.legado_id)) || ids.has(record.legado_id)) throw Error('Há identificadores inválidos ou repetidos nas metas locais. O backup foi preservado.');
    ids.add(record.legado_id);
    const contributions = Object.entries(goal.contributions || {}).map(([month, value]) => {
      if (!validGoalMonth(month) || !Number.isFinite(Number(value)) || Number(value) < 0 || Math.abs(Number(value) - goalAmount(value)) > 1e-9) throw Error('O histórico local de aportes precisa de revisão.');
      return { competencia: month + '-01', valor: goalAmount(value).toFixed(2) };
    });
    const contributed = contributions.reduce((sum, item) => sum + Number(item.valor), 0);
    const initial = goalAmount(Number(goal.saved || 0) - contributed);
    if (initial < 0) throw Error(`A meta ${goal.name} possui aportes maiores que o valor guardado. Revise o backup local.`);
    record.valor_inicial = initial.toFixed(2);
    return { ...record, aportes: contributions };
  });
  if (records.length) await persistence.rpc('grana_importar_metas', { registros: records });
  const [goals, contributions] = await Promise.all([readAll('metas', GOAL_COLUMNS), readAll('aportes_meta', CONTRIBUTION_COLUMNS)]);
  const result = assemble(goals, contributions);
  if (records.some(record => !result.some(goal => goal.legacyId === record.legado_id))) throw Error('A importação das metas ainda não foi confirmada.');
  return result;
}
async function createGoal(goal) {
  const record = toGoalRecord({ ...goal, initialSaved: goal.saved || 0, legacyId: goal.legacyId || String(Date.now() * 1000 + Math.floor(Math.random() * 1000)) });
  await persistence.rpc('grana_importar_metas', { registros: [{ ...record, aportes: [] }] });
  return (await loadGoals()).find(item => item.legacyId === record.legado_id);
}
async function updateGoal(goal) {
  if (!goal?.remoteGoalId || !validGoal(goal)) throw Error('Esta meta ainda não foi carregada do Supabase.');
  await persistence.rpc('grana_atualizar_meta', { meta:goal.remoteGoalId, nome_meta:goal.name.trim(),
    alvo:goalAmount(goal.target), guardado:goalAmount(goal.saved), prazo_meta:goal.deadline,
    guardado_anterior:goalAmount(goal.previousSaved), versao:goal.updatedAt });
  return (await loadGoals()).find(item => item.remoteGoalId === goal.remoteGoalId);
}
async function deleteGoal(goal) {
  if (!goal?.remoteGoalId) throw Error('Esta meta ainda não foi carregada do Supabase.');
  await persistence.rpc('grana_excluir_meta', { meta: goal.remoteGoalId });
}
async function saveContribution(goal, month, amount, date) {
  if (!goal?.remoteGoalId || !validGoalMonth(month) || !Number.isFinite(Number(amount)) || Number(amount) < 0) throw Error('Confira a meta, o mês e o valor do aporte.');
  const category = await ensureCategory('despesa', 'Investimento');
  await persistence.rpc('grana_salvar_aporte', { meta: goal.remoteGoalId, mes: month + '-01', valor_aporte: goalAmount(amount), data_lancamento: date, categoria: category.id });
  return (await loadGoals()).find(item => item.remoteGoalId === goal.remoteGoalId);
}

async function editContributionTransaction(tx, draft) {
  if (!tx?.contributionId || !tx.updatedAt || draft.type !== 'despesa') throw Error('Este aporte deve permanecer como despesa da meta.');
  const month = tx.goalContributionMonth || tx.date.slice(0, 7);
  if (!validGoalMonth(month) || !validGoalDate(draft.date) || draft.date.slice(0, 7) !== month ||
      !Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0 ||
      Math.abs(Number(draft.amount) - goalAmount(draft.amount)) > 1e-9 || !draft.desc?.trim()) {
    throw Error('Confira valor, descrição e data. A data deve permanecer no mês do aporte.');
  }
  const category = await ensureCategory('despesa', draft.cat);
  await persistence.rpc('grana_editar_lancamento_aporte', {
    aporte: tx.contributionId, valor_novo: goalAmount(draft.amount), data_nova: draft.date,
    descricao_nova: draft.desc.trim(), categoria_nova: category.id,
    observacao_nova: draft.note || null, valor_anterior: tx.amount, versao: tx.updatedAt
  });
}

export { validGoal, toGoalRecord, assemble, loadGoals, createGoal, updateGoal, deleteGoal, saveContribution, editContributionTransaction };
