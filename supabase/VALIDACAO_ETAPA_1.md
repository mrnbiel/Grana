# Validação da Etapa 1 — transações

Este roteiro deve ser executado primeiro em um projeto Supabase de teste, sem dados financeiros reais.

## Ordem de aplicação

1. Confirme que o projeto de teste tem o mesmo schema, FKs e políticas de `transacoes` e `categorias` informado para esta revisão.
2. Execute `migrations/202611290001_transacoes.sql` pelo SQL Editor ou pelo fluxo versionado adotado pelo projeto.
3. Confirme que RLS está habilitado nas duas tabelas e forçado em `transacoes_origens`. Compare as políticas de `transacoes` com as anteriores.
4. Aponte `js/supabase-config.js` na cópia de teste para a URL e a chave publicável do projeto de teste e sirva essa cópia em homologação.
5. Crie duas contas descartáveis, A e B, e conclua seus perfis.

## Verificações SQL

Após aplicar a migração, execute `teste_etapa_1.sql` como um bloco no SQL Editor do projeto de teste. Ele precisa de uma conta já cadastrada, usa um lançamento fictício e encerra com `ROLLBACK`. O resultado esperado é uma linha que começa com `PASSOU`. O teste usa identidades simuladas no PostgreSQL. Para cobrir também login e autenticação via navegador, siga os cenários manuais abaixo.

Use as consultas abaixo para inspecionar a configuração. O roteiro acima muda para o papel `authenticated` antes de testar o acesso aos registros.

```sql
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('transacoes', 'transacoes_origens')
order by tablename, cmd;

select relname, relrowsecurity, relforcerowsecurity
from pg_class
where oid in ('public.transacoes'::regclass, 'public.transacoes_origens'::regclass);

select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('transacoes', 'transacoes_origens')
order by table_name, grantee, privilege_type;
```

Resultado esperado: `anon` não possui privilégios; `authenticated` opera somente registros cujo `usuario_id = auth.uid()`; UPDATE possui `USING` e `WITH CHECK`.

## Cenários no navegador

1. Na conta A, crie uma receita e uma despesa com centavos, observação e datas em meses diferentes.
2. Recarregue a página e confirme valores, datas, categorias, filtros, saldo, dashboard e gráficos.
3. Edite os dois lançamentos e confirme a persistência após nova atualização.
4. Exclua um lançamento e confirme que ele não retorna após atualizar a página.
5. Marque e desmarque despesas e receitas fixas, registre um aporte de meta e pague uma parcela de cartão. Confirme que cada ação gera ou remove apenas um lançamento.
6. Abra a conta A em outro navegador e confirme o mesmo conjunto de transações.
7. Entre com a conta B e confirme que nenhum registro da conta A aparece.
8. Com as ferramentas de rede, tente consultar, atualizar e excluir o UUID de uma transação da conta A enquanto autenticado como B. O resultado não pode expor nem alterar o registro.
9. Interrompa a rede antes de criar, editar e excluir. Confirme que o formulário é preservado e que não há mensagem de sucesso.
10. Troque de conta durante uma requisição artificialmente atrasada. A resposta anterior não pode atualizar a nova sessão.

## Migração e idempotência

1. Em um navegador limpo, adicione ao armazenamento da conta A um backup de teste com lançamentos locais válidos.
2. Entre na conta A e confirme a criação de `transacoes_backup_pre_supabase_v1` antes da importação.
3. Atualize a página várias vezes e confirme uma única linha por `origem_id`.
4. Abra simultaneamente duas abas durante a primeira importação e confirme ausência de duplicações.
5. Exclua uma transação migrada, restaure o backup local antigo e atualize. A transação excluída não deve reaparecer.
6. Importe dados legados distintos em dois navegadores. Ambos devem ser preservados com origens diferentes.
7. Introduza deliberadamente um registro local inválido. A carga deve parar, manter o backup e informar que nenhum registro local foi importado.

## Critério de aprovação

A etapa só deve ser considerada pronta para produção depois que todos os cenários acima forem executados no ambiente de teste e seus resultados forem registrados. A suíte local não substitui testes reais de RLS, concorrência e conectividade.
