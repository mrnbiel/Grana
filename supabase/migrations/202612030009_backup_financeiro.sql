begin;
-- Uma visão consistente por conta, inclusive registros arquivados e identificadores de importação.
create function public.grana_backup_financeiro(conta uuid) returns jsonb
language plpgsql stable security invoker set search_path='' set timezone='UTC' as $$
declare tabela text; linhas jsonb; tabelas jsonb:='{}';
begin
 if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida'; end if;
 foreach tabela in array array['categorias','metas','recorrencias','recorrencia_meses','cartoes','compras_cartao','parcelas_cartao','aportes_meta','orcamentos','transacoes','transacoes_origens','metas_excluidas','faturas_marcadas','credito_exclusoes','cartoes_importacoes','orcamentos_origens'] loop
  execute format('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),''[]''::jsonb) from public.%I t where usuario_id=$1',tabela)
   into linhas using conta;
  tabelas:=tabelas||jsonb_build_object(tabela,linhas);
 end loop;
 return jsonb_build_object('format','grana','version',3,'conta',conta,'tabelas',tabelas);
end $$;
revoke all on function public.grana_backup_financeiro(uuid) from public,anon;
grant execute on function public.grana_backup_financeiro(uuid) to authenticated;
commit;
