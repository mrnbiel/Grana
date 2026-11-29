-- Extensão para o schema existente. Validar primeiro em homologação.
begin;

alter table public.transacoes add column origem_id text;
alter table public.transacoes add column metadados jsonb not null default '{}'::jsonb;
create unique index transacoes_usuario_origem_id_uidx
  on public.transacoes (usuario_id, origem_id) where origem_id is not null;

create table public.transacoes_origens (
  usuario_id uuid not null references auth.users(id) on delete cascade,
  origem_id text not null,
  primary key (usuario_id, origem_id)
);
alter table public.transacoes_origens enable row level security;
alter table public.transacoes_origens force row level security;
revoke all on public.transacoes_origens from public, anon, authenticated;
grant select, insert on public.transacoes_origens to authenticated;
create policy transacoes_origens_select on public.transacoes_origens
  for select to authenticated using (usuario_id = (select auth.uid()));
create policy transacoes_origens_insert on public.transacoes_origens
  for insert to authenticated with check (usuario_id = (select auth.uid()));

create function public.grana_reservar_origem() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.origem_id is distinct from old.origem_id or new.usuario_id is distinct from old.usuario_id then
      raise exception 'A origem e o proprietário do lançamento são imutáveis';
    end if;
  elsif new.origem_id is not null then
    insert into public.transacoes_origens (usuario_id, origem_id)
      values (new.usuario_id, new.origem_id)
      on conflict (usuario_id, origem_id) do nothing;
    if not found then return null; end if;
  end if;
  return new;
end;
$$;
create trigger grana_reservar_origem before insert or update on public.transacoes
  for each row execute function public.grana_reservar_origem();

create function public.migrar_transacoes_locais(conta uuid, registros jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare inseridas integer;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode = '28000';
  end if;
  if jsonb_typeof(registros) is distinct from 'array' or exists (
    select 1 from jsonb_array_elements(registros) as itens(item)
    where nullif(btrim(item->>'origem_id'), '') is null
  ) then
    raise exception 'Os lançamentos precisam de identificadores de origem' using errcode = '22023';
  end if;
  insert into public.transacoes (
    usuario_id, origem_id, categoria_id, tipo, descricao, valor,
    data_transacao, observacao, origem, metadados
  )
  select conta, r.origem_id, r.categoria_id, r.tipo, r.descricao, r.valor,
         r.data_transacao, r.observacao, 'manual', coalesce(r.metadados, '{}'::jsonb)
  from jsonb_to_recordset(registros) as r(
    origem_id text, categoria_id uuid, tipo text, descricao text, valor numeric,
    data_transacao date, observacao text, metadados jsonb
  )
  order by r.origem_id;
  get diagnostics inseridas = row_count;
  return inseridas;
end;
$$;
revoke all on function public.migrar_transacoes_locais(uuid, jsonb) from public, anon;
grant execute on function public.migrar_transacoes_locais(uuid, jsonb) to authenticated;

alter table public.transacoes enable row level security;
revoke all on public.transacoes from public, anon;

commit;
