-- Define apenas uma função temporária na conexão do operador de recuperação.
-- Usar exclusivamente numa cópia isolada, com esquema e auth.users já restaurados.
create or replace function pg_temp.grana_restaurar_copia(dados jsonb, dono uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare tabela text; lista jsonb; atual jsonb; linhas int;
begin
 if dono is null or dados->>'format' is distinct from 'grana' or dados->>'version' is distinct from '3'
  or (dados->>'conta')::uuid is distinct from dono or not exists(select from auth.users where id=dono)
  then raise exception 'Conta ou formato incompatível'; end if;
 perform set_config('request.jwt.claim.sub',dono::text,true);
 atual:=public.grana_backup_financeiro(dono);
 if atual=dados then return; end if;
 if exists(select from jsonb_each(atual->'tabelas') t where jsonb_array_length(t.value)>0) then
  raise exception 'O destino contém dados diferentes. Preserve o destino e use uma cópia vazia.'; end if;
 foreach tabela in array array['categorias','metas','recorrencias','recorrencia_meses','cartoes','compras_cartao','parcelas_cartao','aportes_meta','orcamentos','transacoes','transacoes_origens','metas_excluidas','faturas_marcadas','credito_exclusoes','cartoes_importacoes','orcamentos_origens'] loop
  lista:=dados->'tabelas'->tabela;
  if jsonb_typeof(lista) is distinct from 'array' or exists(select from jsonb_array_elements(lista) r where (r->>'usuario_id')::uuid is distinct from dono)
   then raise exception 'Tabela ausente ou vínculo de conta inválido: %',tabela; end if;
  -- O gatilho de transações já reservou as origens ativas. As reservas de exclusão também são restauradas.
  execute format('insert into public.%1$I select * from jsonb_populate_recordset(null::public.%1$I,$1) %2$s',tabela,
   case when tabela='transacoes_origens' then 'on conflict do nothing' else '' end) using lista;
 end loop;
 if public.grana_backup_financeiro(dono) is distinct from dados then raise exception 'Divergência após restauração'; end if;
end $$;
