-- Execute no SQL Editor de teste depois de aplicar 202611290003_recorrencias.sql.
begin;

do $$
declare dono uuid;
begin
  select id into dono from auth.users order by id limit 1;
  if dono is null then raise exception 'Cadastre uma conta de teste primeiro'; end if;
  perform set_config('grana_teste.dono', dono::text, true);
end;
$$;

set local role authenticated;

do $$
declare
  dono uuid := current_setting('grana_teste.dono')::uuid;
  legado text := gen_random_uuid()::text;
  dados jsonb;
  regra_id uuid;
  primeiro uuid;
  resultado jsonb;
begin
  perform set_config('request.jwt.claim.sub', dono::text, true);
  dados := jsonb_build_array(jsonb_build_object(
    'legado_id', legado, 'tipo', 'despesa', 'nome', 'Teste de recorrência',
    'valor', 34.56, 'dia_previsto', 31, 'inicio', '2028-01-01',
    'meses_marcados', jsonb_build_array('2028-01-01')
  ));
  insert into public.transacoes (usuario_id, tipo, descricao, valor, data_transacao, metadados)
    values (dono, 'despesa', 'Histórico fictício', 20.01, date '2028-01-31', jsonb_build_object('fixedId', legado))
    returning id into primeiro;

  if public.grana_importar_recorrencias(dono, dados) <> 0 then
    raise exception 'A importação deveria aceitar a competência';
  end if;
  if public.grana_importar_recorrencias(dono, dados) <> 0 then
    raise exception 'A importação deveria ser repetível';
  end if;
  select id into strict regra_id from public.recorrencias where usuario_id = dono and legado_id = legado;
  if not exists (
    select from public.transacoes t join public.recorrencia_meses m on t.recorrencia_mes_id = m.id
    where t.id = primeiro and t.valor = 20.01 and m.recorrencia_id = regra_id and m.confirmado and m.valor_aplicado = 20.01
  ) then
    raise exception 'O lançamento legado deveria preservar o UUID e o valor';
  end if;

  resultado := public.grana_confirmar_recorrencia(dono, regra_id, date '2028-02-01', true);
  if resultado->'transacao'->>'data_transacao' is distinct from '2028-02-29' then
    raise exception 'Dia 31 em fevereiro bissexto deveria cair no dia 29';
  end if;
  if (public.grana_confirmar_recorrencia(dono, regra_id, date '2028-02-01', true)->'transacao'->>'id')
      is distinct from (resultado->'transacao'->>'id') then
    raise exception 'Confirmações repetidas deveriam retornar o mesmo lançamento';
  end if;
  perform public.grana_confirmar_recorrencia(dono, regra_id, date '2028-02-01', false);
  if exists (
    select from public.transacoes where recorrencia_mes_id = (resultado->'ocorrencia'->>'id')::uuid
  ) then
    raise exception 'Cancelar deveria remover somente o lançamento daquela competência';
  end if;
  perform public.grana_confirmar_recorrencia(dono, regra_id, date '2028-01-01', false);
  perform public.grana_importar_recorrencias(dono, dados);
  if exists (
    select from public.recorrencia_meses where recorrencia_id = regra_id and competencia = date '2028-01-01' and confirmado
  ) then
    raise exception 'O backup não deveria reverter o cancelamento';
  end if;

  resultado := public.grana_confirmar_recorrencia(dono, regra_id, date '2028-03-01', true);
  update public.recorrencias set ativa = false, valor = 50 where id = regra_id;
  perform public.grana_importar_recorrencias(dono, dados);
  if exists (select from public.recorrencias where id = regra_id and (ativa or valor <> 50))
     or not exists (select from public.transacoes where id = (resultado->'transacao'->>'id')::uuid and valor = 34.56)
  then
    raise exception 'Arquivamento ou reimportação alterou o histórico ou a regra arquivada';
  end if;

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  if exists (select from public.recorrencias where id = regra_id)
     or exists (select from public.recorrencia_meses where recorrencia_id = regra_id) then
    raise exception 'RLS permitiu ler a recorrência de outra conta';
  end if;
  begin
    perform public.grana_confirmar_recorrencia(dono, regra_id, date '2028-03-01', false);
    raise exception 'A função deveria recusar ações em nome de outra conta';
  exception when sqlstate '28000' then
    null;
  end;
  perform set_config('request.jwt.claim.sub', dono::text, true);
end;
$$;

set constraints all immediate;
rollback;
select 'PASSOU: recorrências, histórico, idempotência, calendário e isolamento' as resultado;
