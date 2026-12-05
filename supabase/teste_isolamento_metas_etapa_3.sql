-- Execute apenas no ambiente de teste após as migrações 001–006,
-- com duas contas fictícias. As alterações serão revertidas.
begin;
do $$
declare ids uuid[];
begin
  select array(select id from auth.users order by id limit 2) into ids;
  if cardinality(ids) <> 2 then raise exception 'Cadastre duas contas de teste'; end if;
  perform set_config('grana_teste.a',ids[1]::text,true);
  perform set_config('grana_teste.b',ids[2]::text,true);
end; $$;

set local role authenticated;
do $$
declare
  a uuid := current_setting('grana_teste.a')::uuid;
  b uuid := current_setting('grana_teste.b')::uuid;
  legado text := gen_random_uuid()::text;
  meta uuid;
  aporte uuid;
  cat_a uuid;
  cat_b uuid;
begin
  perform set_config('request.jwt.claim.sub',a::text,true);
  insert into public.categorias(usuario_id,nome,tipo) values(a,'Teste A '||legado,'despesa') returning id into cat_a;
  perform public.grana_importar_metas(a,jsonb_build_array(jsonb_build_object(
    'legado_id',legado,'nome','Meta A '||legado,'valor_alvo',100,'valor_inicial',0,'prazo','2028-12-31','aportes','[]'::jsonb)));
  select id into strict meta from public.metas where legado_id=legado;
  aporte := public.grana_salvar_aporte(a,meta,'2028-02-01',15.55,'2028-02-10',cat_a);
  perform public.grana_salvar_aporte(a,meta,'2028-02-01',15.55,'2028-02-10',cat_a);
  set constraints all immediate;
  if (select count(*) from public.aportes_meta where meta_id=meta) <> 1
     or (select count(*) from public.transacoes where aporte_id=aporte) <> 1 then
    raise exception 'Repetir o aporte criou duplicidade';
  end if;

  perform set_config('request.jwt.claim.sub',b::text,true);
  insert into public.categorias(usuario_id,nome,tipo) values(b,'Teste B '||legado,'despesa') returning id into cat_b;
  if exists(select 1 from public.metas where id=meta)
     or exists(select 1 from public.aportes_meta where id=aporte)
     or exists(select 1 from public.transacoes where aporte_id=aporte) then
    raise exception 'A conta B leu registros da conta A';
  end if;
  begin
    perform public.grana_salvar_aporte(b,meta,'2028-02-01',21.00,'2028-02-10',cat_b);
    raise exception 'A conta B conseguiu gravar na meta de A';
  exception when no_data_found then null;
  end;
  begin
    perform public.grana_excluir_meta(a,meta);
    raise exception 'A conta B conseguiu se passar por A';
  exception when invalid_authorization_specification then null;
  end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  if not exists(select 1 from public.aportes_meta where id=aporte and valor=15.55)
     or not exists(select 1 from public.transacoes where aporte_id=aporte and valor=15.55) then
    raise exception 'Os registros da conta A foram alterados';
  end if;
  raise notice 'PASSOU: isolamento entre contas e repetição sem duplicidade';
end; $$;
rollback;
