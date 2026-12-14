begin;

-- Roles are assigned only by a project operator, never through user metadata.
create schema grana_admin_private;
revoke all on schema grana_admin_private from public, anon, authenticated, service_role;
grant usage on schema grana_admin_private to authenticated;

create table grana_admin_private.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table grana_admin_private.admins enable row level security;
revoke all on table grana_admin_private.admins from public, anon, authenticated, service_role;

create function grana_admin_private.tem_acesso()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from grana_admin_private.admins as a where a.user_id = (select auth.uid())
  );
$$;

-- The privileged implementation remains outside PostgREST's exposed schema.
-- Do not widen the projection or select from financial tables here.
create function grana_admin_private.listar_contas(inicio integer, quantidade integer)
returns table(email text, criado_em timestamptz, email_confirmado boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not grana_admin_private.tem_acesso() then
    raise exception using errcode = '42501', message = 'Acesso administrativo necessário.';
  end if;

  return query
    select u.email::text, u.created_at, u.email_confirmed_at is not null
    from auth.users as u
    where u.deleted_at is null and not u.is_anonymous and nullif(u.email, '') is not null
    order by u.created_at desc, u.id desc
    limit (least(greatest(coalesce(quantidade, 25), 1), 50) + 1)
    offset least(greatest(coalesce(inicio, 0), 0), 1000000);
end;
$$;

create function public.grana_admin_tem_acesso(conta uuid)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select coalesce(conta = (select auth.uid()), false) and grana_admin_private.tem_acesso();
$$;

create function public.grana_admin_listar_contas(conta uuid, inicio integer default 0, quantidade integer default 25)
returns table(email text, criado_em timestamptz, email_confirmado boolean)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Acesso administrativo necessário.';
  end if;
  return query select * from grana_admin_private.listar_contas(inicio, quantidade);
end;
$$;

revoke all on function grana_admin_private.tem_acesso() from public, anon, authenticated, service_role;
revoke all on function grana_admin_private.listar_contas(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.grana_admin_tem_acesso(uuid) from public, anon, authenticated, service_role;
revoke all on function public.grana_admin_listar_contas(uuid, integer, integer) from public, anon, authenticated, service_role;

grant execute on function grana_admin_private.tem_acesso() to authenticated;
grant execute on function grana_admin_private.listar_contas(integer, integer) to authenticated;
grant execute on function public.grana_admin_tem_acesso(uuid) to authenticated;
grant execute on function public.grana_admin_listar_contas(uuid, integer, integer) to authenticated;

commit;
