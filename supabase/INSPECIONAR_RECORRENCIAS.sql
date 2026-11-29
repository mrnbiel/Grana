-- Consultas somente leitura. Execute cada SELECT separadamente e compartilhe o resultado.
select table_name, column_name, data_type, udt_name, is_nullable, column_default,
       numeric_precision, numeric_scale
from information_schema.columns
where table_schema = 'public' and table_name in ('recorrencias', 'recorrencia_meses')
order by table_name, ordinal_position;

select conrelid::regclass as tabela, conname, pg_get_constraintdef(oid) as definicao
from pg_constraint
where conrelid in (to_regclass('public.recorrencias'), to_regclass('public.recorrencia_meses'))
order by tabela, conname;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename in ('recorrencias', 'recorrencia_meses')
order by tablename, policyname;

select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename in ('recorrencias', 'recorrencia_meses')
order by tablename, indexname;

select event_object_table, trigger_name, event_manipulation, action_timing, action_statement
from information_schema.triggers
where event_object_schema = 'public'
  and event_object_table in ('recorrencias', 'recorrencia_meses')
order by event_object_table, trigger_name, event_manipulation;
