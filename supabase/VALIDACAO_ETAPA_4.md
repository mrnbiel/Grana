# Cartões, compras e parcelas

Base de revisão: 3177da414b6ca79484ae5a6ab778d353e0ae314e. Aplique o patch a uma cópia limpa com `git apply --check Grana-etapa-4.patch` e depois `git apply Grana-etapa-4.patch`. Os arquivos em js/core e js/features são as fontes. Gere js/app.js com `node tools/build.cjs` e execute `node tools/check.cjs`.

## Inventário das fontes

| Dados | Fonte e comportamento |
|---|---|
| Identidade, senha e sessão | Supabase Auth em js/core/auth.js. O perfil é lido e atualizado em perfis. Tokens e estado do SDK pertencem à sessão. |
| Lançamentos e categorias | transacoes e categorias no Supabase. vertice_data e as listas locais de categorias servem de cache ou origem de importação. Gerenciar categorias afeta filtros, orçamento e exportação. |
| Recorrências e metas | recorrencias, recorrencia_meses, metas, aportes_meta e seus lançamentos são remotos. Fixas de cartão se distinguem das recorrências pelo vínculo com a compra. |
| Cartões e compras | Antes do patch, grana_prioridades_v1 guardava cartões e compras. Passam para cartoes e compras_cartao. As cores e os IDs locais são preservados. O limite utilizado continua sendo a soma das compras do cartão. |
| Parcelas e pagamentos | Antes, vertice_data.fixed guardava a parcela e transacoes.metadados.fixedId identificava seu pagamento. parcelas_cartao passa a identificar a competência, o valor da fatura, o valor da despesa fixa e o lançamento por parcela_id. O vínculo permite quitar e estornar sem contabilizar a compra como despesa adicional. A edição do valor da despesa fixa mantém o valor contratado da compra. |
| Faturas marcadas | Os indicadores legados paidInvoices são preservados em faturas_marcadas. O pagamento financeiro continua determinado pelo lançamento da parcela. |
| Orçamentos | budgets dentro de grana_prioridades_v1 continua local por conta. Edição e exclusão também passam por calendario-privacidade-excel.js. A tabela orcamentos existe no esquema inicial. Esta é a próxima fonte financeira a sincronizar. |
| Preferências | A ocultação de valores usa grana_privacy_mode no navegador por conta. A interface não usa preferencias_usuario para essa escolha. Tratar como preferência do dispositivo até haver decisão de produto. Moeda BRL e formatação são definidas no código. |
| Cache, importação e backup | armazenamento.js prefixa as chaves pela conta. Identificadores do dispositivo, marcadores e cópias pré-migração são locais. JSON exporta o estado e extensões do navegador. Restaurar o crédito reconcilia os dados com o banco e respeita exclusões. Conflitos de ID precisam de revisão. |
| Estado transitório e dependências | Mês selecionado, filtros, página, modais, formulários, menu lateral e cálculos de simulação ficam na interface. Calendário, saldo, gráficos, alertas, PDF e planilhas derivam de transações, fixas, metas ou orçamentos. Não geram um segundo lançamento de fatura. |

## Reproduzir no laboratório

Use somente o esquema inicial de referência e um banco descartável. O programa abaixo cria um PostgreSQL PGlite novo em memória, duas contas fictícias, a função auth.uid() simulada e os papéis de teste. A autenticação hospedada e a camada HTTP do Supabase exigem validação separada. O navegador usa as telas de cartões e chama as funções SQL por uma ponte local. Requisições externas são bloqueadas pelo teste. A leitura de categorias e lançamentos pela interface é simulada nesse roteiro.

Em uma cópia descartável, com Node e Chromium instalados:

```sh
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.1 playwright@1.62.1
GRANA_SCHEMA=/caminho/esquema-inicial.sql CHROMIUM=/caminho/chromium node tools/teste-cartoes-lab.mjs supabase/teste_cartoes_etapa_4.sql supabase/teste_metas_etapa_3.sql supabase/teste_recorrencias_etapa_2.sql supabase/teste_categorias_etapa_2.sql
```

O roteiro complementar teste_isolamento_metas_etapa_3.sql da Biblioteca pode ser passado como mais um argumento. A DDL 007 é aplicada uma vez após 001–006. É a importação de dados que pode ser repetida. Se houver cartões prévios no banco sem correspondência com os IDs da interface, a DDL encerra a transação para permitir reconciliação antes de qualquer alteração. IDs financeiros locais incompatíveis, pagamentos duplicados, valores divergentes e vínculos órfãos exigem revisão. O backup local anterior à conversão fica em grana_cartoes_backup_v1.

## Limites desta validação

O teste SQL cobre reimportação no mesmo dispositivo e em outro, exclusões e cópias antigas, pagamento repetido, estorno, mês bissexto, preservação do lançamento legado, integridade monetária, rollback de compra parcial e isolamento entre contas. O teste de interface cobre criar cartão e compra, fechamento, divisão em centavos e recarga. Ainda é preciso validar login real e sincronização entre navegadores com duas contas fictícias em um projeto Supabase de teste autorizado. A implantação deve ser precedida de um backup e de ensaio de restauração em cópia isolada. Para descartar o laboratório, basta encerrar o processo em memória.
