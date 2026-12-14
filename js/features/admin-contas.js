import { $, appState } from '../core/estado.js';
import { showPage } from '../core/acoes.js';
import { persistence } from '../core/persistencia.js';

const adminAccountsPageSize = 25;

async function initAdminContas() {
  const nav = $('adminNav');
  const panel = $('admin');
  const rows = $('adminAccountsRows');
  const status = $('adminAccountsStatus');
  const refresh = $('adminAccountsRefresh');
  const previous = $('adminAccountsPrev');
  const next = $('adminAccountsNext');
  const client = window.granaDB;
  const userId = window.granaUserId;
  if (!nav || !panel || !rows || !status || !refresh || !previous || !next || !client || !userId) return;

  const dateFormat = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeZone: 'America/Sao_Paulo'
  });
  let allowed = false;
  let active = true;
  let offset = 0;
  let hasNext = false;
  let request = 0;

  const current = () => active && window.granaUserId === userId;
  const clear = () => { rows.replaceChildren(); status.textContent = ''; };
  function disable() {
    active = false;
    allowed = false;
    request++;
    clear();
    panel.setAttribute('aria-busy', 'false');
    panel.classList.remove('active');
    nav.hidden = true;
  }

  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || session?.user?.id !== userId) disable();
  });

  async function load(start) {
    if (!allowed || !current() || appState.current !== 'admin') return;
    const ticket = ++request;
    const wanted = Math.max(0, start);
    clear();
    status.textContent = 'Carregando contas…';
    panel.setAttribute('aria-busy', 'true');
    refresh.disabled = previous.disabled = next.disabled = true;
    try {
      const result = await persistence.rpc('grana_admin_listar_contas', {
        inicio: wanted,
        quantidade: adminAccountsPageSize
      });
      if (!current() || ticket !== request || appState.current !== 'admin') return;
      if (!Array.isArray(result)) throw new Error('Resposta de cadastro inválida.');

      const page = result.slice(0, adminAccountsPageSize);
      offset = wanted;
      hasNext = result.length > adminAccountsPageSize;
      for (const item of page) {
        const date = new Date(item.criado_em ?? NaN);
        const tr = document.createElement('tr');
        const columns = [
          String(item.email ?? ''),
          Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date),
          item.email_confirmado === true ? 'Confirmado' : 'A confirmar'
        ];
        for (const value of columns) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        rows.append(tr);
      }
      status.textContent = page.length
        ? `Mostrando contas ${offset + 1} a ${offset + page.length}, da mais recente para a mais antiga.`
        : 'Nenhuma conta nesta página.';
    } catch (error) {
      if (!current() || ticket !== request || appState.current !== 'admin') return;
      hasNext = false;
      if (error?.code === '42501') {
        disable();
        showPage('inicio');
        return;
      }
      status.textContent = 'Não foi possível carregar as contas. Use Atualizar para tentar de novo.';
    } finally {
      if (current() && ticket === request) {
        panel.setAttribute('aria-busy', 'false');
        refresh.disabled = false;
        previous.disabled = offset === 0;
        next.disabled = !hasNext;
      }
    }
  }

  try {
    const permitted = await persistence.rpc('grana_admin_tem_acesso', {});
    if (!current() || permitted !== true) return;
  } catch (_) {
    return; // Permission lookup must never block the financial dashboard.
  }

  allowed = true;
  nav.hidden = false;
  nav.onclick = () => {
    if (!allowed || !current()) return;
    showPage('admin');
    void load(0);
  };
  nav.closest('nav')?.addEventListener('click', event => {
    const target = event.target.closest('button[data-page]');
    if (target && target !== nav && appState.current !== 'admin') {
      request++;
      panel.setAttribute('aria-busy', 'false');
      clear();
    }
  });
  refresh.onclick = () => void load(offset);
  previous.onclick = () => void load(offset - adminAccountsPageSize);
  next.onclick = () => void load(offset + adminAccountsPageSize);
}

export { initAdminContas };
