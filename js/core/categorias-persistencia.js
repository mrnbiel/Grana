import { persistence } from './persistencia.js';
import { userStorage } from './armazenamento.js';

const CATEGORY_COLUMNS = 'id,nome,tipo,padrao,ativa,nomes_anteriores';
const CATEGORY_TYPES = ['despesa', 'receita'];
const CUSTOM_KEY = 'grana_categorias_personalizadas_v1';
const REMOVED_KEY = 'grana_categorias_padroes_excluidas_v1';

let categoryCache = [];
let categoryOwner = null;
const normalizedCategoryName = name => String(name ?? '').trim().toLocaleLowerCase('pt-BR');

function currentCategories() {
  return categoryOwner === window.granaUserId ? categoryCache : [];
}

function findCategory(type, name) {
  const normalized = normalizedCategoryName(name);
  const rows = currentCategories().filter(row => row.tipo === type);
  return rows.find(row => normalizedCategoryName(row.nome) === normalized) ||
    rows.find(row => row.nomes_anteriores?.some(alias => normalizedCategoryName(alias) === normalized));
}

async function loadCategories() {
  const owner = window.granaUserId;
  const rows = [];
  let after;
  do {
    const page = await persistence.select('categorias', CATEGORY_COLUMNS, query => {
      const ordered = query.order('id').limit(100);
      return after ? ordered.gt('id', after) : ordered;
    });
    rows.push(...page);
    after = page.length === 100 ? page.at(-1).id : null;
  } while (after);
  if (owner !== window.granaUserId) throw Error('Sua sessão mudou. Entre novamente.');
  categoryCache = rows;
  categoryOwner = owner;
  return rows;
}

function readLegacyCategories(key) {
  const raw = userStorage.getItem(key);
  const parsed = raw === null ? { despesa: [], receita: [] } : JSON.parse(raw);
  if (!parsed || !CATEGORY_TYPES.every(type =>
    Array.isArray(parsed[type]) && parsed[type].every(name => typeof name === 'string' && name.trim())
  )) throw Error('As categorias locais precisam de revisão antes da importação.');
  return parsed;
}

async function importLocalCategories(defaults) {
  const custom = readLegacyCategories(CUSTOM_KEY);
  const removed = readLegacyCategories(REMOVED_KEY);
  const records = [];
  for (const tipo of CATEGORY_TYPES) {
    for (const nome of defaults[tipo]) {
      const ativa = !removed[tipo].some(name => normalizedCategoryName(name) === normalizedCategoryName(nome));
      records.push({ tipo, nome, padrao: true, ativa });
    }
    for (const nome of custom[tipo]) records.push({ tipo, nome, padrao: false, ativa: true });
  }
  await persistence.rpc('grana_importar_categorias', { registros: records });
  await loadCategories();
  if (records.some(({tipo, nome}) => !findCategory(tipo, nome))) {
    throw Error('A importação das categorias ainda não foi confirmada.');
  }
  const conflicts = records.filter(({tipo, nome, ativa}) => !ativa && findCategory(tipo, nome).ativa);
  return { conflicts };
}

async function ensureCategory(tipo, nome) {
  if (!CATEGORY_TYPES.includes(tipo) || !normalizedCategoryName(nome)) throw Error('Categoria inválida.');
  const existing = findCategory(tipo, nome);
  if (existing) return existing;
  await persistence.rpc('grana_importar_categorias', { registros: [{ tipo, nome, ativa: true }] });
  await loadCategories();
  const row = findCategory(tipo, nome);
  if (!row) throw Error('Não foi possível confirmar a categoria.');
  return row;
}

async function createCustomCategory(tipo, nome) {
  if (!CATEGORY_TYPES.includes(tipo) || !normalizedCategoryName(nome)) throw Error('Categoria inválida.');
  if (findCategory(tipo, nome)) throw Error('Esse nome já é usado no histórico de categorias.');
  await persistence.rpc('grana_importar_categorias', { registros: [{ tipo, nome, ativa: true }] });
  await loadCategories();
  const category = findCategory(tipo, nome);
  if (!category?.ativa || normalizedCategoryName(category.nome) !== normalizedCategoryName(nome)) {
    throw Error('Esse nome já é usado no histórico de categorias.');
  }
  return category;
}

async function editCategory(category, name) {
  await persistence.rpc('grana_renomear_categoria', { categoria: category.id, novo_nome: name });
  await loadCategories();
}

async function hideCategory(category) {
  const updated = await persistence.update('categorias', category.id, { ativa: false }, CATEGORY_COLUMNS);
  categoryCache = currentCategories().map(row => row.id === updated.id ? updated : row);
}

const categoryNameById = id => currentCategories().find(item => item.id === id)?.nome;
export { categoryNameById, createCustomCategory, currentCategories, editCategory, ensureCategory, findCategory, hideCategory, importLocalCategories, loadCategories };
