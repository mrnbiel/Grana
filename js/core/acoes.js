import { persistence } from './persistencia.js';
import { $, appState, categories, esc, fmtDate, money, orderedCategories, save, selectedMonth, today } from './estado.js';
import { render } from './renderizacao.js';
import { createGoal, updateGoal, deleteGoal, saveContribution, editContributionTransaction, loadGoals } from './metas.js';
import { askConfirm } from './dialogos.js';
import { cents, dueDate, goalMonthly, goalPlan, uid, ymd } from './calculos.js';
import { createBackup, restoreBackup, validateBackup } from './backup.js';
import { createTransaction, deleteTransaction, updateTransaction, loadTransactions, refreshInstallmentTransactions } from './transacoes.js';
import { archiveRecurrence, createRecurrence, editRecurrenceAmount, persistRecurrenceConfirmation, loadRecurrences, linkRecurringTransactions } from './recorrencias.js';

const pendingConfirmations = new Set();
async function applyRecurringConfirmation(ruleId, month, checked) {
  const key = ruleId + ':' + month;
  if (pendingConfirmations.has(key)) throw Error('Aguarde a confirmação anterior para este mês.');
  pendingConfirmations.add(key);
  try {
    const { occurrenceId, tx } = await persistRecurrenceConfirmation(ruleId, month, checked);
    appState.data.transactions = appState.data.transactions.filter(item => item.recurrenceMonthId !== occurrenceId);
    if (tx) appState.data.transactions.push(tx);
  } finally {
    pendingConfirmations.delete(key);
  }
}

async function refreshLinkedTransactions() {
  const transactions = await loadTransactions();
  linkRecurringTransactions(transactions, await loadRecurrences());
  appState.data.transactions = transactions;
}

const titles = {
  inicio: 'Visão geral',
  lancamentos: 'Lançamentos',
  fixos: 'Movimentações fixas',
  graficos: 'Análise financeira',
  alertas: 'Avisos e orçamento',
  metas: 'Planejamento de metas',
  juros: 'Juros compostos',
  planejar: 'Planejar', mais: 'Mais', arquivos: 'Arquivos', admin: 'Administração'
};

function showPage(p) {
  appState.current = p;
  if (typeof window.granaSetAdminTop === 'function') window.granaSetAdminTop(p === 'admin');
  document.querySelectorAll('.page').forEach(x => x.classList.toggle('active', x.id === p));
  document.querySelectorAll('.nav button').forEach(x => x.classList.toggle('active', x.dataset.page === p));
  $('pageTitle').textContent = titles[p];
  render();
}

function fillCats() {
  const type = $('txType').value;
  for (const [id, list] of [['txCat', categories[type]], ['fixedCat', categories.despesa]]) {
    const select = $(id);
    const previous = select.value;
    select.innerHTML = orderedCategories(list).map(c => `<option>${esc(c)}</option>`).join('');
    if (list.includes(previous)) select.value = previous;
  }
}

function fillFilterCats() {
  const type = $('filterType').value;
  const configured = type === 'todos' ? [...categories.receita, ...categories.despesa] : categories[type];
  const used = appState.data.transactions.filter(t => type === 'todos' || t.type === type).map(t => t.cat);
  const list = orderedCategories([...new Set([...configured, ...used])]);
  const previous = $('filterCat').value;
  $('filterCat').innerHTML = '<option value="todas">Todas as categorias</option>' + list.map(c => `<option>${esc(c)}</option>`).join('');
  $('filterCat').value = list.includes(previous) ? previous : 'todas';
}

const mobileDialogOpener = new Map();
function openModal(id) {
  if (matchMedia("(max-width: 700px)").matches) mobileDialogOpener.set(id, document.activeElement);
  $(id).hidden = false;
}

function closeModal(id) {
  $(id).hidden = true;
  const opener = mobileDialogOpener.get(id);
  mobileDialogOpener.delete(id);
  if (opener?.isConnected) opener.focus({preventScroll:true});
}

function fillEditCats(selected) {
  const list = orderedCategories([...new Set([...categories[$('editType').value], selected].filter(Boolean))]);
  $('editCat').innerHTML = list.map(c => `<option>${esc(c)}</option>`).join('');
  if (list.includes(selected)) $('editCat').value = selected;
}

function openEditTx(id) {
  const t = appState.data.transactions.find(x => x.id === id);
  const contribution = !!t?.contributionId;
  if (!t || (!contribution && (t.fixedId || t.goalId || (t.databaseOrigin && t.databaseOrigin !== 'manual')))) return;
  appState.editingTxId = id;
  $('editType').value = t.type;
  $('editType').disabled = contribution;
  $('txModalTitle').textContent = contribution ? 'Editar lançamento de aporte' : 'Editar lançamento';
  $('txModal').querySelector('.sectiondesc').textContent = contribution
    ? 'O valor também atualiza a meta. A data deve permanecer no mês do aporte e o tipo deve ser despesa.'
    : 'Altere os dados e salve. Os totais, gráficos e avisos são recalculados automaticamente.';
  fillEditCats(t.cat);
  $('editAmount').value = t.amount;
  $('editDesc').value = t.desc;
  $('editDate').value = t.date;
  $('editNote').value = t.note || '';
  openModal('txModal');
  $('editAmount').focus();
}

async function removeTx(id) {
  const t0 = appState.data.transactions.find(x => x.id === id);
  const okTx = await askConfirm({
    title: 'Excluir lançamento',
    message: t0 && t0.fixedId ? 'Este é o pagamento de uma despesa fixa. Ao excluir, a conta volta a ficar pendente neste mês.' : 'Deseja realmente excluir este lançamento? Esta ação não pode ser desfeita.',
    detail: t0 ? `${t0.desc} · ${t0.type === 'receita' ? '+' : '-'} ${money(t0.amount)} · ${fmtDate(t0.date)}` : '',
    confirmText: 'Excluir',
    danger: true
  });
  if (!okTx) return;
  const t = appState.data.transactions.find(x => x.id === id);
  if (!t) return;
  if (t.contributionId || (t.goalId && t.goalContributionMonth)) {
    const goal = appState.data.goals.find(item => String(item.id) === String(t.goalId) ||
      Object.values(item.contributionIds || {}).includes(t.contributionId));
    const month = Object.keys(goal?.contributionIds || {})
      .find(key => goal.contributionIds[key] === t.contributionId) || t.goalContributionMonth;
    if (!goal) {
      await askConfirm({ title:'Não foi possível excluir', message:'A meta vinculada não está disponível. Recarregue a página.', single:true });
      return;
    }
    try { await saveGoalContribution(goal, month, 0); }
    catch (error) { await askConfirm({ title:'Não foi possível excluir', message:error.message, single:true }); }
    return;
  }
  try {
    if (t.installmentId) await persistence.rpc('grana_pagar_parcela', { alvo: t.installmentId, confirmar: false });
    else if (t.recurrenceId) await applyRecurringConfirmation(t.recurrenceId, t.recurrenceCompetence, false);
    else await deleteTransaction(t);
  }
  catch (error) {
    await askConfirm({ title: 'Não foi possível excluir', message: error.message, detail: 'O lançamento foi mantido. Confira a conexão e tente novamente.', single: true });
    return;
  }
  // Se era o pagamento de uma conta fixa, desmarca o "pago" dela
  if (t && t.fixedId) {
    const f = appState.data.fixed.find(x => x.id === t.fixedId);
    if (f && f.paid) delete f.paid[t.date.slice(0, 7)];
  }
  if (t && t.incomeFixedId && window.granaUnreceive) window.granaUnreceive(t.incomeFixedId, t.date.slice(0, 7));
  appState.data.transactions = appState.data.transactions.filter(x => x.id !== id);
  save();
}

async function markFixed(id, checked) {
  const key = selectedMonth();
  const f = appState.data.fixed.find(x => x.id === id);
  if (!f) return;
  f.paid = f.paid || {};
  if (f.installmentId) {
    try {
      await persistence.rpc('grana_pagar_parcela', { alvo: f.installmentId, confirmar: checked });
      appState.data.transactions = await refreshInstallmentTransactions();
      f.paid = checked ? { [key]: true } : {};
      save();
    } catch (error) { render(); await askConfirm({ title: 'Confira o pagamento', message: error.message, single: true }); }
    return;
  }
  if (f.remoteRecurrenceId) {
    try {
      await applyRecurringConfirmation(f.remoteRecurrenceId, key, checked);
      if (checked) f.paid[key] = true;
      else delete f.paid[key];
      save();
    } catch (error) {
      render();
      await askConfirm({ title: 'Não foi possível confirmar a despesa', message: error.code === '23505' ?
        'Há lançamentos legados em conflito para este mês. Revise os lançamentos antes de confirmar.' : error.message, single: true });
    }
    return;
  }
  const existing = appState.data.transactions.find(t => t.fixedId === id && t.date.slice(0, 7) === key);
  if (existing && !checked) {
    try { await deleteTransaction(existing); }
    catch (error) { await askConfirm({ title: 'Não foi possível atualizar', message: error.message, detail: 'O pagamento foi mantido.', single: true }); return; }
  }
  if (checked && existing) { f.paid[key] = true; save(); return; }
  appState.data.transactions = appState.data.transactions.filter(t => t !== existing);
  if (checked) {
    const draft = {
      id: uid(),
      type: 'despesa',
      amount: f.amount,
      desc: f.name,
      cat: f.cat,
      date: dueDate(key, f.due),
      kind: 'fixo',
      fixedId: id
    };
    try { appState.data.transactions.push(await createTransaction(draft)); f.paid[key] = true; }
    catch (error) { await askConfirm({ title: 'Não foi possível registrar', message: error.message, detail: 'A conta continua pendente.', single: true }); return; }
  } else {
    delete f.paid[key];
  }
  save();
}

async function removeFixed(id) {
  const f0 = appState.data.fixed.find(x => x.id === id);
  const okFx = await askConfirm({
    title: 'Excluir despesa fixa',
    message: 'Os pagamentos já registrados continuam nos lançamentos.',
    detail: f0 ? `${f0.name} · ${money(f0.amount)} · vence dia ${f0.due}` : '',
    confirmText: 'Excluir',
    danger: true
  });
  if (!okFx) return;
  if (f0?.installmentId) {
    try { await persistence.update('parcelas_cartao', f0.installmentId, { oculta: true }, 'id'); }
    catch (error) { await askConfirm({title:'Falha ao excluir', message:error.message, single:true}); return; }
    appState.data.fixed = appState.data.fixed.filter(item => item !== f0);
    save();
    return;
  }
  if (f0?.remoteRecurrenceId) {
    try { await archiveRecurrence(f0); }
    catch (error) { await askConfirm({title:'Não foi possível excluir a despesa fixa',message:error.message,single:true}); return; }
    for (const tx of appState.data.transactions) if (tx.recurrenceId === id) delete tx.fixedId;
    appState.data.fixed = appState.data.fixed.filter(item => item.id !== id);
    save();
    return;
  }
  const linked = appState.data.transactions.filter(t => t.fixedId === id);
  try {
    for (const transaction of linked) {
      const { fixedId, ...draft } = transaction;
      const updated = await updateTransaction(draft);
      delete transaction.fixedId;
      Object.assign(transaction, updated);
    }
  } catch (error) { await askConfirm({ title: 'Não foi possível excluir', message: error.message, detail: 'A despesa fixa foi mantida.', single: true }); return; }
  appState.data.fixed = appState.data.fixed.filter(x => x.id !== id);
  save();
}

function openEditFixed(id) {
  const fixed = appState.data.fixed.find(item => item.id === id);
  if (!fixed) return;
  $('fixedEditId').value = id;
  $('fixedEditAmount').value = fixed.amount;
  $('fixedEditHint').textContent = `${fixed.name} · altere somente o valor mensal desta conta.`;
  openModal('fixedEditModal');
  $('fixedEditAmount').focus();
}

function openGoalContribution(id, selectedContributionMonth) {
  const goal = appState.data.goals.find(item => item.id === id);
  if (!goal) return;
  const month = selectedContributionMonth || selectedMonth() || monthNow();
  $('contributionGoalId').value = id;
  $('contributionMonth').value = month;
  fillGoalContributionAmount();
  $('goalContributionHint').textContent = `${goal.name} · o valor substitui o aporte registrado para o mês escolhido.`;
  openModal('goalContributionModal');
  $('contributionAmount').focus();
}

function fillGoalContributionAmount() {
  const goal = appState.data.goals.find(item => String(item.id) === $('contributionGoalId').value);
  const month = $('contributionMonth').value;
  $('contributionAmount').value = goal?.contributions?.[month] ?? '';
  $('goalContributionModal').querySelector('h3').textContent = goal?.contributions?.[month] ? 'Editar aporte mensal' : 'Adicionar aporte mensal variável';
}

async function saveGoalContribution(goal, month, amount) {
  const date = goal.contributionDates?.[month] || dueDate(month, new Date().getDate());
  Object.assign(goal, await saveContribution(goal, month, amount, date));
  await refreshLinkedTransactions();
  save();
}

async function removeGoalContribution(id, month) {
  const goal = appState.data.goals.find(item => item.id === id);
  const amount = goal?.contributions?.[month];
  if (!goal || !(amount > 0)) return;
  const confirmed = await askConfirm({ title:'Excluir aporte',
    message:'Excluir este aporte e a despesa correspondente? Esta ação não pode ser desfeita.',
    detail:`${goal.name} · ${month} · ${money(amount)}`, confirmText:'Excluir', danger:true });
  if (!confirmed) return;
  try { await saveGoalContribution(goal, month, 0); }
  catch (error) { await askConfirm({ title:'Não foi possível excluir o aporte', message:error.message, single:true }); }
}

async function addGoalMonthly(id) {
  const goal = appState.data.goals.find(item => item.id === id);
  const month = selectedMonth();
  if (!goal || goal.contributions?.[month]) return;
  const plan = goalMonthly(goal.target, goal.saved, goal.deadline, new Date());
  const amount = Math.round(plan.monthly * 100) / 100;
  if (!(amount > 0)) return;
  const confirmed = await askConfirm({title:'Adicionar aporte mensal',message:'Registrar o valor mensal planejado como despesa variável?',detail:`${goal.name} · ${month} · ${money(amount)}`,confirmText:'Adicionar'});
  if (confirmed) try { await saveGoalContribution(goal, month, amount); }
  catch (error) { await askConfirm({ title:'Não foi possível salvar', message:error.message, single:true }); }
}

function previewGoal() {
  const pl = goalPlan(+$('goalTarget').value, +$('goalSaved').value, Math.max(1, +$('goalTime').value || 1), $('goalUnit').value, new Date());
  $('goalPreview').textContent = money(pl.monthly);
}

function previewEditGoal() {
  const gm = goalMonthly(+$('editGoalTarget').value, +$('editGoalSaved').value, $('editGoalDeadline').value || today(), new Date());
  $('editGoalPreview').textContent = gm.remaining <= 0 ? 'Meta atingida' : gm.dleft < 0 ? 'Prazo vencido · faltam ' + money(gm.remaining) : money(gm.monthly) + ' por mês';
}

function openEditGoal(id) {
  const g = appState.data.goals.find(x => x.id === id);
  if (!g) return;
  appState.editingGoalId = id;
  $('editGoalName').value = g.name;
  $('editGoalTarget').value = g.target;
  $('editGoalSaved').value = g.saved;
  $('editGoalDeadline').value = g.deadline;
  previewEditGoal();
  openModal('goalModal');
  $('editGoalTarget').focus();
}

async function removeGoal(id) {
  const g0 = appState.data.goals.find(g => g.id === id);
  const okGl = await askConfirm({
    title: 'Excluir meta',
    message: 'Deseja realmente excluir esta meta? Esta ação não pode ser desfeita.',
    detail: g0 ? `${g0.name} · ${money(g0.saved)} de ${money(g0.target)}` : '',
    confirmText: 'Excluir',
    danger: true
  });
  if (okGl) {
    try { await deleteGoal(g0); await refreshLinkedTransactions(); appState.data.goals = appState.data.goals.filter(g => g.id !== id); save(); }
    catch (error) { await askConfirm({ title:'Não foi possível excluir', message:error.message, single:true }); }
  }
}

async function exportJSON() {
  let snapshot;
  try { snapshot = await createBackup(); }
  catch (error) { await askConfirm({title:'Falha ao exportar backup', message:error.message, single:true}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 1)], {
    type: 'application/json'
  }));
  a.download = 'grana-backup-' + today() + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function initAcoes() {
document.querySelectorAll('.nav button').forEach(b => b.onclick = () => showPage(b.dataset.page));
$('monthFilter').onchange = render;
$('txType').addEventListener('change', fillCats);
$('filterType').addEventListener('change', () => {
  fillFilterCats();
  render();
});
$('filterCat').addEventListener('change', render);
$('filterClear').onclick = () => {
  $('filterType').value = 'todos';
  $('filterCat').value = 'todas';
  fillFilterCats();
  render();
};
let pendingCreation;
$('txForm').onsubmit = async e => {
  e.preventDefault();
  const button = e.submitter || e.target.querySelector('[type=submit]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  const draft = {
    id: uid(),
    type: $('txType').value,
    amount: cents($('txAmount').value) / 100,
    desc: $('txDesc').value.trim(),
    cat: $('txCat').value,
    date: $('txDate').value,
    kind: 'variavel',
    note: $('txNote').value
  };
  const signature = JSON.stringify({ ...draft, id: undefined });
  if (pendingCreation?.signature !== signature) pendingCreation = { signature, originId: `tx_${crypto.randomUUID()}` };
  try {
    const saved = await createTransaction({ ...draft, originId: pendingCreation.originId });
    pendingCreation = undefined;
    appState.data.transactions.push(saved);
    e.target.reset(); $('txDate').value = today(); fillCats(); save();
    e.target.dispatchEvent(new Event('grana-saved'));
  } catch (error) {
    await askConfirm({ title: 'Não foi possível salvar', message: error.message, detail: 'Os dados digitados foram preservados para uma nova tentativa.', single: true });
  } finally { if (button) button.disabled = false; }
};
$('editType').addEventListener('change', () => fillEditCats($('editCat').value));
$('editTxForm').onsubmit = async e => {
  e.preventDefault();
  const t = appState.data.transactions.find(x => x.id === appState.editingTxId);
  const amount = cents($('editAmount').value) / 100;
  if (!t || amount <= 0) return;
  const draft = { ...t, type: $('editType').value, amount, desc: $('editDesc').value.trim(), cat: $('editCat').value, date: $('editDate').value, note: $('editNote').value };
  draft.kind = draft.type === 'receita' ? 'variavel' : draft.kind || 'variavel';
  const button = e.submitter || e.target.querySelector('[type=submit]');
  if (button) button.disabled = true;
  try {
    if (t.contributionId) {
      await editContributionTransaction(t, draft);
      await refreshLinkedTransactions();
      appState.data.goals = await loadGoals();
    } else {
      const saved = await updateTransaction(draft);
      Object.assign(t, saved);
    }
    closeModal('txModal'); save();
  } catch (error) {
    await askConfirm({ title: 'Não foi possível atualizar', message: error.message, detail: 'As alterações continuam no formulário para uma nova tentativa.', single: true });
  } finally { if (button) button.disabled = false; }
};
let pendingFixed;
$('fixedForm').onsubmit = async e => {
  e.preventDefault();
  const button = e.submitter || $('fixedForm').querySelector('.formactions button');
  if (button.disabled) return;
  const draft = {
    name: $('fixedName').value.trim(),
    amount: cents($('fixedAmount').value) / 100,
    cat: $('fixedCat').value,
    due: Math.min(31, Math.max(1, +$('fixedDue').value || 1)),
    start: selectedMonth()
  };
  const signature = JSON.stringify(draft);
  if (pendingFixed?.signature !== signature) pendingFixed = { signature, id: crypto.randomUUID() };
  button.disabled = true;
  try {
    const fixed = await createRecurrence({ ...draft, id: pendingFixed.id }, 'despesa');
    appState.data.fixed = [...appState.data.fixed.filter(item => item.id !== fixed.id), fixed];
    pendingFixed = null;
    e.target.reset();
    $('fixedDue').value = 10;
    fillCats();
    save();
  } catch (error) {
    await askConfirm({title:'Não foi possível salvar a despesa fixa',message:error.message,single:true});
  } finally { button.disabled = false; }
};
['goalTarget', 'goalSaved', 'goalTime', 'goalUnit'].forEach(id => $(id).addEventListener('input', previewGoal));
let pendingGoal;
$('goalForm').onsubmit = async e => {
  e.preventDefault();
  const button = e.submitter || e.target.querySelector('[type=submit]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  const n = Math.max(1, +$('goalTime').value || 1);
  const pl = goalPlan(+$('goalTarget').value, +$('goalSaved').value, n, $('goalUnit').value, new Date());
  const signature = JSON.stringify([$('goalName').value, $('goalTarget').value, $('goalSaved').value, $('goalTime').value, $('goalUnit').value]);
  if (pendingGoal?.signature !== signature) pendingGoal = { signature, legacyId: String(uid()) };
  try {
  appState.data.goals.push(await createGoal({
    legacyId: pendingGoal.legacyId,
    name: $('goalName').value.trim(),
    target: +$('goalTarget').value,
    saved: +$('goalSaved').value || 0,
    deadline: ymd(pl.deadline)
  }));
  pendingGoal = null;
  e.target.reset();
  $('goalTime').value = 6;
  previewGoal();
  save();
  } catch (error) { await askConfirm({ title:'Não foi possível criar a meta', message:error.message, single:true }); }
  finally { if (button) button.disabled = false; }
};
$('fixedEditForm').onsubmit = async e => {
  e.preventDefault();
  const fixed = appState.data.fixed.find(item => String(item.id) === $('fixedEditId').value);
  const amount = Number($('fixedEditAmount').value);
  if (!fixed || !(amount > 0)) return;
  const button = e.submitter || $('fixedEditForm').querySelector('button[type=submit]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    if (fixed.installmentId) await persistence.update('parcelas_cartao', fixed.installmentId, { valor_fixo: amount }, 'id');
    fixed.amount = fixed.remoteRecurrenceId ? await editRecurrenceAmount(fixed, amount) : amount; }
  catch (error) { await askConfirm({title:'Não foi possível editar a despesa fixa',message:error.message,single:true}); return; }
  finally { if (button) button.disabled = false; }
  closeModal('fixedEditModal');
  save();
};
$('goalContributionForm').onsubmit = async e => {
  e.preventDefault();
  const goal = appState.data.goals.find(item => String(item.id) === $('contributionGoalId').value);
  const month = $('contributionMonth').value;
  const amount = Number($('contributionAmount').value);
  if (!goal || !/^\d{4}-\d{2}$/.test(month) || !(amount >= 0)) return;
  const button = e.submitter || e.target.querySelector('[type=submit]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await saveGoalContribution(goal, month, amount); closeModal('goalContributionModal'); }
  catch (error) { await askConfirm({ title: 'Não foi possível salvar', message: error.message, detail: 'Os dados foram mantidos para uma nova tentativa.', single: true }); }
  finally { if (button) button.disabled = false; }
};
$('contributionMonth').addEventListener('change', fillGoalContributionAmount);
['editGoalTarget', 'editGoalSaved', 'editGoalDeadline'].forEach(id => $(id).addEventListener('input', previewEditGoal));
$('editGoalForm').onsubmit = async e => {
  e.preventDefault();
  const g = appState.data.goals.find(x => x.id === appState.editingGoalId);
  const target = +$('editGoalTarget').value;
  const saved = +$('editGoalSaved').value;
  if (!g || !(target > 0) || !(saved >= 0) || !$('editGoalDeadline').value) return;
  const button = e.submitter || e.target.querySelector('[type=submit]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { Object.assign(g, await updateGoal({ ...g, previousSaved:g.saved, name:$('editGoalName').value.trim() || g.name,
    target, saved, deadline:$('editGoalDeadline').value })); closeModal('goalModal'); save(); }
  catch (error) { await askConfirm({ title:'Não foi possível atualizar', message:error.message, single:true }); }
  finally { if (button) button.disabled = false; }
};
document.querySelectorAll('.modal-overlay').forEach(o => {
  o.addEventListener('click', e => {
    if (e.target === o) o.hidden = true;
  });
});
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeModal(b.dataset.close));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const top = ['confirmModal', 'dateModal'].map($).find(o => !o.hidden); // cards por cima de outros
  if (top) {
    top.hidden = true;
    return;
  }
  document.querySelectorAll('.modal-overlay').forEach(o => o.hidden = true);
});
$('importFile').onchange = e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      const d = JSON.parse(r.result);
      validateBackup(d);
      if (await askConfirm({
        title: 'Importar backup',
        message: d.version === 3 ? 'Conferir o arquivo com os dados atuais desta conta?' :
          'Importar dados legados para esta conta? Os registros remotos serão reconciliados pelas regras de cada módulo.',
        detail: f.name,
        confirmText: d.version === 3 ? 'Conferir' : 'Importar',
        danger: true
      })) {
        await restoreBackup(d);
      }
    } catch (x) {
      askConfirm({
        title: 'Não foi possível importar',
        message: x.message,
        confirmText: 'Entendi',
        single: true
      });
    }
    e.target.value = '';
  };
  r.readAsText(f);
};
}

export { titles, showPage, fillCats, fillFilterCats, openModal, closeModal, fillEditCats, openEditTx, removeTx, markFixed, removeFixed, openEditFixed, openGoalContribution, removeGoalContribution, addGoalMonthly, previewGoal, previewEditGoal, openEditGoal, removeGoal, exportJSON, initAcoes, applyRecurringConfirmation };
