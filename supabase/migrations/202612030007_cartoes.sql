begin;
-- Identificadores de interface não podem ser descartados em uma instalação já populada.
do $$ begin
 if exists(select from public.cartoes) then raise exception 'Há cartões no esquema anterior. Reconcilie os IDs antes de instalar.'; end if;
end $$;
alter table public.cartoes add column app_id bigint not null check(app_id between 1 and 9007199254740991), add column cor text check(cor ~* '^#[0-9a-f]{6}$'), add constraint cartoes_app unique(usuario_id,app_id);
alter table public.compras_cartao add column app_id bigint not null check(app_id between 1 and 9007199254740991), add column cor text check(cor ~* '^#[0-9a-f]{6}$'), add column categoria_nome text,
 add constraint compras_app unique(usuario_id,app_id);
alter table public.parcelas_cartao add column app_id bigint not null check(app_id between 1 and 9007199254740991), add column nome text, add column valor_fixo numeric(14,2) check(valor_fixo>=0), add column oculta boolean not null default false, add column dia integer check(dia between 1 and 31),
 add constraint parcelas_app unique(usuario_id,app_id);
-- Parcelamentos legados podem ter parcelas de zero centavo antes do ajuste final.
alter table public.parcelas_cartao drop constraint parcelas_cartao_valor_check,
 add check(valor >= 0);
create table public.faturas_marcadas(usuario_id uuid references auth.users(id) on delete cascade, chave text not null, primary key(usuario_id,chave));
alter table public.faturas_marcadas enable row level security;
create policy propria_fatura on public.faturas_marcadas to authenticated using(usuario_id=auth.uid()) with check(usuario_id=auth.uid());
grant select,insert,delete on public.faturas_marcadas to authenticated;
create table public.credito_exclusoes(usuario_id uuid references auth.users(id) on delete cascade, compra boolean, app_id bigint, primary key(usuario_id,compra,app_id));
alter table public.credito_exclusoes enable row level security;
create policy propria_exclusao on public.credito_exclusoes to authenticated using(usuario_id=auth.uid()) with check(usuario_id=auth.uid());
grant select,insert on public.credito_exclusoes to authenticated;
create table public.cartoes_importacoes(usuario_id uuid references auth.users(id) on delete cascade, dispositivo text, primary key(usuario_id,dispositivo));
alter table public.cartoes_importacoes enable row level security;
create policy propria_importacao on public.cartoes_importacoes to authenticated using(usuario_id=auth.uid()) with check(usuario_id=auth.uid());
grant select,insert on public.cartoes_importacoes to authenticated;

create function public.grana_gravar_cartao(conta uuid, cartao jsonb, editar boolean default false) returns void
language plpgsql security invoker set search_path='' as $$
begin
 if conta is distinct from auth.uid() or conta is null then raise exception 'Sessão inválida'; end if;
 if editar then
  update public.cartoes set nome=cartao->>'name',limite=(cartao->>'limit')::numeric,dia_fechamento=(cartao->>'close')::int,
   dia_vencimento=(cartao->>'due')::int,cor=cartao->>'color' where usuario_id=conta and app_id=(cartao->>'id')::bigint;
  if not found then raise exception 'Cartão ausente'; end if;
 else
  insert into public.cartoes(usuario_id,app_id,nome,limite,dia_fechamento,dia_vencimento,cor)
   values(conta,(cartao->>'id')::bigint,cartao->>'name',(cartao->>'limit')::numeric,(cartao->>'close')::int,(cartao->>'due')::int,cartao->>'color');
 end if;
end $$;

create function public.grana_gravar_compra(conta uuid, compra jsonb, parcelas jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare cart uuid; compra_uuid uuid; parcela uuid; item jsonb; n int:=0; soma numeric:=0;
 total numeric:=(compra->>'amount')::numeric; partes int:=(compra->>'parts')::int; mes date; valor numeric; categoria uuid;
begin
 if conta is distinct from auth.uid() or conta is null then raise exception 'Sessão inválida'; end if;
 if partes not between 1 and 48 or jsonb_array_length(parcelas) is distinct from partes then raise exception 'Número de parcelas inválido'; end if;
 select id into strict cart from public.cartoes where usuario_id=conta and app_id=(compra->>'cardId')::bigint for key share;
 select id into categoria from public.categorias where usuario_id=conta and tipo='despesa' and nome=compra->>'category';
 insert into public.compras_cartao(usuario_id,app_id,cartao_id,categoria_id,descricao,valor_total,data_compra,numero_parcelas,primeira_fatura,cor,categoria_nome)
 values(conta,(compra->>'id')::bigint,cart,categoria,compra->>'desc',total,(compra->>'date')::date,partes,(compra->>'firstMonth'||'-01')::date,compra->>'cardColor',compra->>'category') returning id into compra_uuid;
 for item in select value from jsonb_array_elements(parcelas) loop
  mes:=((compra->>'firstMonth'||'-01')::date+make_interval(months=>n))::date;
  valor:=coalesce((item->>'invoiceAmount')::numeric,(item->>'amount')::numeric);
  if (item->>'start'||'-01')::date is distinct from mes or valor<>round(valor,2) then raise exception 'Parcela inválida'; end if;
  soma:=soma+valor; n:=n+1;
  insert into public.parcelas_cartao(usuario_id,compra_id,app_id,numero,competencia,valor,nome,dia,valor_fixo)
  values(conta,compra_uuid,(item->>'id')::bigint,n,mes,valor,item->>'name',(item->>'due')::int,(item->>'amount')::numeric) returning id into parcela;
  if exists(select from public.transacoes where usuario_id=conta and metadados->>'fixedId'=item->>'id' and
    (tipo<>'despesa' or date_trunc('month',data_transacao)::date<>mes or origem<>'manual')) then raise exception 'Pagamento legado divergente'; end if;
  update public.transacoes t set origem='cartao',parcela_id=parcela where t.usuario_id=conta and t.metadados->>'fixedId'=item->>'id';
  if found then update public.parcelas_cartao set paga=true where id=parcela;
  elsif coalesce((item->'paid'->>to_char(mes,'YYYY-MM'))::boolean,false) then raise exception 'Parcela paga sem lançamento'; end if;
 end loop;
 if soma is distinct from total then raise exception 'Total das parcelas divergente'; end if;
end $$;

create function public.grana_importar_cartoes(conta uuid, dispositivo text, cartoes jsonb, compras jsonb, faturas jsonb default '[]') returns void
language plpgsql security invoker set search_path='' as $$
declare item jsonb;
begin
 if conta is distinct from auth.uid() or conta is null then raise exception 'Sessão inválida'; end if;
 insert into public.cartoes_importacoes values(conta,dispositivo) on conflict do nothing;
 if not found then return; end if;
 insert into public.faturas_marcadas select conta,value from jsonb_array_elements_text(faturas) on conflict do nothing;
 for item in select value from jsonb_array_elements(cartoes) loop if not exists(select from public.credito_exclusoes e where e.usuario_id=conta and not e.compra and e.app_id=(item->>'id')::bigint) then
   if not exists(select from public.cartoes where usuario_id=conta and app_id=(item->>'id')::bigint
     and nome=item->>'name' and limite=(item->>'limit')::numeric and dia_fechamento=(item->>'close')::int
     and dia_vencimento=(item->>'due')::int and cor is not distinct from (item->>'color')) then
    perform public.grana_gravar_cartao(conta,item);
   end if;
  end if; end loop;
 for item in select value from jsonb_array_elements(compras) loop if not exists(select from public.credito_exclusoes e where e.usuario_id=conta and e.compra and e.app_id=(item->>'id')::bigint) then
   if not exists(select from public.compras_cartao c join public.cartoes t on t.id=c.cartao_id
     where c.usuario_id=conta and c.app_id=(item->>'id')::bigint and t.app_id=(item->>'cardId')::bigint
     and c.valor_total=(item->>'amount')::numeric and c.descricao=item->>'desc' and c.data_compra=(item->>'date')::date
     and c.primeira_fatura=(item->>'firstMonth'||'-01')::date and c.categoria_nome=item->>'category'
     and (select jsonb_agg(p.app_id order by p.numero) from public.parcelas_cartao p where p.compra_id=c.id)
       =(select jsonb_agg(v->'id' order by n) from jsonb_array_elements(item->'parcelas') with ordinality as f(v,n))) then
    perform public.grana_gravar_compra(conta,item,item->'parcelas');
   end if;
  end if; end loop;
end $$;

create function public.grana_pagar_parcela(conta uuid, alvo uuid, confirmar boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare p public.parcelas_cartao; c public.compras_cartao; venc date;
begin
 if conta is distinct from auth.uid() or conta is null then raise exception 'Sessão inválida'; end if;
 select * into strict p from public.parcelas_cartao where id=alvo and usuario_id=conta for update;
 if confirmar then
  select * into strict c from public.compras_cartao where id=p.compra_id and usuario_id=conta;
  venc:=least((p.competencia+interval '1 month - 1 day')::date,p.competencia+p.dia-1);
  if not exists(select from public.transacoes where parcela_id=alvo and usuario_id=conta) then
   insert into public.transacoes(usuario_id,origem_id,categoria_id,tipo,descricao,valor,data_transacao,origem,parcela_id,metadados)
   values(conta,'tx_'||gen_random_uuid(),c.categoria_id,'despesa',p.nome,coalesce(p.valor_fixo,p.valor),venc,'cartao',alvo,jsonb_build_object('fixedId',p.app_id,'categoria_nome',c.categoria_nome,'kind','fixo'));
  end if;
 else delete from public.transacoes where usuario_id=conta and parcela_id=alvo;
 end if;
 update public.parcelas_cartao set paga=confirmar,paga_em=case when confirmar then coalesce(paga_em,now()) end where id=alvo;
end $$;

create function public.grana_excluir_credito(conta uuid, alvo bigint, compra boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare chave uuid;
begin
 if conta is distinct from auth.uid() or conta is null then raise exception 'Sessão inválida'; end if;
 insert into public.credito_exclusoes values(conta,compra,alvo) on conflict do nothing;
 if compra then
  select id into chave from public.compras_cartao where app_id=alvo and usuario_id=conta for update;
  perform id from public.parcelas_cartao where compra_id=chave for update;
  delete from public.transacoes where usuario_id=conta and parcela_id in(select id from public.parcelas_cartao where compra_id=chave);
  delete from public.compras_cartao where id=chave and usuario_id=conta;
 else
  select id into chave from public.cartoes where app_id=alvo and usuario_id=conta for update;
  if exists(select from public.compras_cartao where cartao_id=chave) then raise exception 'Cartão com compras'; end if;
  delete from public.cartoes where id=chave and usuario_id=conta;
 end if;
end $$;

do $$ declare f regprocedure; begin
 foreach f in array array['public.grana_gravar_cartao(uuid,jsonb,boolean)'::regprocedure,'public.grana_gravar_compra(uuid,jsonb,jsonb)'::regprocedure,'public.grana_importar_cartoes(uuid,text,jsonb,jsonb,jsonb)'::regprocedure,'public.grana_pagar_parcela(uuid,uuid,boolean)'::regprocedure,'public.grana_excluir_credito(uuid,bigint,boolean)'::regprocedure] loop
 execute format('revoke all on function %s from public,anon',f);
 execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;
create function public.grana_ler_credito(conta uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('paidInvoices',coalesce((select jsonb_agg(chave order by chave) from public.faturas_marcadas where usuario_id=conta),'[]'), 'cards',coalesce((select jsonb_agg(to_jsonb(c) order by criado_em,id) from public.cartoes c where usuario_id=conta),'[]'),
 'purchases',coalesce((select jsonb_agg(to_jsonb(c) order by criado_em,id) from public.compras_cartao c where usuario_id=conta),'[]'),
 'installments',coalesce((select jsonb_agg(to_jsonb(p) order by compra_id,numero) from public.parcelas_cartao p where usuario_id=conta),'[]'))
 where conta=auth.uid()
$$;
revoke all on function public.grana_ler_credito(uuid) from public,anon;
grant execute on function public.grana_ler_credito(uuid) to authenticated;
commit;
