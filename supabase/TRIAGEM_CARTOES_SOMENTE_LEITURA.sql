-- Somente no ambiente explicitamente autorizado. Retorna contagens, sem nomes, IDs, valores ou dados de cartão.
begin transaction read only;
select current_setting('transaction_read_only') as somente_leitura,
 to_regclass('public.cartoes') is not null as tem_cartoes,
 to_regclass('public.compras_cartao') is not null as tem_compras,
 to_regclass('public.parcelas_cartao') is not null as tem_parcelas,
 exists(select from information_schema.columns where table_schema='public' and table_name='cartoes' and column_name='app_id') as possui_coluna_etapa_4;
-- Se faltar qualquer tabela, pare e compare o esquema inicial antes de prosseguir.
select (select count(*) from public.cartoes) as cartoes_visiveis,
 (select count(*) from public.compras_cartao) as compras_visiveis,
 (select count(*) from public.parcelas_cartao) as parcelas_visiveis,
 (select count(*) from public.transacoes where parcela_id is not null) as lancamentos_vinculados,
 (select count(*) from public.transacoes where to_jsonb(transacoes)->'metadados' ? 'fixedId' and parcela_id is null) as candidatos_legados_inclui_recorrencias;
select count(*) as compras_sem_cartao_da_conta from public.compras_cartao c
 left join public.cartoes t on t.id=c.cartao_id and t.usuario_id=c.usuario_id where t.id is null;
select count(*) as compras_com_parcelamento_divergente from public.compras_cartao c
 left join lateral(select count(*) as quantidade,sum(valor) as total from public.parcelas_cartao p
 where p.compra_id=c.id and p.usuario_id=c.usuario_id) resumo on true
 where resumo.quantidade<>c.numero_parcelas or resumo.total is distinct from c.valor_total;
rollback;
-- Com RLS, zero representa apenas as linhas visíveis ao papel atual. Não amplie permissões.
-- Se houver cartões antes da 007, preserve o backup, reconcilie IDs em clone e ensaie o pagamento e o estorno.
