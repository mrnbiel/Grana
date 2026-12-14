const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const modulePath = path.join(root, 'js/features/admin-contas.js');
const source = fs.readFileSync(modulePath, 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace(/^export .*;\n/gm, '');

const turn = () => new Promise(resolve => setImmediate(resolve));
const account = {
  email: 'pessoa@example.test',
  criado_em: '2026-12-14T01:00:00Z',
  email_confirmado: true
};

function harness({ permission = true, list = () => [account] } = {}) {
  const requests = [];
  let authHandler;
  const appState = { current: 'inicio' };
  const showPage = page => { appState.current = page; };
  const makeNode = () => ({
    textContent: '', children: [], hidden: false, attributes: new Map(),
    append(value) { this.children.push(value); },
    replaceChildren() { this.children = []; },
    setAttribute(key, value) { this.attributes.set(key, value); },
    classList: { remove() {} },
    closest: () => null
  });
  const nodes = new Map([
    'adminNav', 'admin', 'adminAccountsRows', 'adminAccountsStatus',
    'adminAccountsRefresh', 'adminAccountsPrev', 'adminAccountsNext'
  ].map(id => [id, makeNode()]));
  const get = id => nodes.get(id);
  get('adminNav').hidden = true;
  const window = {
    granaUserId: 'test-user',
    granaDB: { auth: { onAuthStateChange(cb) { authHandler = cb; } } }
  };
  const persistence = {
    async rpc(name, args) {
      requests.push({ name, offset: args.inicio, size: args.quantidade });
      return name === 'grana_admin_tem_acesso' ? await permission : await list(args);
    }
  };
  const document = { createElement: () => makeNode() };
  const ctx = vm.createContext({ $: get, window, appState, showPage, document, persistence });
  vm.runInContext(source, ctx);
  return { get, ctx, requests, appState, auth: (...args) => authHandler(...args) };
}

test('HTML mantém o menu de admin oculto até a verificação do servidor', () => {
  for (const name of ['index.html', 'index.modules.html']) {
    const html = fs.readFileSync(path.join(root, name), 'utf8');
    assert.match(html, /<button[^>]+id="adminNav"[^>]+ hidden>/);
    assert.equal((html.match(/id="adminAccountsRows"/g) ?? []).length, 1);
  }
  assert.match(fs.readFileSync(path.join(root, 'css/styles.css'), 'utf8'), /#adminNav\[hidden\]\s*\{\s*display:\s*none/);
});

test('conta comum não ganha menu nem pede a lista', async () => {
  const app = harness({ permission: false });
  await app.ctx.initAdminContas();
  assert.equal(app.get('adminNav').hidden, true);
  assert.deepEqual(app.requests.map(r => r.name), ['grana_admin_tem_acesso']);
  assert.equal(app.get('adminAccountsRows').children.length, 0);
});

test('admin vê somente os três campos da tabela e pagina sem ler mais que o necessário', async () => {
  const label = '<texto-ficticio@example.test>';
  const app = harness({ list: ({ inicio }) =>
    inicio === 0 ? Array.from({ length: 26 }, () => ({ ...account, email: label })) : []
  });
  await app.ctx.initAdminContas();
  assert.equal(app.get('adminNav').hidden, false);
  app.get('adminNav').onclick();
  await turn();

  const rows = app.get('adminAccountsRows').children;
  assert.equal(rows.length, 25);
  assert.deepEqual(rows[0].children.map(cell => cell.textContent), [label, '13/12/2026', 'Confirmado']);
  assert.equal(app.get('adminAccountsNext').disabled, false);
  app.get('adminAccountsNext').onclick();
  await turn();
  assert.deepEqual(app.requests.at(-1), { name: 'grana_admin_listar_contas', offset: 25, size: 25 });
  assert.equal(app.get('adminAccountsNext').disabled, true);
});

test('uma resposta antiga não reaparece depois de trocar de conta', async () => {
  let finish;
  const app = harness({ list: () => new Promise(resolve => { finish = resolve; }) });
  await app.ctx.initAdminContas();
  app.get('adminNav').onclick();
  await turn();
  app.auth('SIGNED_IN', { user: { id: 'other-user' } });
  finish([account]);
  await turn();
  assert.equal(app.get('adminNav').hidden, true);
  assert.equal(app.get('adminAccountsRows').children.length, 0);
});

test('revogação da permissão limpa a tela e retorna ao início', async () => {
  const app = harness({ list: () => { throw Object.assign(new Error('Acesso revogado'), { code: '42501' }); } });
  await app.ctx.initAdminContas();
  app.get('adminNav').onclick();
  await turn();
  assert.equal(app.get('adminNav').hidden, true);
  assert.equal(app.get('adminAccountsRows').children.length, 0);
  assert.equal(app.appState.current, 'inicio');
});
