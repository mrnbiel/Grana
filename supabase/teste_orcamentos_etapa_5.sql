-- Banco descartável com duas contas fictícias. Tudo é revertido.
begin;
select set_config('teste.a',(select min(id::text) from auth.users),true),
       set_config('teste.b',(select max(id::text) from auth.users),true);
set local role authenticated;
do $$
declare a uuid:=current_setting('teste.a'); b uuid:=current_setting('teste.b'); cat uuid; catb uuid;
 dados jsonb:='[{"id":81,"month":"2028-02","limit":100.05,"category":"Categoria anterior"}]';
 row_a public.orcamentos; historico uuid;
begin
 if a=b or b is null then raise exception 'São necessárias duas contas'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 insert into public.categorias(usuario_id,nome,tipo,ativa,nomes_anteriores) values(a,'Categoria atual','despesa',false,array['Categoria anterior']) returning id into cat;
 insert into public.transacoes(usuario_id,tipo,descricao,valor,data_transacao,categoria_id) values(a,'despesa','Histórico fictício',80.04,'2028-02-10',cat) returning id into historico;
 perform public.grana_importar_orcamentos(a,dados);
 perform public.grana_importar_orcamentos(a,dados);
 select * into strict row_a from public.orcamentos where categoria_id=cat and competencia='2028-02-01';
 if row_a.limite<>100.05 then raise exception 'Limite alterado'; end if;
 perform public.grana_alterar_orcamento(a,cat,'2028-02-01',120,1);
 perform public.grana_importar_orcamentos(a,dados);
 begin
  perform public.grana_alterar_orcamento(a,cat,'2028-02-01',300,1);
  raise exception 'Edição obsoleta aceita' using errcode='XX000';
 exception when raise_exception then null; end;
 begin
  perform public.grana_importar_orcamentos(a,'[{"id":83,"month":"2028-01","limit":6,"category":"Categoria atual"},{"id":84,"month":"2028-02","limit":9,"category":"Categoria anterior"}]');
  raise exception 'Conflito de competência aceito' using errcode='XX000';
 exception when raise_exception then null; end;
 if exists(select from public.orcamentos_origens where origem in ('83','84')) then raise exception 'Importação parcial'; end if;
 begin
  perform public.grana_importar_orcamentos(a,jsonb_set(dados,'{0,limit}','400'));
  raise exception 'Conflito de ID aceito' using errcode='XX000';
 exception when raise_exception then null; end;
 perform public.grana_alterar_orcamento(a,cat,'2028-03-01',70,null);
 perform public.grana_alterar_orcamento(a,cat,'2028-02-01',null,2);
 perform public.grana_importar_orcamentos(a,dados);
 perform public.grana_importar_orcamentos(a,jsonb_set(dados,'{0,id}','85'));
 if exists(select from public.orcamentos where id=row_a.id and not excluido) then raise exception 'Exclusão desfeita'; end if;
 perform public.grana_alterar_orcamento(a,cat,'2028-02-01',200,null);
 perform public.grana_importar_orcamentos(a,dados);
 if not exists(select from public.orcamentos where id=row_a.id and limite=200 and not excluido) then raise exception 'Recriação incorreta'; end if;
 if not exists(select from public.transacoes where id=historico and valor=80.04 and categoria_id=cat) then raise exception 'Lançamento modificado'; end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 if exists(select from public.orcamentos where usuario_id=a) or exists(select from public.orcamentos_origens where usuario_id=a) then raise exception 'Falha de RLS'; end if;
 update public.orcamentos set limite=999 where id=row_a.id;
 if found then raise exception 'Escrita entre contas'; end if;
 begin
  perform public.grana_alterar_orcamento(b,cat,'2028-02-01',30,null);
  raise exception 'Categoria externa aceita' using errcode='XX000';
 exception when raise_exception then null; end;
 begin
  perform public.grana_importar_orcamentos(a,dados);
  raise exception 'Conta forjada aceita' using errcode='XX000';
 exception when raise_exception then null; end;
 insert into public.categorias(usuario_id,nome,tipo) values(b,'Categoria anterior','despesa') returning id into catb;
 perform public.grana_importar_orcamentos(b,dados);
 if not exists(select from public.orcamentos where usuario_id=b and categoria_id=catb and limite=100.05) then raise exception 'Conta B sem limite próprio'; end if;
end $$;
rollback;
