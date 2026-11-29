-- Execute no SQL Editor de teste após 202611290002_categorias.sql.
begin;

do $$
declare dono uuid;
begin
  select id into dono from auth.users order by id limit 1;
  if dono is null then raise exception 'Cadastre uma conta de teste primeiro'; end if;
  perform set_config('grana_teste.dono', dono::text, true);
  perform set_config('grana_teste.nome', 'teste-cat-' || gen_random_uuid(), true);
end;
$$;

set local role authenticated;

do $$
declare
  dono uuid := current_setting('grana_teste.dono')::uuid;
  nome_original text := current_setting('grana_teste.nome');
  nome_novo text := nome_original || '-novo';
  dados jsonb := jsonb_build_array(jsonb_build_object('tipo', 'despesa', 'nome', nome_original));
  categoria uuid;
begin
  perform set_config('request.jwt.claim.sub', dono::text, true);
  if public.grana_importar_categorias(dono, dados) <> 1 then
    raise exception 'A primeira importação deveria criar a categoria';
  end if;
  if public.grana_importar_categorias(dono, dados) <> 0 then
    raise exception 'A segunda importação duplicou a categoria';
  end if;
  select id into strict categoria from public.categorias
    where usuario_id = dono and nome = nome_original;
  perform public.grana_renomear_categoria(dono, categoria, nome_novo);
  update public.categorias set ativa = false where id = categoria;
  if public.grana_importar_categorias(dono, dados) <> 0 or not exists (
    select from public.categorias where id = categoria and nome = nome_novo
      and not ativa and nome_original = any(nomes_anteriores)
  ) then
    raise exception 'Um backup antigo alterou ou duplicou a categoria';
  end if;

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  if exists (select from public.categorias where id = categoria) then
    raise exception 'RLS permitiu acesso à categoria de outra conta';
  end if;
  begin
    perform public.grana_importar_categorias(dono, dados);
    raise exception 'A função deveria rejeitar a operação em nome de outra conta';
  exception when sqlstate '28000' then
    null;
  end;
end;
$$;

rollback;
select 'PASSOU: categorias, nomes antigos, importação e isolamento' as resultado;
