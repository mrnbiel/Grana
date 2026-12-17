import { showPage } from '../core/acoes.js';

function initMobile() {
  const get = id => document.getElementById(id);
  if (get('mobilePrivacy').childElementCount || document.querySelector('.mobile-brand').childElementCount) return;
  const viewport = matchMedia('(max-width: 700px)');
  const privacy = get('privacyToggle');
  const privacyOrigin = document.createComment('privacidade');
  privacy.before(privacyOrigin);
  const brand = document.querySelector('.sidebar .brand');
  const brandOrigin = document.createComment('marca');
  brand.before(brandOrigin);
  const tabs = document.querySelector('.mobile-tabs');
  const nav = document.querySelector('.sidebar .nav');
  const owner = { inicio:'inicio', lancamentos:'lancamentos', fixos:'lancamentos', cards:'lancamentos', calendario:'lancamentos', planejar:'planejar', metas:'planejar', budgets:'planejar', mais:'mais', graficos:'mais', juros:'mais', admin:'mais' };
  let current = 'inicio', tab = 'inicio', depth = 0;
  const session = crypto.randomUUID();
  function visiblePage() {
    const page = document.querySelector('.page.active')?.id;
    if (page === 'lancamentos' && get('lancamentos').classList.contains('entry-open')) return 'new';
    if (page === 'prioridades') return document.querySelector('#gp-budgets.active') ? 'budgets' : 'cards';
    return page;
  }
  function highlight() {
    for (const button of tabs.children) {
      if (button.dataset.tab === tab) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    get('mobileBack').hidden = depth === 0 || current === tab;
  }
  function state() { return { session, current, tab, depth }; }
  function record(page, nextTab) {
    if (!page || !viewport.matches || page === current && nextTab === tab) return;
    if (!get('profileMenu').hidden) get('profileBtn').click();
    current = page;
    tab = nextTab;
    depth++;
    history.pushState({...history.state, granaMobile:state()}, '');
    highlight();
    window.scrollTo(0,0);
  }
  function open(page) {
    get('lancamentos').classList.toggle('entry-open',page === 'new');
    if (page === 'new') page = 'lancamentos';
    if (['planejar','mais','arquivos'].includes(page)) return showPage(page);
    const button = page === 'cards' || page === 'budgets' ? nav.querySelector('[data-gp-nav="'+page+'"]') : nav.querySelector('[data-page="'+page+'"]');
    if (button && !button.hidden) button.click();
  }
  document.querySelector('.main').addEventListener('click', event => {
    const button = event.target.closest('[data-mobile],[data-tab],#mobileBack');
    if (!viewport.matches || !button) return;
    const page = button.dataset.mobile || button.dataset.tab;
    if (button.id === 'mobileBack') return history.back();
    if (page === 'profile') return get('profileBtn').click();
    if (page === 'export' || page === 'import') return document.querySelectorAll('.dock button')[page === 'export' ? 0 : 1].click();
    const target = page === 'categories' ? 'fixos' : page;
    open(target);
    if (visiblePage() === target) record(target,button.dataset.tab || (page === 'new' ? 'lancamentos' : tab));
    if (page === 'new') get('txAmount').focus();
    if (page === 'categories') get('customCategoryName').focus();
  });
  get('txForm').addEventListener('grana-saved', () => {
    if (viewport.matches && visiblePage() === 'new') {
      open('lancamentos');
      current = 'lancamentos';
      history.replaceState({...history.state,granaMobile:state()},'');
      window.scrollTo(0,0);
    }
  });
  const filterRows = () => {
    const query = viewport.matches ? get('mobileSearch').value.trim().toLocaleLowerCase('pt-BR') : '';
    for (const row of get('txTable').rows) row.hidden = !row.cells[0].textContent.toLocaleLowerCase('pt-BR').includes(query);
  };
  get('mobileSearch').addEventListener('input', filterRows);
  new MutationObserver(filterRows).observe(get('txTable'), {childList:true});
  const observePage = new MutationObserver(() => {
    const page = visiblePage();
    if (page && page !== current) record(page, owner[page] || tab);
  });
  document.querySelectorAll('.page').forEach(p=>observePage.observe(p,{attributes:true,attributeFilter:['class']}));
  function syncAdmin() { document.querySelector('[data-mobile="admin"]').hidden = get('adminNav').hidden; }
  new MutationObserver(syncAdmin).observe(get('adminNav'),{attributes:true,attributeFilter:['hidden']});
  syncAdmin();
  window.addEventListener('popstate', event => {
    const saved = event.state?.granaMobile;
    if (!viewport.matches || document.body.classList.contains('auth-required') || saved?.session !== session) return;
    open(saved.current);
    current = visiblePage(); tab = saved.tab; depth = saved.depth; highlight();
  });
  function resize() {
    filterRows();
    if (viewport.matches) {
      document.querySelector('.mobile-brand').append(brand);
      get('mobilePrivacy').append(privacy);
      current = visiblePage(); tab = owner[current] || 'inicio'; depth = 0;
      history.replaceState({...history.state,granaMobile:state()},''); highlight();
    } else {
      brandOrigin.after(brand); privacyOrigin.after(privacy);
      if (['planejar','mais','arquivos'].includes(visiblePage())) open('inicio');
    }
  }
  viewport.addEventListener('change',resize);
  resize();
}
export { initMobile };
