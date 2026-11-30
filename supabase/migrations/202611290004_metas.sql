begin;

-- As duas tabelas já existem no schema inspecionado. Preserve status, data_aporte e FKs.
alter table public.metas add column legado_id text;
alter table public.metas add column descricao text;
alter table public.metas add column atualizado_em timestamptz not null default now();
alter table public.aportes_meta add column observacao text;
alter table public.aportes_meta add column atualizado_em timestamptz not null default now();
create unique index metas_usuario_legado_uidx on public.metas(usuario_id, legado_id)
  where legado_id is not null;
create unique index aportes_meta_mes_uidx on public.aportes_meta(meta_id, competencia);
create table public.metas_excluidas (
  usuario_id uuid not null references auth.users(id) on delete cascade,
  legado_id text not null,
  excluido_em timestamptz not null default now(),
  primary key (usuario_id, legado_id)
);
alter table public.metas_excluidas enable row level security;
alter table public.metas_excluidas force row level security;
revoke all on public.metas_excluidas from public, anon;
grant select, insert on public.metas_excluidas to authenticated;
create policy metas_excluidas_select on public.metas_excluidas for select to authenticated using (usuario_id=(select auth.uid()));
create policy metas_excluidas_insert on public.metas_excluidas for insert to authenticated with check (usuario_id=(select auth.uid()));
-- A FK composta e o índice único por aporte já existem.

alter table public.metas enable row level security;
alter table public.aportes_meta enable row level security;
alter table public.metas force row level security;
alter table public.aportes_meta force row level security;
revoke all on public.metas, public.aportes_meta from public, anon, authenticated;
grant select on public.metas to authenticated;
grant select on public.aportes_meta to authenticated;
-- As políticas SELECT/INSERT/UPDATE/DELETE existentes foram verificadas nos CSVs.
-- A escrita de metas e aportes fica restrita às RPCs atômicas abaixo.

create function public.grana_importar_metas(conta uuid, registros jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare item record; aporte record; alvo public.metas%rowtype; vinculo public.aportes_meta%rowtype; lancamento uuid; quantidade integer; inseridas integer := 0;
begin
  if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida' using errcode='28000'; end if;
  if jsonb_typeof(registros) is distinct from 'array' then raise exception 'Dados inválidos'; end if;
  for item in select * from jsonb_to_recordset(registros) as x(legado_id text,nome text,descricao text,valor_alvo numeric,valor_inicial numeric,prazo date,aportes jsonb) order by legado_id loop
    if nullif(item.legado_id,'') is null then raise exception 'Identificador inválido'; end if;
    if exists(select 1 from public.metas_excluidas where usuario_id=conta and legado_id=item.legado_id) then
      raise exception 'Meta excluída não pode ser restaurada pelo backup antigo: %', item.legado_id using errcode='40001';
    end if;
    if exists(select 1 from public.metas where usuario_id=conta and legado_id is null and lower(btrim(nome))=lower(btrim(item.nome))) then
      raise exception 'Meta remota com mesmo nome exige revisão antes da importação: %', item.nome using errcode='40001';
    end if;
    insert into public.metas(usuario_id,legado_id,nome,descricao,valor_alvo,valor_inicial,prazo)
      values(conta,item.legado_id,item.nome,item.descricao,item.valor_alvo,item.valor_inicial,item.prazo)
      on conflict do nothing;
    select * into strict alvo from public.metas where usuario_id=conta and legado_id=item.legado_id for update;
    if alvo.status='cancelada' then raise exception 'Meta cancelada não pode receber importação' using errcode='40001'; end if;
    if alvo.nome is distinct from item.nome or alvo.valor_alvo is distinct from item.valor_alvo or alvo.valor_inicial is distinct from item.valor_inicial or alvo.prazo is distinct from item.prazo then
      raise exception 'Meta local diverge da versão remota: %', item.legado_id using errcode='40001';
    end if;
    for aporte in select * from jsonb_to_recordset(coalesce(item.aportes,'[]'::jsonb)) as x(competencia date,valor numeric) loop
      if aporte.valor > 0 then
        insert into public.aportes_meta(usuario_id,meta_id,competencia,valor,data_aporte)
          values(conta,alvo.id,aporte.competencia,aporte.valor,aporte.competencia) on conflict (meta_id,competencia) do nothing;
        select * into strict vinculo from public.aportes_meta where usuario_id=conta and meta_id=alvo.id and competencia=aporte.competencia for update;
        if not exists(select 1 from public.aportes_meta a where a.usuario_id=conta and a.meta_id=alvo.id and a.competencia=aporte.competencia and a.valor=aporte.valor) then
          raise exception 'Aporte local diverge da versão remota' using errcode='40001';
        end if;
        if not exists(select 1 from public.transacoes where usuario_id=conta and aporte_id=vinculo.id) then
          select count(*), (array_agg(id))[1] into quantidade,lancamento from public.transacoes
            where usuario_id=conta and tipo='despesa' and valor=aporte.valor
              and data_transacao >= aporte.competencia and data_transacao < (aporte.competencia + interval '1 month')::date
              and metadados->>'goalId'=item.legado_id
              and metadados->>'goalContributionMonth'=to_char(aporte.competencia,'YYYY-MM');
          if quantidade <> 1 then raise exception 'Histórico de aporte sem lançamento único: %', item.legado_id using errcode='40001'; end if;
          update public.transacoes set aporte_id=vinculo.id, origem='meta', atualizado_em=now()
            where usuario_id=conta and id=lancamento and aporte_id is null;
          if not found then raise exception 'Lançamento de aporte mudou durante importação' using errcode='40001'; end if;
          update public.aportes_meta set data_aporte=(select data_transacao from public.transacoes where id=lancamento)
            where id=vinculo.id and usuario_id=conta;
        end if;
      end if;
    end loop;
    inseridas := inseridas + 1;
  end loop;
  return inseridas;
end; $$;

create function public.grana_atualizar_meta(conta uuid, meta uuid, nome_meta text, alvo numeric,
  guardado numeric, prazo_meta date, guardado_anterior numeric, versao timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare atual public.metas%rowtype; soma numeric;
begin
  if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida' using errcode='28000'; end if;
  select * into strict atual from public.metas where usuario_id=conta and id=meta for update;
  select coalesce(sum(valor),0) into soma from public.aportes_meta where usuario_id=conta and meta_id=meta;
  if atual.atualizado_em is distinct from versao or atual.valor_inicial + soma is distinct from guardado_anterior then
    raise exception 'A meta mudou em outra sessão. Recarregue antes de editar.' using errcode='40001';
  end if;
  if guardado < soma or guardado > 999999999999.99 or guardado <> round(guardado,2) then
    raise exception 'O valor guardado não pode ser menor que o histórico de aportes.' using errcode='22023';
  end if;
  update public.metas set nome=nome_meta, valor_alvo=alvo, valor_inicial=guardado-soma,
    prazo=prazo_meta, atualizado_em=now() where usuario_id=conta and id=meta;
end; $$;

create function public.grana_salvar_aporte(conta uuid, meta uuid, mes date, valor_aporte numeric, data_lancamento date, categoria uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare alvo public.metas%rowtype; aporte public.aportes_meta%rowtype; anterior public.transacoes%rowtype;
begin
  if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida' using errcode='28000'; end if;
  if mes is null or extract(day from mes) <> 1 or valor_aporte is null or valor_aporte < 0 or valor_aporte > 999999999999.99 or valor_aporte <> round(valor_aporte,2)
     or data_lancamento < mes or data_lancamento >= (mes + interval '1 month')::date then raise exception 'Aporte inválido'; end if;
  if not exists(select 1 from public.categorias where id=categoria and usuario_id=conta and tipo='despesa') then
    raise exception 'Categoria inválida' using errcode='22023';
  end if;
  select * into strict alvo from public.metas where id=meta and usuario_id=conta for update;
  if alvo.status='cancelada' then raise exception 'Meta cancelada não recebe aportes' using errcode='22023'; end if;
  select * into aporte from public.aportes_meta where meta_id=meta and usuario_id=conta and competencia=mes for update;
  if aporte.id is not null then
    select * into anterior from public.transacoes where usuario_id=conta and aporte_id=aporte.id;
    if valor_aporte = 0 then
      delete from public.transacoes where id=anterior.id and usuario_id=conta;
      delete from public.aportes_meta where id=aporte.id and usuario_id=conta;
      return null;
    end if;
    update public.aportes_meta set valor=valor_aporte,data_aporte=data_lancamento,atualizado_em=now() where id=aporte.id;
    update public.transacoes set valor=valor_aporte,data_transacao=data_lancamento,atualizado_em=now() where id=anterior.id and usuario_id=conta;
    return aporte.id;
  end if;
  if valor_aporte = 0 then return null; end if;
  insert into public.aportes_meta(usuario_id,meta_id,competencia,valor,data_aporte) values(conta,meta,mes,valor_aporte,data_lancamento) returning * into aporte;
  insert into public.transacoes(usuario_id,categoria_id,tipo,descricao,valor,data_transacao,origem,aporte_id,metadados)
    values(conta,categoria,'despesa','Aporte mensal - ' || alvo.nome,valor_aporte,data_lancamento,'meta',aporte.id,
      jsonb_build_object('kind','variavel','goalId',coalesce(alvo.legado_id,alvo.id::text),'goalContributionMonth',to_char(mes,'YYYY-MM')));
  return aporte.id;
end; $$;

create function public.grana_excluir_meta(conta uuid, meta uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if conta is null or conta is distinct from auth.uid() then raise exception 'Sessão inválida' using errcode='28000'; end if;
  perform 1 from public.metas where id=meta and usuario_id=conta for update;
  if not found then raise exception 'Meta não encontrada'; end if;
  insert into public.metas_excluidas(usuario_id,legado_id)
    select usuario_id,legado_id from public.metas where usuario_id=conta and id=meta on conflict do nothing;
  -- O histórico financeiro permanece; apenas o vínculo com o aporte é removido.
  update public.transacoes set aporte_id=null, origem='manual',
    metadados=metadados - 'goalId' - 'goalContributionMonth' where usuario_id=conta and aporte_id in
    (select id from public.aportes_meta where usuario_id=conta and meta_id=meta);
  delete from public.aportes_meta where usuario_id=conta and meta_id=meta;
  delete from public.metas where usuario_id=conta and id=meta;
end; $$;
revoke all on function public.grana_importar_metas(uuid,jsonb), public.grana_salvar_aporte(uuid,uuid,date,numeric,date,uuid), public.grana_excluir_meta(uuid,uuid) from public, anon;
grant execute on function public.grana_importar_metas(uuid,jsonb), public.grana_salvar_aporte(uuid,uuid,date,numeric,date,uuid), public.grana_excluir_meta(uuid,uuid) to authenticated;
revoke all on function public.grana_atualizar_meta(uuid,uuid,text,numeric,numeric,date,numeric,timestamptz) from public, anon;
grant execute on function public.grana_atualizar_meta(uuid,uuid,text,numeric,numeric,date,numeric,timestamptz) to authenticated;

create function public.grana_verificar_aporte() returns trigger
language plpgsql security definer set search_path = '' as $$
declare chave uuid; aporte public.aportes_meta%rowtype; total integer; lancamento public.transacoes%rowtype;
begin
  for chave in select distinct id from unnest(array[
    case when tg_table_name='aportes_meta' and tg_op <> 'INSERT' then old.id when tg_table_name='transacoes' and tg_op <> 'INSERT' then old.aporte_id end,
    case when tg_table_name='aportes_meta' and tg_op <> 'DELETE' then new.id when tg_table_name='transacoes' and tg_op <> 'DELETE' then new.aporte_id end
  ]) as ids(id) where id is not null loop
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
create constraint trigger grana_integridade_aporte after insert or update or delete on public.aportes_meta
  deferrable initially deferred for each row execute function public.grana_verificar_aporte();
create constraint trigger grana_integridade_transacao_aporte after insert or update or delete on public.transacoes
  deferrable initially deferred for each row execute function public.grana_verificar_aporte();
commit;
