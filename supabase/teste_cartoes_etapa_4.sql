-- Somente laboratório descartável com pelo menos duas contas fictícias.
begin;
select set_config('teste.a',(select min(id::text) from auth.users),true),
       set_config('teste.b',(select max(id::text) from auth.users),true);
set local role authenticated;
do $$
declare a uuid:=current_setting('teste.a'); b uuid:=current_setting('teste.b'); parcela uuid; tx uuid; d jsonb;
 cards jsonb:='[{"id":11,"name":"Fictício","limit":100,"close":20,"due":31}]';
 purchases jsonb:='[{"id":22,"cardId":11,"desc":"Compra fictícia","amount":10.01,"date":"2028-01-22","firstMonth":"2028-02","parts":2,"category":"Outros","parcelas":[{"id":33,"due":31,"start":"2028-02","name":"Parcela 1","amount":5},{"id":34,"due":31,"start":"2028-03","name":"Parcela 2","amount":5.01}]}]';
begin
 if a=b or b is null then raise exception 'Duas contas necessárias'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 insert into public.transacoes(usuario_id,tipo,descricao,valor,data_transacao,metadados) values(a,'despesa','Histórico fictício',5,'2028-02-29','{"fixedId":33}') returning id into tx;
 perform public.grana_importar_cartoes(a,'teste',cards,purchases);
 perform public.grana_importar_cartoes(a,'teste',cards,purchases);
 perform public.grana_importar_cartoes(a,'segunda-copia',cards,purchases);
 select parcela_id into strict parcela from public.transacoes where id=tx and origem='cartao';
 perform public.grana_pagar_parcela(a,parcela,true);
 if (select count(*) from public.transacoes where parcela_id=parcela)<>1 then raise exception 'Duplicou pagamento'; end if;
 perform public.grana_pagar_parcela(a,parcela,false);
 perform public.grana_pagar_parcela(a,parcela,true);
 if not exists(select from public.transacoes where parcela_id=parcela and valor=5 and data_transacao='2028-02-29') then raise exception 'Vencimento ou valor incorreto'; end if;
 d:=public.grana_ler_credito(a);
 if jsonb_array_length(d->'installments')<>2 or (select sum(valor) from public.parcelas_cartao)<>10.01 then raise exception 'Rateio inválido'; end if;
 begin
  perform public.grana_excluir_credito(a,11,false);
  raise exception 'Exclusão indevida' using errcode='XX000';
 exception when raise_exception then null; end;
 begin
  perform public.grana_gravar_compra(a,(purchases->0)||'{"id":23}', (purchases->0->'parcelas')||'[]');
  raise exception 'IDs duplicados aceitos' using errcode='XX000';
 exception when unique_violation then null; end;
 begin
  perform public.grana_gravar_compra(a,(purchases->0)||'{"id":24,"amount":12}',
   jsonb_build_array((purchases->0->'parcelas'->0)||'{"id":80}',(purchases->0->'parcelas'->1)||'{"id":81}'));
  raise exception 'Soma divergente aceita' using errcode='XX000';
 exception when raise_exception then null; end;
 if exists(select from public.parcelas_cartao where app_id in (80,81)) then raise exception 'Parcelas parciais'; end if;
 if (select count(*) from public.compras_cartao)<>1 then raise exception 'Compra parcial'; end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 if exists(select from public.parcelas_cartao where id=parcela) then raise exception 'Leitura entre contas'; end if;
 begin
  perform public.grana_pagar_parcela(b,parcela,false);
  raise exception 'Alteração entre contas' using errcode='XX000';
 exception when no_data_found then null; end;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.grana_excluir_credito(a,22,true);
 perform public.grana_excluir_credito(a,11,false);
 perform public.grana_importar_cartoes(a,'teste',cards,purchases);
 perform public.grana_importar_cartoes(a,'outro-dispositivo',cards,purchases);
 if exists(select from public.transacoes where usuario_id=a) or exists(select from public.cartoes where app_id=11) then raise exception 'Exclusão ou reimportação incorreta'; end if;
end $$;
rollback;
