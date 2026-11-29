import { persistence } from './persistencia.js';

let categoryCache = [];
const keyOf = (tipo, nome) => `${tipo}\u0000${nome}`;

async function loadCategories() {
  categoryCache = await persistence.select('categorias', 'id,nome,tipo,ativa', query => query.order('nome')) || [];
  return categoryCache;
}

async function ensureCategory(tipo, nome) {
  if (!['receita', 'despesa'].includes(tipo) || !String(nome || '').trim()) throw Error('Categoria inválida.');
  const normalizedName = String(nome).trim();
  let found = categoryCache.find(item => keyOf(item.tipo, item.nome) === keyOf(tipo, normalizedName));
  if (found) return found;
  try {
    found = await persistence.insert('categorias', { nome: normalizedName, tipo, padrao: false, ativa: true }, 'id,nome,tipo,ativa');
    categoryCache.push(found);
    return found;
  } catch (error) {
    if (error.code !== '23505') throw error;
    await loadCategories();
    found = categoryCache.find(item => keyOf(item.tipo, item.nome) === keyOf(tipo, normalizedName));
    if (!found) throw error;
    return found;
  }
}

const categoryNameById = id => categoryCache.find(item => item.id === id)?.nome;
export { loadCategories, ensureCategory, categoryNameById };
