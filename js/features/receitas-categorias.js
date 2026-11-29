import { appState, categories, defaultCategories, orderedCategories, save, selectedMonth } from '../core/estado.js';
import { applyRecurringConfirmation, fillCats, fillFilterCats, showPage } from '../core/acoes.js';
import { askConfirm } from '../core/dialogos.js';
import { registerRenderHook, render } from '../core/renderizacao.js';
import { archiveRecurrence, createRecurrence, editRecurrenceAmount } from '../core/recorrencias.js';
import { categoryNameById, createCustomCategory, currentCategories, editCategory, findCategory, hideCategory } from '../core/categorias-persistencia.js';
import { dim, fixedActive } from '../core/calculos.js';

/* GRANA — receitas fixas e categorias personalizadas (módulo complementar) */
function initReceitasCategorias({ conflicts = [], income = [], recurrenceConflicts = 0 } = {}) {
  const $ = id => document.getElementById(id);
  const moneyLocal = v => new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(Number(v) || 0);
  const monthKey = () => typeof selectedMonth === 'function' ? selectedMonth() : new Date().toISOString().slice(0, 7);
  let incomeFixed = income;
  function refreshCategorySelects() {
    for (const type of ['despesa', 'receita']) {
      const active = currentCategories().filter(row => row.tipo === type && row.ativa);
      const defaults = defaultCategories[type].map(name => findCategory(type, name)).filter(row => row?.ativa);
      categories[type] = [...new Set([...defaults, ...active].map(row => row.nome))];
    }
    for (const tx of appState.data.transactions) {
      tx.cat = categoryNameById(tx.categoryId) || tx.cat;
    }
    for (const rule of [...appState.data.fixed, ...incomeFixed]) {
      rule.cat = categoryNameById(rule.categoryId) || rule.cat;
    }
    fillCats();
    fillFilterCats();
    const select = $('incomeFixedCat');
    if (select) {
      const previous = select.value;
      select.innerHTML = orderedCategories(categories.receita).map(c => `<option>${escapeHtml(c)}</option>`).join('');
      if (categories.receita.includes(previous)) select.value = previous;
    }
    document.dispatchEvent(new Event('grana-categories-changed'));
  }
  function escapeHtml(v) {
    return String(v).replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[c]);
  }
  function renderIncomeFixed() {
    const host = $('incomeFixedList');
    if (!host) return;
    const m = monthKey();
    host.innerHTML = incomeFixed.filter(item => fixedActive(item, m)).map(item => {
      const received = !!(item.received && item.received[m]);
      const id = escapeHtml(JSON.stringify(item.id));
      return `<div class="fixeditem ${received ? 'paid' : ''}"><input class="check" type="checkbox" ${received ? 'checked' : ''} onchange="window.granaToggleIncomeFixed(${id},this.checked)" aria-label="Marcar ${escapeHtml(item.name)} como recebida"><div class="meta"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.cat)} · previsto dia ${Math.min(item.due, new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate())} · ${moneyLocal(item.amount)}</small></div><span class="pill ${received ? 'ok' : 'bad'}">${received ? 'RECEBIDO' : 'PENDENTE'}</span><button class="btn" type="button" data-edit-income="${escapeHtml(item.id)}">Editar</button><button class="btn" type="button" onclick="window.granaRemoveIncomeFixed(${id})" title="Excluir receita fixa">×</button></div>`;
    }).join('') || '<div class="empty">Nenhuma receita fixa cadastrada. Adicione uma entrada recorrente acima.</div>';
  }
  function renderHomeIncomeDue() {
    const host = $('homeIncomeDue');
    const month = monthKey();
    const lastDay = dim(month);
    const pending = incomeFixed.filter(item => fixedActive(item, month) && !item.received?.[month])
      .sort((a, b) => Math.min(a.due, lastDay) - Math.min(b.due, lastDay));
    host.innerHTML = pending.map(item => {
      const id = escapeHtml(JSON.stringify(item.id));
      const name = escapeHtml(item.name);
      const date = Math.min(item.due, lastDay);
      return `<div class="home-line">
        <input class="check" type="checkbox" onchange="window.granaToggleIncomeFixed(${id},this.checked)" aria-label="Marcar ${name} como recebida">
        <div><strong>${name}</strong><small>Prevista para o dia ${date} · ${escapeHtml(item.cat)}</small></div>
        <span>${moneyLocal(item.amount)}</span><span class="home-fixed-badge">PENDENTE</span>
      </div>`;
    }).join('') || '<div class="empty">Nenhuma receita fixa a receber neste mês.</div>';
  }
  window.granaUnreceive = (id, month) => {
    const item = incomeFixed.find(x => x.id === id);
    if (item?.received) delete item.received[month];
  };
  window.granaToggleIncomeFixed = async function (id, checked) {
    const item = incomeFixed.find(x => x.id === id);
    if (!item) return;
    const m = monthKey();
    try {
      await applyRecurringConfirmation(id, m, checked);
      if (checked) item.received[m] = true;
      else delete item.received[m];
      save();
    } catch (error) {
      renderIncomeFixed();
      renderHomeIncomeDue();
      await askConfirm({title:'Não foi possível confirmar a receita',message:error.code === '23505' ?
        'Há lançamentos legados em conflito para este mês. Revise os lançamentos antes de confirmar.' : error.message,single:true});
    }
  };
  window.granaRemoveIncomeFixed = async function (id) {
    const item = incomeFixed.find(x => x.id === id);
    if (!item) return;
    const proceed = await askConfirm({
      title: 'Excluir receita fixa',
      message: 'Os recebimentos já registrados serão mantidos nos lançamentos.',
      detail: `${item.name} · ${moneyLocal(item.amount)}`,
      confirmText: 'Excluir',
      danger: true
    });
    if (!proceed) return;
    try { await archiveRecurrence(item); }
    catch (error) { await askConfirm({title:'Não foi possível excluir a receita fixa',message:error.message,single:true}); return; }
    for (const tx of appState.data.transactions) if (tx.recurrenceId === id) delete tx.incomeFixedId;
    incomeFixed = incomeFixed.filter(x => x.id !== id);
    save();
  };
  const incomeForm = $('incomeFixedForm');
  const incomeSubmit = incomeForm.querySelector('button[type=submit]');
  const incomeLabel = incomeSubmit.textContent;
  let editingIncome;
  let pendingIncome;
  const cancelIncome = document.createElement('button');
  cancelIncome.type = 'button';
  cancelIncome.className = 'btn';
  cancelIncome.textContent = 'Cancelar edição';
  cancelIncome.hidden = true;
  incomeSubmit.after(cancelIncome);
  const incomeMetadataFields = ['incomeFixedName', 'incomeFixedCat', 'incomeFixedDue'];
  function resetIncomeForm() {
    editingIncome = null;
    incomeForm.reset();
    $('incomeFixedDue').value = 5;
    for (const id of incomeMetadataFields) $(id).disabled = false;
    incomeSubmit.textContent = incomeLabel;
    cancelIncome.hidden = true;
  }
  cancelIncome.onclick = resetIncomeForm;
  $('incomeFixedList').addEventListener('click', event => {
    const button = event.target.closest('[data-edit-income]');
    if (!button || incomeSubmit.disabled) return;
    const item = incomeFixed.find(row => row.id === button.dataset.editIncome);
    if (!item) return;
    editingIncome = item;
    $('incomeFixedName').value = item.name;
    $('incomeFixedCat').value = item.cat;
    $('incomeFixedDue').value = item.due;
    $('incomeFixedAmount').value = item.amount;
    for (const id of incomeMetadataFields) $(id).disabled = true;
    incomeSubmit.textContent = 'Salvar valor';
    cancelIncome.hidden = false;
    $('incomeFixedAmount').focus();
  });
  incomeForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (incomeSubmit.disabled) return;
    const name = $('incomeFixedName').value.trim(),
      amount = Number($('incomeFixedAmount').value),
      due = Math.min(31, Math.max(1, Number($('incomeFixedDue').value) || 1));
    if (!(amount > 0)) return;
    incomeSubmit.disabled = true;
    try {
      if (editingIncome) editingIncome.amount = await editRecurrenceAmount(editingIncome, amount);
      else {
        const draft = { name, amount, cat: $('incomeFixedCat').value, due, start: monthKey() };
        const signature = JSON.stringify(draft);
        if (pendingIncome?.signature !== signature) pendingIncome = {signature, id: crypto.randomUUID()};
        const item = await createRecurrence({ ...draft, id: pendingIncome.id }, 'receita');
        incomeFixed = [...incomeFixed.filter(row => row.id !== item.id), item];
        pendingIncome = null;
      }
      resetIncomeForm();
      save();
    } catch (error) {
      await askConfirm({title:'Não foi possível salvar a receita fixa',message:error.message,single:true});
    } finally { incomeSubmit.disabled = false; }
  });
  const categoryForm = $('customCategoryForm');
  const categoryName = $('customCategoryName');
  const categoryType = $('customCategoryType');
  const submitCategory = categoryForm.querySelector('button[type="submit"]');
  const originalSubmitLabel = submitCategory.textContent;
  const cancelCategory = document.createElement('button');
  cancelCategory.type = 'button';
  cancelCategory.className = 'btn';
  cancelCategory.textContent = 'Cancelar edição';
  cancelCategory.hidden = true;
  submitCategory.after(cancelCategory);
  let editingCategory = null;
  let categoryReturn;

  function resetCategoryForm() {
    editingCategory = null;
    categoryForm.reset();
    categoryType.disabled = false;
    cancelCategory.hidden = true;
    submitCategory.textContent = originalSubmitLabel;
  }
  cancelCategory.onclick = () => {
    const target = categoryReturn;
    categoryReturn = undefined;
    resetCategoryForm();
    if (target) {
      showPage(target.page);
      target.select.focus();
    }
  };

  function addCategoryShortcut(select, page, getType) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn category-shortcut';
    button.textContent = 'Crie a sua categoria!';
    select.after(button);
    button.onclick = () => {
      resetCategoryForm();
      categoryReturn = { select, page };
      categoryType.value = getType();
      categoryType.disabled = true;
      cancelCategory.textContent = 'Voltar ao formulário';
      cancelCategory.hidden = false;
      showPage('fixos');
      categoryName.focus();
    };
  }
  addCategoryShortcut($('txCat'), 'lancamentos', () => $('txType').value);
  addCategoryShortcut($('fixedCat'), 'fixos', () => 'despesa');
  addCategoryShortcut($('incomeFixedCat'), 'fixos', () => 'receita');

  function renderCustomCategoryList() {
    const host = $('customCategoryList');
    if (!host) return;
    const groups = ['despesa', 'receita'].map(type => {
      const rows = orderedCategories(categories[type]).map(name => findCategory(type, name)).filter(Boolean);
      if (!rows.length) return '';
      const badges = rows.map(item => {
        const isDefault = item.padrao || defaultCategories[type].some(name => findCategory(type, name)?.id === item.id);
        const name = escapeHtml(item.nome);
        const id = escapeHtml(item.id);
        return `<span class="grana-category-badge ${isDefault ? '' : 'custom'}">${name}
          ${isDefault ? '' : `<button type="button" aria-label="Editar categoria ${name}" data-edit-category="${id}">✎</button>`}
          <button type="button" aria-label="Excluir categoria ${name}" data-remove-category="${id}">×</button>
        </span>`;
      }).join('');
      return `<div class="grana-category-group"><span class="grana-category-type">${type === 'despesa' ? 'Despesas' : 'Receitas'}</span><div style="display:flex;flex-wrap:wrap;gap:10px 12px">${badges}</div></div>`;
    }).join('');
    host.innerHTML = groups || '<div class="empty">Nenhuma categoria cadastrada.</div>';
  }
  categoryForm.addEventListener('submit', async e => {
    e.preventDefault();
    const name = categoryName.value.trim();
    if (!name || submitCategory.disabled) return;
    submitCategory.disabled = true;
    try {
      let created;
      if (editingCategory) await editCategory(editingCategory, name);
      else created = await createCustomCategory(categoryType.value, name);
      resetCategoryForm();
      refreshCategorySelects();
      renderCustomCategoryList();
      if (categoryReturn && created) {
        const { select, page } = categoryReturn;
        categoryReturn = undefined;
        showPage(page);
        select.value = created.nome;
        select.focus();
      } else {
        render();
      }
    } catch (error) {
      await askConfirm({ title: 'Não foi possível salvar a categoria', message: error.code === '23505' ?
        'Esse nome já é usado no histórico de categorias.' : error.message, single: true });
    } finally {
      submitCategory.disabled = false;
    }
  });
  $('customCategoryList')?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-remove-category], [data-edit-category]');
    if (!btn || btn.disabled) return;
    const category = currentCategories().find(row => row.id === (btn.dataset.removeCategory || btn.dataset.editCategory));
    if (!category) return;
    if (btn.dataset.editCategory) {
      categoryReturn = undefined;
      editingCategory = category;
      categoryName.value = category.nome;
      categoryType.value = category.tipo;
      categoryType.disabled = true;
      cancelCategory.textContent = 'Cancelar edição';
      cancelCategory.hidden = false;
      submitCategory.textContent = 'Salvar categoria';
      categoryName.focus();
      return;
    }
    const confirmed = await askConfirm({
      title: 'Excluir categoria?',
      message: 'Deseja realmente remover esta categoria das opções futuras?',
      detail: `${category.nome} · Os lançamentos e orçamentos vinculados serão preservados.`,
      confirmText: 'Confirmar exclusão',
      danger: true
    });
    if (!confirmed) return;
    btn.disabled = true;
    try {
      await hideCategory(category);
      if (editingCategory?.id === category.id) resetCategoryForm();
      refreshCategorySelects();
      renderCustomCategoryList();
      render();
    } catch (error) {
      await askConfirm({ title: 'Não foi possível ocultar a categoria', message: error.message, single: true });
    } finally {
      btn.disabled = false;
    }
  });
  if (conflicts.length) {
    const notice = document.createElement('p');
    notice.className = 'auth-status';
    notice.role = 'status';
    notice.textContent = 'Algumas categorias ocultas no navegador já estavam ativas no Supabase. A versão do Supabase foi mantida. Revise a lista de categorias.';
    categoryForm.before(notice);
  }
  if (recurrenceConflicts) {
    const notice = document.createElement('p');
    notice.className = 'auth-status';
    notice.role = 'status';
    notice.textContent = 'Há competências com lançamentos legados conflitantes. Os lançamentos originais foram mantidos. Revise antes de confirmar esses meses.';
    incomeForm.before(notice);
  }
  registerRenderHook(renderIncomeFixed);
  registerRenderHook(renderHomeIncomeDue);
  refreshCategorySelects();
  renderIncomeFixed();
  renderHomeIncomeDue();
  renderCustomCategoryList();
}

export { initReceitasCategorias };
