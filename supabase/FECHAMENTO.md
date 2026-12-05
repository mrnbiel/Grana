# Grana — revisão cumulativa da migração

Base limpa: mrnbiel/Grana em 3177da414b6ca79484ae5a6ab778d353e0ae314e. Use o patch cumulativo nessa revisão ou o incremental sobre a etapa 5 revisada. Aplique apenas um deles. Os SQL avulsos no pacote são cópias para inspeção. As fontes e o bundle permanecem no repositório da cópia de revisão.

## Parecer e inventário

Depois de uma inicialização e importação bem-sucedidas, nenhum registro financeiro criado pelos fluxos auditados depende exclusivamente do navegador. Se a importação de legado parar em conflito, o dispositivo original e seu backup ainda podem conter registros únicos. Conserve-os até reconciliar contagens, valores e vínculos. As análises e testes usaram somente dados fictícios.

| Fluxo | Fonte persistente e leitura |
|---|---|
| Acesso e perfil | Supabase Auth e perfis. O SDK mantém a sessão local. A persistência verifica a identidade antes e depois das chamadas. Logout e troca invalidam o acesso da interface e recarregam a aplicação. |
| Lançamentos e categorias | transacoes e categorias, por usuario_id. Nomes anteriores e categorias arquivadas preservam o histórico. Identificadores de origem impedem repetir a importação. |
| Receitas e despesas recorrentes | recorrencias e recorrencia_meses guardam regras e confirmações. O lançamento tem vínculo com a competência. Ações que releem os lançamentos após editar uma meta ou aporte agora também recompõem os vínculos das recorrências. |
| Metas e aportes | metas, aportes_meta e transacoes. O saldo considera o inicial e o histórico. Exclusões legadas têm registro próprio. |
| Crédito | cartoes, compras_cartao, parcelas_cartao, transacoes e faturas_marcadas. Pagamento e estorno referenciam a parcela. Exclusões e origens de importação acompanham o backup. |
| Orçamento e avisos | orcamentos e orcamentos_origens. O painel calcula os alertas de 50%, 80% e 100% pelas despesas daquela categoria e competência. |
| Painel, calendário, gráficos, avisos e simulações | Projeções calculadas sobre os dados carregados da conta e os filtros da tela. O calendário usa o vínculo da parcela ou da recorrência para representar o vencimento e o lançamento. As calculadoras não criam saldos ou transações. |
| PDF e Excel | Relatórios do estado carregado e do período escolhido. Recarregar a página busca alterações de outras sessões. |
| JSON e restauração | A versão 3 usa a migração 009 para obter, em uma consulta consistente, 16 tabelas financeiras e auxiliares, inclusive arquivamentos, origens e exclusões. O arquivo identifica a conta. O navegador confere o JSON com o banco; divergências seguem para recuperação em cópia isolada. Os formatos legados continuam no fluxo de reconciliação. A importação preserva uma cópia anterior do cache local. |
| Armazenamento do dispositivo | vertice_data e extensões são cache, fonte legada ou cópia pré-importação particionada por conta. Há IDs e marcadores técnicos de importação, sessão do SDK, arquivos exportados e preferências de interface. Filtros e formulários são transitórios. |

**Decisão sobre privacidade.** A ocultação de valores é usada pela interface por dispositivo e conta. Não há uma escolha distinta de sincronização na interface. A nova exportação financeira exclui esse indicador; restaurar um JSON legado preserva a escolha do dispositivo. O teste com a mesma conta em dois contextos confirmou que ocultar em um manteve o outro visível.

## Estados de validação

**Implementado.** Persistência financeira por conta, importações legadas, ações de crédito e orçamento, exportação remota consistente, conferência na interface e recuperação transacional em uma cópia isolada. O JSON financeiro não contém o conjunto de usuários do Auth, os dados de perfil nem a configuração do projeto. O backup operacional do banco e de Auth é separado.

**Validado localmente.** PostgreSQL nativo, Supabase Auth v2.177.0 e PostgREST 12.2.12 em loopback. Aplicados o esquema inicial e 001–009. Roteiros de categorias, recorrências, metas, isolamento de metas, cartões, orçamentos e backup. Cadastro, complemento de perfil, login em dois contextos Chromium independentes, lançamento de R$ 13,27 visível na segunda sessão após recarga, logout, entrada de outra conta e bloqueio de leitura cruzada. Verificados calendário, isolamento da preferência de privacidade, downloads JSON/Excel/PDF, equivalência do JSON exportado e rejeição de arquivo divergente. O teste de recuperação reconstruiu dados e marcas de exclusão, repetiu a restauração e rejeitou uma cópia adulterada sem deixar gravação parcial. A bateria complementar verifica parcelamento, alertas, renomeação, arquivamento e conflito de edição.

**Pendente no Supabase hospedado.** Configuração real de redirecionamentos, entrega de e-mail de confirmação/recuperação, instalação sob os papéis e versões do projeto, desempenho com volume representativo e validação no domínio publicado. A confirmação de e-mail foi automática apenas no laboratório. A sincronização demonstrada ocorre na leitura após recarga. O projeto de destino e seus dados não foram consultados.

## Instalação e reprodução em laboratório

1. Em uma cópia limpa da revisão indicada, execute `git apply --check Grana-cumulativo.patch`, `git apply Grana-cumulativo.patch`, `node tools/build.cjs` e `node tools/check.cjs`. O bundle deve ser idêntico ao entregue.
2. Use a cópia do esquema inicial de referência no ZIP apenas para banco novo. As migrações versionadas são aplicadas uma vez, em ordem. As importações financeiras são repetíveis. Não reaplique DDL em projeto instalado.
3. Para reproduzir o laboratório Linux x86-64, crie uma pasta externa grana-lab. Nela instale embedded-postgres@19.0.0-beta.20, @supabase/supabase-js@2.120.0, playwright@1.62.1, pg e, para a bateria complementar em memória, @electric-sql/pglite@0.6.1. Use Node compatível, Python 3 e Chromium. Os binários públicos de Auth e PostgREST e os SQL de migração do Auth podem ser preparados nessa pasta com preparar_servicos_publicos.py do ZIP. O script baixa distribuições públicas e não se conecta a projetos Supabase. Verifique os hashes no manifesto.
4. Execute da raiz da cópia: `GRANA_SCHEMA=/caminho/esquema-inicial.sql GRANA_LAB=/caminho/grana-lab NODE_PATH=/caminho/grana-lab/node_modules CHROMIUM=/caminho/chromium node tools/teste-supabase-local.cjs`. Requer as portas livres 18990–18993 em loopback. O executor cria um cluster novo, usa material de autenticação efêmero e encerra os serviços ao terminar. A configuração do aplicativo do usuário não é lida nesse fluxo. Logs de encerramento de conexões PostgreSQL podem aparecer ao desligar o cluster.
5. A bateria complementar de cartões e orçamentos segue VALIDACAO_ETAPA_4.md e VALIDACAO_ETAPA_5.md. O arquivo de teste em memória importa PGlite pelo resolvedor ESM do Node e precisa encontrá-lo nas dependências da cópia de teste.

## Recuperação de JSON v3

Conserve o original. Prepare uma cópia local descartável com o esquema 001–009 e a identidade Auth original recuperada em procedimento autorizado. A conta deve estar financeiramente vazia ou coincidir integralmente com o arquivo. Com o cliente Node pg disponível, defina PGDATABASE, PGPORT, PGUSER e as credenciais locais pelo mecanismo apropriado. Execute `node tools/restaurar-copia-local.cjs arquivo.json UUID_ESPERADO`. O utilitário conecta somente a 127.0.0.1 e usa parâmetros para os dados. A função temporária rejeita conta incorreta, tabelas ausentes, conteúdo conflitante e divergência pós-gravação. A transação protege contra restauração parcial. Compare contagens, meses e totais na cópia recuperada. O JSON v3 é uma exportação financeira legível, que deve receber a mesma proteção dada aos dados originais.

## Checklist para publicação autorizada

- [ ] Identificar revisão e migrações instaladas; tirar e verificar backup operacional de banco, Auth, perfis e configuração. Registrar o ponto de retorno e ensaiar a recuperação em clone.
- [ ] Executar TRIAGEM_CARTOES_SOMENTE_LEITURA.sql somente no destino autorizado, sob papel existente. As contagens respeitam a visibilidade do papel. Se houver cartões anteriores à 007, reconciliar IDs de cartões, compras, parcelas e pagamentos em clone antes de prosseguir.
- [ ] Preservar backups dos dispositivos com legado. Verificar colisões por conta, totais em centavos e marcas de exclusão; resolver discrepâncias antes de descartar qualquer origem.
- [ ] Em homologação, aplicar apenas migrações ausentes e revisar RLS, papéis e origem da configuração. Testar com duas contas e dois navegadores, inclusive criação, edição, exclusão, recarga, estorno, restauração, alertas e logout.
- [ ] Conferir confirmação e recuperação por e-mail e URLs de retorno sob o domínio de homologação. Comparar painel, calendário e três exportações com as linhas persistidas.
- [ ] Registrar os resultados, as divergências e a autorização de publicação. Se o ensaio divergir, manter a revisão anterior e recuperar a cópia testada antes de reprogramar a publicação.
