begin;

create function public.grana_editar_lancamento_aporte(
  conta uuid, aporte uuid, valor_novo numeric, data_nova date,
  descricao_nova text, categoria_nova uuid, observacao_nova text,
  valor_anterior numeric, versao timestamptz
) returns void language plpgsql security definer set search_path = '' as $$
declare meta_atual public.metas%rowtype; item public.aportes_meta%rowtype; lancamento public.transacoes%rowtype;
begin
  if conta is null or conta is distinct from auth.uid() then
    raise exception 'Sessão inválida' using errcode='28000';
  end if;
  select m.* into strict meta_atual from public.metas m
    join public.aportes_meta a on a.meta_id=m.id and a.usuario_id=m.usuario_id
    where a.id=aporte and a.usuario_id=conta for update of m;
  select * into strict item from public.aportes_meta where id=aporte and usuario_id=conta for update;
  select * into strict lancamento from public.transacoes where aporte_id=aporte and usuario_id=conta for update;
  if lancamento.valor is distinct from valor_anterior or lancamento.atualizado_em is distinct from versao then
    raise exception 'O lançamento mudou em outra sessão. Recarregue antes de editar.' using errcode='40001';
  end if;
  if valor_novo is null or valor_novo <= 0 or valor_novo > 999999999999.99
     or valor_novo <> round(valor_novo,2) or data_nova is null
     or data_nova < item.competencia or data_nova >= (item.competencia + interval '1 month')::date
     or nullif(btrim(descricao_nova),'') is null then
    raise exception 'Confira valor, descrição e data dentro do mês do aporte' using errcode='22023';
  end if;
  if not exists(select 1 from public.categorias where id=categoria_nova and usuario_id=conta and tipo='despesa') then
    raise exception 'Categoria inválida' using errcode='22023';
  end if;
  update public.aportes_meta set valor=valor_novo, data_aporte=data_nova,
    observacao=observacao_nova, atualizado_em=now() where id=aporte and usuario_id=conta;
  update public.transacoes set valor=valor_novo, data_transacao=data_nova,
    descricao=btrim(descricao_nova), categoria_id=categoria_nova,
    observacao=observacao_nova, atualizado_em=now()
    where id=lancamento.id and usuario_id=conta;
end; $$;

revoke all on function public.grana_editar_lancamento_aporte(uuid,uuid,numeric,date,text,uuid,text,numeric,timestamptz)
  from public, anon;
grant execute on function public.grana_editar_lancamento_aporte(uuid,uuid,numeric,date,text,uuid,text,numeric,timestamptz)
  to authenticated;

commit;
