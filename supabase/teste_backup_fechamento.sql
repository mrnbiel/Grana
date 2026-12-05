-- Executar em laboratório na mesma conexão que RESTAURAR_COPIA_ISOLADA.sql.
begin;
do $$
declare a uuid:=gen_random_uuid(); cat uuid; captura jsonb; adulterado jsonb;
begin
 insert into auth.users(id) values(a);
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin
  insert into public.categorias(usuario_id,nome,tipo,ativa,nomes_anteriores)
   values(a,'Categoria fictícia','despesa',false,array['Nome antigo']) returning id into cat;
  insert into public.transacoes(usuario_id,categoria_id,origem_id,tipo,descricao,valor,data_transacao)
   values(a,cat,'tx_ficticio','despesa','Compra fictícia',13.27,'2028-03-01');
  insert into public.transacoes_origens values(a,'tx_excluido');
  insert into public.orcamentos(usuario_id,categoria_id,competencia,limite,excluido) values(a,cat,'2028-03-01',100,true);
  insert into public.credito_exclusoes values(a,true,42);
  captura:=public.grana_backup_financeiro(a);
  raise exception 'Reiniciar apenas os dados fictícios' using errcode='Z0001';
 exception when sqlstate 'Z0001' then null; end;
 adulterado:=jsonb_set(captura,'{tabelas,transacoes,0,usuario_id}',to_jsonb(gen_random_uuid()));
 begin
  perform pg_temp.grana_restaurar_copia(adulterado,a);
  raise exception 'Arquivo de outra conta aceito' using errcode='XX000';
 exception when raise_exception then null; end;
 if exists(select from public.categorias where usuario_id=a) then raise exception 'Restauração parcial'; end if;
 perform pg_temp.grana_restaurar_copia(captura,a);
 perform pg_temp.grana_restaurar_copia(captura,a);
 if public.grana_backup_financeiro(a)<>captura then raise exception 'Arquivo restaurado diverge'; end if;
 update public.orcamentos set limite=200 where usuario_id=a;
 begin
  perform pg_temp.grana_restaurar_copia(captura,a);
  raise exception 'Destino divergente sobrescrito' using errcode='XX000';
 exception when raise_exception then null; end;
 if not exists(select from public.orcamentos where usuario_id=a and limite=200) then raise exception 'Limite perdido'; end if;
end $$;
rollback;
