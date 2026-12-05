begin;
revoke delete on public.orcamentos from authenticated;
alter table public.orcamentos add column excluido boolean not null default false,
 add column versao bigint not null default 1;

-- Mantém a identidade do legado mesmo após editar, excluir ou recriar o limite.
create table public.orcamentos_origens (
 usuario_id uuid not null references auth.users(id) on delete cascade,
 origem text not null, categoria_id uuid not null, competencia date not null, limite numeric(14,2) not null,
 primary key(usuario_id,origem),
 foreign key(categoria_id,usuario_id) references public.categorias(id,usuario_id)
);
alter table public.orcamentos_origens enable row level security;
create policy orcamentos_origens_proprias on public.orcamentos_origens to authenticated
 using(usuario_id=auth.uid()) with check(usuario_id=auth.uid());
grant select,insert on public.orcamentos_origens to authenticated;

create function public.grana_importar_orcamentos(conta uuid, registros jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare item jsonb; categoria uuid; mes date; valor numeric; chave text;
 anterior public.orcamentos_origens; atual public.orcamentos;
begin
 if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida'; end if;
 if jsonb_typeof(registros) is distinct from 'array' then raise exception 'Lista de orçamentos inválida'; end if;
 for item in select value from jsonb_array_elements(registros) order by value->>'month',value->>'category',value->>'id' loop
  chave:=nullif(btrim(item->>'id'),''); valor:=(item->>'limit')::numeric;
  if chave is null or chave !~ '^[a-zA-Z0-9_-]+$' or coalesce(item->>'month','') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
   or valor is null or valor='NaN'::numeric or valor<=0 or valor<>round(valor,2) then raise exception 'Orçamento local inválido'; end if;
  mes:=(item->>'month'||'-01')::date;
  select c.id into strict categoria from public.categorias c where c.usuario_id=conta and c.tipo='despesa'
   and (lower(btrim(c.nome))=lower(btrim(item->>'category')) or exists(select from unnest(c.nomes_anteriores) n where lower(btrim(n))=lower(btrim(item->>'category'))));
  insert into public.orcamentos_origens values(conta,chave,categoria,mes,valor) on conflict do nothing;
  if not found then
   select * into strict anterior from public.orcamentos_origens where usuario_id=conta and origem=chave;
   if (anterior.categoria_id,anterior.competencia,anterior.limite) is distinct from (categoria,mes,valor)
    then raise exception 'Conflito no identificador do orçamento local'; end if;
   continue;
  end if;
  insert into public.orcamentos(usuario_id,categoria_id,competencia,limite) values(conta,categoria,mes,valor) on conflict do nothing;
  if not found then
   select * into strict atual from public.orcamentos where usuario_id=conta and categoria_id=categoria and competencia=mes for update;
   if not atual.excluido and atual.limite<>valor then raise exception 'Limites diferentes para a mesma categoria e mês'; end if;
  end if;
 end loop;
exception when no_data_found or too_many_rows then raise exception 'Categoria de orçamento ausente ou ambígua. Revise o backup local.';
end $$;

create function public.grana_alterar_orcamento(conta uuid,categoria uuid,mes date,valor numeric,versao_esperada bigint)
returns void language plpgsql security invoker set search_path='' as $$
declare atual public.orcamentos;
begin
 if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida'; end if;
 if mes is null or extract(day from mes)<>1 or valor='NaN'::numeric or valor<=0 or valor<>round(valor,2) then raise exception 'Competência ou limite inválido'; end if;
 perform 1 from public.categorias where id=categoria and usuario_id=conta and tipo='despesa';
 if not found then raise exception 'Categoria de despesa ausente'; end if;
 if versao_esperada is null and valor is not null then
  insert into public.orcamentos(usuario_id,categoria_id,competencia,limite) values(conta,categoria,mes,valor) on conflict do nothing;
  if found then return; end if;
 end if;
 select * into atual from public.orcamentos where usuario_id=conta and categoria_id=categoria and competencia=mes for update;
 if not found or (versao_esperada is null and (not atual.excluido or valor is null))
   or (versao_esperada is not null and (atual.excluido or atual.versao<>versao_esperada)) then
  raise exception 'O orçamento mudou em outra sessão. Recarregue e confira o limite.'; end if;
 update public.orcamentos set limite=coalesce(valor,limite),excluido=(valor is null),versao=versao+1 where id=atual.id;
end $$;

revoke all on function public.grana_importar_orcamentos(uuid,jsonb),public.grana_alterar_orcamento(uuid,uuid,date,numeric,bigint) from public,anon;
grant execute on function public.grana_importar_orcamentos(uuid,jsonb),public.grana_alterar_orcamento(uuid,uuid,date,numeric,bigint) to authenticated;
commit;
