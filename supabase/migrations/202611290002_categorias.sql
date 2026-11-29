begin;

alter table public.categorias
  add column nomes_anteriores text[] not null default '{}';

-- Interrompe a migração se houver nomes equivalentes que precisem de revisão.
create unique index categorias_usuario_tipo_nome_normalizado_uidx
  on public.categorias (usuario_id, tipo, lower(btrim(nome)));

alter table public.categorias enable row level security;
revoke all on public.categorias from public, anon;

create function public.grana_importar_categorias(conta uuid, registros jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  registro record;
  inseridas integer := 0;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode = '28000';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('grana:categorias:' || conta::text, 0));
  for registro in select * from jsonb_to_recordset(registros)
      as item(tipo text, nome text, padrao boolean, ativa boolean)
  loop
    if registro.tipo is null or registro.tipo not in ('receita', 'despesa')
       or nullif(btrim(registro.nome), '') is null then
      raise exception 'Categoria inválida' using errcode = '22023';
    end if;
    if not exists (
      select from public.categorias c where c.usuario_id = conta and c.tipo = registro.tipo
        and (lower(btrim(c.nome)) = lower(btrim(registro.nome)) or exists (
          select from unnest(c.nomes_anteriores) as antigo(nome)
          where lower(btrim(antigo.nome)) = lower(btrim(registro.nome))
        ))
    ) then
      insert into public.categorias (usuario_id, tipo, nome, padrao, ativa)
        values (conta, registro.tipo, btrim(registro.nome), coalesce(registro.padrao, false), coalesce(registro.ativa, true));
      inseridas := inseridas + 1;
    end if;
  end loop;
  return inseridas;
end;
$$;

create function public.grana_renomear_categoria(conta uuid, categoria uuid, novo_nome text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare atual public.categorias%rowtype;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode = '28000';
  end if;
  novo_nome := nullif(btrim(novo_nome), '');
  if novo_nome is null then raise exception 'Nome inválido' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('grana:categorias:' || conta::text, 0));
  select * into atual from public.categorias
    where usuario_id = conta and id = categoria and ativa and not padrao for update;
  if not found then raise exception 'Categoria indisponível' using errcode = '22023'; end if;
  if exists (
    select from public.categorias c where c.usuario_id = conta and c.tipo = atual.tipo and c.id <> categoria
      and (lower(btrim(c.nome)) = lower(novo_nome) or exists (
        select from unnest(c.nomes_anteriores) as antigo(nome) where lower(btrim(antigo.nome)) = lower(novo_nome)
      ))
  ) then
    raise exception 'Nome de categoria já utilizado' using errcode = '23505';
  end if;
  if atual.nome <> novo_nome then
    update public.categorias
      set nome = novo_nome, nomes_anteriores = array_append(atual.nomes_anteriores, atual.nome)
      where usuario_id = conta and id = categoria;
  end if;
  return categoria;
end;
$$;

revoke all on function public.grana_importar_categorias(uuid,jsonb) from public, anon;
revoke all on function public.grana_renomear_categoria(uuid,uuid,text) from public, anon;
grant execute on function public.grana_importar_categorias(uuid,jsonb) to authenticated;
grant execute on function public.grana_renomear_categoria(uuid,uuid,text) to authenticated;

commit;
