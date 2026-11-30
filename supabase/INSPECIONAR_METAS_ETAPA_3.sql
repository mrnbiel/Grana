-- Somente leitura. Execute no projeto de teste antes de aplicar 202611290004_metas.sql.
select table_name, column_name, data_type, udt_name, is_nullable, column_default, numeric_precision, numeric_scale
from information_schema.columns
where table_schema='public' and table_name in ('transacoes','metas','aportes_meta','categorias')
order by table_name, ordinal_position;

select conrelid::regclass as tabela, conname, pg_get_constraintdef(oid) as definicao
from pg_constraint
where conrelid in (to_regclass('public.transacoes'),to_regclass('public.metas'),
  to_regclass('public.aportes_meta'),to_regclass('public.categorias'))
order by tabela, conname;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies where schemaname='public'
  and tablename in ('transacoes','metas','aportes_meta','categorias')
order by tablename, policyname;

select tablename, indexname, indexdef from pg_indexes
where schemaname='public' and tablename in ('transacoes','metas','aportes_meta')
order by tablename, indexname;

select event_object_table, trigger_name, event_manipulation, action_timing, action_statement
from information_schema.triggers where event_object_schema='public'
  and event_object_table in ('transacoes','metas','aportes_meta')
order by event_object_table, trigger_name;

-- Pré-condição para o índice único da migração. Deve retornar zero linhas.
select meta_id, competencia, count(*) as quantidade
from public.aportes_meta group by meta_id, competencia having count(*) > 1;

-- Aportes existentes sem lançamento correspondente exigem revisão antes da migração.
select a.id, a.usuario_id, a.meta_id, a.competencia, a.valor, count(t.id) as lancamentos
from public.aportes_meta a left join public.transacoes t on t.aporte_id=a.id and t.usuario_id=a.usuario_id
group by a.id, a.usuario_id, a.meta_id, a.competencia, a.valor
having count(t.id) <> 1 or bool_or(t.valor is distinct from a.valor);
