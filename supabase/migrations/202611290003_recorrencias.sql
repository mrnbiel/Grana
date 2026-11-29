begin;

alter table public.recorrencias add column legado_id text;
alter table public.recorrencias
  add constraint grana_recorrencias_legado_unique unique (usuario_id, tipo, legado_id);
create unique index grana_transacao_por_recorrencia_mes
  on public.transacoes (recorrencia_mes_id) where recorrencia_mes_id is not null;

alter table public.recorrencias enable row level security;
alter table public.recorrencia_meses enable row level security;
revoke all on public.recorrencias, public.recorrencia_meses from public, anon;

create function public.grana_importar_recorrencias(conta uuid, registros jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  item record;
  ocorrencia record;
  regra public.recorrencias%rowtype;
  mes_id uuid;
  vinculada uuid;
  marcado date;
  conflitos integer := 0;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode = '28000';
  end if;
  for item in select * from jsonb_to_recordset(registros) as x(
    legado_id text, tipo text, nome text, valor numeric, categoria_id uuid, dia_previsto integer,
    inicio date, meses_marcados date[]
  ) order by tipo, legado_id loop
    if nullif(item.legado_id, '') is null then
      raise exception 'Identificador legado inválido' using errcode = '22023';
    end if;
    insert into public.recorrencias (usuario_id, legado_id, tipo, nome, valor, categoria_id, dia_previsto, inicio)
      values (conta, item.legado_id, item.tipo, item.nome, item.valor, item.categoria_id, item.dia_previsto, item.inicio)
      on conflict (usuario_id, tipo, legado_id) do nothing;
    select * into strict regra from public.recorrencias
      where usuario_id = conta and tipo = item.tipo and legado_id = item.legado_id for update;
    if not regra.ativa then continue; end if;

    for ocorrencia in
      select date_trunc('month', t.data_transacao::timestamp)::date as competencia,
             array_agg(t.id) as ids, min(t.valor) as valor
      from public.transacoes t
      where t.usuario_id = conta and t.origem = 'manual' and t.tipo = item.tipo
        and t.recorrencia_mes_id is null and t.parcela_id is null and t.aporte_id is null
        and t.metadados->>(case when item.tipo = 'receita' then 'incomeFixedId' else 'fixedId' end) = item.legado_id
        and t.metadados->>'cardPurchaseId' is null
      group by date_trunc('month', t.data_transacao::timestamp)::date
      order by competencia
    loop
      if cardinality(ocorrencia.ids) <> 1 then
        conflitos := conflitos + 1;
        continue;
      end if;
      select id into mes_id from public.recorrencia_meses
        where usuario_id = conta and recorrencia_id = regra.id and competencia = ocorrencia.competencia for update;
      if found then
        -- Uma ocorrência remota, inclusive cancelada, prevalece sobre o legado.
        conflitos := conflitos + 1;
        continue;
      end if;
      insert into public.recorrencia_meses (usuario_id, recorrencia_id, competencia, confirmado, confirmado_em, valor_aplicado)
        values (conta, regra.id, ocorrencia.competencia, true, now(), ocorrencia.valor)
        returning id into mes_id;
      update public.transacoes set origem = 'recorrencia', recorrencia_mes_id = mes_id, atualizado_em = now()
        where usuario_id = conta and id = ocorrencia.ids[1] and origem = 'manual'
        returning id into vinculada;
      if vinculada is null then
        raise exception 'O lançamento legado mudou durante a importação' using errcode = '40001';
      end if;
    end loop;
    foreach marcado in array coalesce(item.meses_marcados, '{}'::date[]) loop
      if not exists (
        select from public.recorrencia_meses m
        where m.usuario_id = conta and m.recorrencia_id = regra.id and m.competencia = marcado
      ) then
        -- Uma marca antiga sozinha não comprova a existência do lançamento.
        conflitos := conflitos + 1;
      end if;
    end loop;
  end loop;
  return conflitos;
end;
$$;

create function public.grana_confirmar_recorrencia(conta uuid, regra_id uuid, mes date, confirmar boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  regra public.recorrencias%rowtype;
  ocorrencia public.recorrencia_meses%rowtype;
  lancamento public.transacoes%rowtype;
  proximo_mes date;
  vencimento date;
  chave_legada text;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode = '28000';
  end if;
  if mes is null or extract(day from mes) <> 1 or confirmar is null then
    raise exception 'Competência inválida' using errcode = '22023';
  end if;
  select * into strict regra from public.recorrencias
    where id = regra_id and usuario_id = conta for update;
  proximo_mes := (mes + interval '1 month')::date;
  if confirmar and (
    not regra.ativa or regra.inicio >= proximo_mes or (regra.fim is not null and regra.fim < mes)
  ) then
    raise exception 'Recorrência indisponível neste mês' using errcode = '22023';
  end if;
  insert into public.recorrencia_meses (usuario_id, recorrencia_id, competencia)
    values (conta, regra.id, mes)
    on conflict (recorrencia_id, competencia) do nothing;
  select * into strict ocorrencia from public.recorrencia_meses
    where usuario_id = conta and recorrencia_id = regra.id and competencia = mes for update;
  select * into lancamento from public.transacoes
    where usuario_id = conta and recorrencia_mes_id = ocorrencia.id;

  if confirmar and lancamento.id is null then
    chave_legada := case when regra.tipo = 'receita' then 'incomeFixedId' else 'fixedId' end;
    if regra.legado_id is not null and exists (
      select from public.transacoes t where t.usuario_id = conta and t.origem = 'manual'
        and t.tipo = regra.tipo and t.data_transacao >= mes and t.data_transacao < proximo_mes
        and t.metadados->>chave_legada = regra.legado_id
    ) then
      raise exception 'Há lançamentos legados incompatíveis para esta competência' using errcode = '23505';
    end if;
    vencimento := least(mes + (regra.dia_previsto - 1), proximo_mes - 1);
    insert into public.transacoes (
      usuario_id, categoria_id, tipo, descricao, valor, data_transacao, origem, recorrencia_mes_id, metadados
    ) values (
      conta, regra.categoria_id, regra.tipo, regra.nome, regra.valor, vencimento, 'recorrencia',
      ocorrencia.id, jsonb_build_object('kind', 'fixo')
    ) returning * into lancamento;
  elsif not confirmar then
    delete from public.transacoes where usuario_id = conta and recorrencia_mes_id = ocorrencia.id;
    lancamento := null;
  end if;

  update public.recorrencia_meses set confirmado = confirmar,
    confirmado_em = case when confirmar then coalesce(ocorrencia.confirmado_em, now()) else null end,
    valor_aplicado = case when confirmar then lancamento.valor else null end
  where usuario_id = conta and id = ocorrencia.id returning * into ocorrencia;
  return jsonb_build_object('ocorrencia', to_jsonb(ocorrencia),
    'transacao', case when lancamento.id is not null then to_jsonb(lancamento) else null end);
end;
$$;

revoke all on function public.grana_importar_recorrencias(uuid,jsonb) from public, anon;
revoke all on function public.grana_confirmar_recorrencia(uuid,uuid,date,boolean) from public, anon;
grant execute on function public.grana_importar_recorrencias(uuid,jsonb) to authenticated;
grant execute on function public.grana_confirmar_recorrencia(uuid,uuid,date,boolean) to authenticated;

-- Verifica o estado final mesmo quando os registros são alterados fora da RPC.
create function public.grana_verificar_recorrencia_mes()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  anterior uuid;
  posterior uuid;
  alvo uuid;
  mes public.recorrencia_meses%rowtype;
  transacao public.transacoes%rowtype;
begin
  if tg_table_name = 'transacoes' then
    if tg_op <> 'INSERT' then anterior := old.recorrencia_mes_id; end if;
    if tg_op <> 'DELETE' then posterior := new.recorrencia_mes_id; end if;
  else
    if tg_op <> 'INSERT' then anterior := old.id; end if;
    if tg_op <> 'DELETE' then posterior := new.id; end if;
  end if;
  for alvo in select distinct item from unnest(array[anterior, posterior]) as ids(item)
    where item is not null order by item
  loop
    select * into mes from public.recorrencia_meses where id = alvo for update;
    if not found then continue; end if;
    select * into transacao from public.transacoes
      where usuario_id = mes.usuario_id and recorrencia_mes_id = mes.id;
    if mes.confirmado is distinct from (transacao.id is not null) or (
      transacao.id is not null and (
        transacao.origem <> 'recorrencia' or transacao.valor is distinct from mes.valor_aplicado
        or transacao.data_transacao < mes.competencia
        or transacao.data_transacao >= (mes.competencia + interval '1 month')::date
      )
    ) then
      raise exception 'Confirmação e lançamento recorrente precisam ser gravados juntos' using errcode = '23514';
    end if;
  end loop;
  return null;
end;
$$;

create constraint trigger grana_integridade_mes
  after insert or update or delete on public.recorrencia_meses
  deferrable initially deferred for each row execute function public.grana_verificar_recorrencia_mes();
create constraint trigger grana_integridade_transacao_recorrente
  after insert or update or delete on public.transacoes
  deferrable initially deferred for each row execute function public.grana_verificar_recorrencia_mes();

commit;
