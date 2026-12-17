import { initMobile } from './features/mobile.js';
import { installCompatibility } from './compatibilidade.js';
import { initCalculos } from './core/calculos.js';
import { initEstado } from './core/estado.js';
import { initBackup } from './core/backup.js';
import { initAcoes } from './core/acoes.js';
import { initDialogos } from './core/dialogos.js';
import { initPdf } from './core/pdf.js';
import { initGraficos } from './core/graficos.js';
import { initRenderizacao } from './core/renderizacao.js';
import { initCalculadoras } from './core/calculadoras.js';
import { initInicializacao } from './core/inicializacao.js';
import { initAuth } from './core/auth.js';
import { initCartoesOrcamentos } from './features/cartoes-orcamentos.js';
import { initAdminContas } from './features/admin-contas.js';
import { initCalendarioPrivacidadeExcel } from './features/calendario-privacidade-excel.js';
import { initReceitasCategorias } from './features/receitas-categorias.js';
import { appState, cacheState, defaultCategories, monthNow } from './core/estado.js';
import { importLocalCategories } from './core/categorias-persistencia.js';
import { loadTransactions } from './core/transacoes.js';
import { importLocalRecurrences, linkRecurringTransactions, loadRecurrences } from './core/recorrencias.js';
import { userStorage } from './core/armazenamento.js';
import { loadGoals } from './core/metas.js';

initAuth(async () => {
const sidebarToggle = document.getElementById('sidebarToggle');
const setSidebarCollapsed = collapsed => {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggle.textContent = collapsed ? '›' : '‹';
  sidebarToggle.setAttribute('aria-label', collapsed ? 'Expandir menu' : 'Recolher menu');
  sidebarToggle.setAttribute('title', collapsed ? 'Expandir menu' : 'Recolher menu');
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
};
sidebarToggle.onclick = () => setSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed'));
installCompatibility();
initCalculos();
initEstado();
const categoryImport = await importLocalCategories(defaultCategories);
appState.data.transactions = await loadTransactions(appState.data.transactions);
const recurrenceImport = await importLocalRecurrences(appState.data.fixed, monthNow());
if (recurrenceImport.imported) appState.data.transactions = await loadTransactions();
const recurrenceData = await loadRecurrences();
linkRecurringTransactions(appState.data.transactions, recurrenceData);
appState.data.goals = await loadGoals(appState.data.goals);
appState.data.transactions = await loadTransactions();
linkRecurringTransactions(appState.data.transactions, recurrenceData);
appState.data.fixed = [...appState.data.fixed.filter(item => item.cardPurchaseId !== undefined), ...recurrenceData.fixed];
if (recurrenceImport.imported && recurrenceImport.conflicts === 0) {
  try { userStorage.setItem('grana_recorrencias_importacao_v1', new Date().toISOString()); }
  catch (_) { /* A confirmação remota independe do marcador local. */ }
}
cacheState();
initBackup();
initAcoes();
void initAdminContas();
initDialogos();
initPdf();
initGraficos();
initRenderizacao();
initCalculadoras();
initInicializacao();

await initCartoesOrcamentos();
initCalendarioPrivacidadeExcel();
initMobile();
initReceitasCategorias({ ...categoryImport, income: recurrenceData.income, recurrenceConflicts: recurrenceImport.conflicts });

});
