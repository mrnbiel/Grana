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
import { initCalendarioPrivacidadeExcel } from './features/calendario-privacidade-excel.js';
import { initReceitasCategorias } from './features/receitas-categorias.js';
import { appState, cacheState } from './core/estado.js';
import { loadTransactions } from './core/transacoes.js';

initAuth(async () => {
installCompatibility();
initCalculos();
initEstado();
appState.data.transactions = await loadTransactions(appState.data.transactions);
cacheState();
initBackup();
initAcoes();
initDialogos();
initPdf();
initGraficos();
initRenderizacao();
initCalculadoras();
initInicializacao();

initCartoesOrcamentos();
initCalendarioPrivacidadeExcel();
initReceitasCategorias();

});
