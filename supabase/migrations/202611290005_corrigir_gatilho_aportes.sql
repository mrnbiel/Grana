begin;

create or replace function public.grana_verificar_aporte() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  anterior uuid;
  posterior uuid;
  chave uuid;
  aporte public.aportes_meta%rowtype;
  total integer;
  lancamento public.transacoes%rowtype;
begin
  if tg_table_name = 'transacoes' then
    if tg_op <> 'INSERT' then anterior := old.aporte_id; end if;
    if tg_op <> 'DELETE' then posterior := new.aporte_id; end if;
  else
    if tg_op <> 'INSERT' then anterior := old.id; end if;
    if tg_op <> 'DELETE' then posterior := new.id; end if;
  end if;

  for chave in select distinct id from unnest(array[anterior, posterior]) as ids(id)
    where id is not null order by id
  loop
    select * into aporte from public.aportes_meta where id=chave for update;
    if not found then continue; end if;
    select count(*) into total from public.transacoes where aporte_id=chave;
    select * into lancamento from public.transacoes where aporte_id=chave;
    if total <> 1 or lancamento.usuario_id is distinct from aporte.usuario_id
       or lancamento.valor is distinct from aporte.valor or lancamento.tipo <> 'despesa'
       or lancamento.origem <> 'meta' or lancamento.data_transacao is distinct from aporte.data_aporte
       or lancamento.data_transacao < aporte.competencia
       or lancamento.data_transacao >= (aporte.competencia + interval '1 month')::date then
      raise exception 'Aporte e lançamento financeiro precisam permanecer consistentes' using errcode='23514';
    end if;
  end loop;
  return null;
end; $$;

commit;
