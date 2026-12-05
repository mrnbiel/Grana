-- Execute somente em um projeto de teste com as migrações 001 a 006 aplicadas.
-- O roteiro usa dados fictícios e termina com ROLLBACK.
begin;
do $$
declare dono uuid;
begin
  select id into dono from auth.users order by id limit 1;
  if dono is null then raise exception 'Cadastre uma conta de teste primeiro'; end if;
  perform set_config('grana_teste.dono', dono::text, true);
end; $$;
set local role authenticated;

do $$
declare
  dono uuid := current_setting('grana_teste.dono')::uuid;
  legado text := (floor(random()*900000000000000)::bigint + 100000000000000)::text;
  nome text := 'Teste meta ' || gen_random_uuid()::text;
  categoria uuid;
  lancamento uuid;
  goal_uuid uuid;
  contribution_uuid uuid;
  versao timestamptz;
  versao_lancamento timestamptz;
  dados jsonb;
begin
  perform set_config('request.jwt.claim.sub', dono::text, true);
  insert into public.categorias(usuario_id,nome,tipo)
    values(dono,'Teste investimento ' || gen_random_uuid()::text,'despesa') returning id into categoria;
  insert into public.transacoes(usuario_id,categoria_id,tipo,descricao,valor,data_transacao,metadados)
    values(dono,categoria,'despesa','Aporte antigo',12.34,date '2028-02-15',
      jsonb_build_object('goalId',legado,'goalContributionMonth','2028-02')) returning id into lancamento;
  dados := jsonb_build_array(jsonb_build_object('legado_id',legado,'nome',nome,
    'valor_alvo',100.00,'valor_inicial',7.66,'prazo','2028-12-31',
    'aportes',jsonb_build_array(jsonb_build_object('competencia','2028-02-01','valor',12.34))));
  perform public.grana_importar_metas(dono,dados);
  perform public.grana_importar_metas(dono,dados);
  set constraints all immediate;
  set constraints all deferred;
  select id,atualizado_em into strict goal_uuid,versao from public.metas where usuario_id=dono and legado_id=legado;
  select id into strict contribution_uuid from public.aportes_meta where usuario_id=dono and meta_id=goal_uuid and competencia=date '2028-02-01';
  if not exists(select 1 from public.transacoes where id=lancamento and aporte_id=contribution_uuid and origem='meta') then
    raise exception 'A importação não preservou o lançamento antigo';
  end if;
  perform public.grana_salvar_aporte(dono,goal_uuid,date '2028-02-01',15.55,date '2028-02-16',categoria);
  set constraints all immediate;
  set constraints all deferred;
  if not exists(select 1 from public.transacoes where id=lancamento and valor=15.55 and data_transacao=date '2028-02-16') then
    raise exception 'A edição do aporte perdeu o lançamento';
  end if;
  perform public.grana_atualizar_meta(dono,goal_uuid,nome,100.00,25.55,date '2028-12-31',23.21,versao);
  if not exists(select 1 from public.metas where id=goal_uuid and valor_inicial=10.00) then
    raise exception 'O saldo inicial não foi ajustado';
  end if;
  select atualizado_em into strict versao_lancamento from public.transacoes where id=lancamento;
  perform public.grana_editar_lancamento_aporte(dono,contribution_uuid,18.01,date '2028-02-17',
    'Aporte editado',categoria,'Observação editada',15.55,versao_lancamento);
  set constraints all immediate;
  set constraints all deferred;
  if not exists(select 1 from public.aportes_meta where id=contribution_uuid and valor=18.01
      and data_aporte=date '2028-02-17' and observacao='Observação editada')
     or not exists(select 1 from public.transacoes where id=lancamento and valor=18.01
      and descricao='Aporte editado' and data_transacao=date '2028-02-17') then
    raise exception 'A edição do lançamento não atualizou o aporte e a despesa juntos';
  end if;
  begin
    perform public.grana_editar_lancamento_aporte(dono,contribution_uuid,19.00,date '2028-02-17',
      'Edição obsoleta',categoria,null,15.55,versao_lancamento);
    raise exception 'A edição obsoleta foi aceita';
  exception when serialization_failure then null;
  end;
  perform public.grana_salvar_aporte(dono,goal_uuid,date '2028-02-01',0,date '2028-02-16',categoria);
  if exists(select 1 from public.transacoes where id=lancamento) then raise exception 'A remoção manteve a despesa'; end if;
  perform public.grana_salvar_aporte(dono,goal_uuid,date '2028-03-01',5.01,date '2028-03-15',categoria);
  perform public.grana_excluir_meta(dono,goal_uuid);
  if not exists(select 1 from public.transacoes where usuario_id=dono and descricao='Aporte mensal - ' || nome and valor=5.01 and aporte_id is null and origem='manual') then
    raise exception 'A exclusão perdeu o histórico financeiro';
  end if;
  begin
    perform public.grana_importar_metas(dono,dados);
    raise exception 'A meta excluída foi recriada';
  exception when serialization_failure then null;
  end;
  raise notice 'PASSOU: migração repetível, aporte, edição, exclusão e tombstone';
end; $$;
-- Executa os gatilhos adiados antes que o ROLLBACK descarte os dados fictícios.
set constraints all immediate;
rollback;
