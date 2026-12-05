# Etapa 5 — orçamentos mensais

A base cumulativa é 3177da414b6ca79484ae5a6ab778d353e0ae314e. Em uma cópia com a etapa 4 já aplicada, use Grana-etapa-5-incremental.patch. Em uma cópia limpa dessa revisão, use Grana-etapas-4-5.patch. Escolha um único patch. Execute primeiro `git apply --check NOME.patch`, depois `git apply NOME.patch`, `node tools/build.cjs` e `node tools/check.cjs`.

## Persistência

A migração 008 usa a tabela orcamentos existente, com uma linha por conta, categoria de despesa e mês. Limites e gastos são independentes. O fluxo de orçamento só consulta lançamentos para calcular consumo. Categorias renomeadas ou arquivadas continuam vinculadas pelo ID. Nomes antigos também permitem resolver dados legados. O formulário aceita edição do limite de uma categoria arquivada. A criação usa as categorias disponíveis no seletor.

A primeira leitura copia os orçamentos legados para grana_orcamentos_backup_v1 antes da importação. O banco registra cada ID de origem por conta. Repetir um lote não sobrescreve uma edição posterior. IDs incompatíveis, categoria ausente ou ambígua e limites diferentes para o mesmo mês e categoria interrompem a importação inteira. Preserve o backup e reconcilie a divergência em cópia isolada antes de repetir. A exclusão mantém uma marca no banco, para impedir reativação por backup antigo. Um usuário pode cadastrar intencionalmente um novo limite para aquela competência.

A tela aguarda a confirmação remota e relê os limites. A versão da linha impede que uma edição feita sobre uma cópia desatualizada sobrescreva outra. Se a conexão falhar após o envio, recarregue para conferir se o banco confirmou a operação. O cache de origem remota é identificado por remoteBudget e é reposto na leitura. A cópia de um orçamento remoto no backup JSON não reverte alterações do servidor.

## Reprodução

Siga a configuração do laboratório descrita em VALIDACAO_ETAPA_4.md. Passe também supabase/teste_orcamentos_etapa_5.sql ao executor tools/teste-cartoes-lab.mjs. Use apenas contas fictícias e banco descartável. O executor aplica 001–008 em ordem; cada roteiro SQL abre uma transação e termina com rollback. O Chromium usa a interface de cartões e orçamentos com uma ponte local para as funções SQL. O teste injeta despesas fictícias na memória da tela para verificar os alertas. Autenticação real, PostgREST e dois navegadores com a mesma conta ainda requerem um Supabase hospedado de teste autorizado.

Resultados do laboratório: seis roteiros SQL (categorias, recorrências, metas, isolamento de metas, cartões e orçamentos), build, regressões Node e Chromium. No SQL de orçamentos foram verificados dois meses, alias de categoria arquivada, preservação de transação, repetição, conflitos, rollback, exclusão, recriação e isolamento entre contas. No navegador foram verificados criação, recarga, limiares de 50/80/100%, edição após renomear e arquivar a categoria, rejeição de edição obsoleta e exclusão confirmada.

## Próxima revisão

As fontes financeiras inventariadas até a etapa 4 agora têm persistência remota nesta cópia. Permanecem locais o modo de privacidade por dispositivo e conta, os caches, identificadores de dispositivo, marcadores de migração, cópias de segurança e arquivos exportados. Filtros, navegação e modais são transitórios. A tabela preferencias_usuario existe no esquema; a sincronização dessas escolhas requer uma decisão de produto. Permanecem pendentes a validação hospedada e a reconciliação prévia de cartões caso já existam no banco de destino. Não aplicar migrações no ambiente de produção como parte desta revisão.
