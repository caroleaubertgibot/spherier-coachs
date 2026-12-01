'use strict';

// Owner/grantor identities and platform roles are inventoried separately:
// pg_restore --no-owner deliberately restores application objects as postgres.
// All application definitions and settings below must survive unchanged.
const QUERIES = Object.freeze({
  schemas: "select nspname from pg_namespace where nspname in ('public','spherier_members')",
  tables: "select n.nspname as schema,c.relname as name,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','spherier_members') and c.relkind in ('r','p','v','m','S','f')",
  columns: "select table_schema,table_name,column_name,ordinal_position,data_type,udt_schema,udt_name,character_maximum_length,numeric_precision,numeric_scale,datetime_precision,collation_schema,collation_name,is_nullable,column_default,is_identity,identity_generation,identity_start,identity_increment,identity_minimum,identity_maximum,identity_cycle,is_generated,generation_expression from information_schema.columns where table_schema in ('public','spherier_members')",
  constraints: "select n.nspname as schema,c.relname as name,k.conname,pg_get_constraintdef(k.oid,true) as definition from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','spherier_members')",
  indexes: "select schemaname,tablename,indexname,indexdef from pg_indexes where schemaname in ('public','spherier_members')",
  functions: "select n.nspname as schema,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,pg_get_functiondef(p.oid) as definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','spherier_members') and p.prokind in ('f','p')",
  triggers: "select n.nspname as schema,c.relname as name,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true) as definition from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','spherier_members')",
  policies: "select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname in ('public','spherier_members')",
  views: "select n.nspname as schema,c.relname as name,c.relkind,pg_get_viewdef(c.oid,true) as definition from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','spherier_members') and c.relkind in ('v','m')",
  sequences: "select schemaname,sequencename,data_type,start_value,min_value,max_value,increment_by,cycle,cache_size from pg_sequences where schemaname in ('public','spherier_members')",
  partitions: "select n.nspname as schema,c.relname as name,pn.nspname as parent_schema,p.relname as parent_name,pg_get_expr(c.relpartbound,c.oid,true) as bounds from pg_inherits i join pg_class c on c.oid=i.inhrelid join pg_namespace n on n.oid=c.relnamespace join pg_class p on p.oid=i.inhparent join pg_namespace pn on pn.oid=p.relnamespace where n.nspname in ('public','spherier_members')",
  partitionKeys: "select n.nspname as schema,c.relname as name,pg_get_partkeydef(c.oid) as definition from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','spherier_members') and c.relkind='p'",
  types: "select n.nspname as schema,t.typname,t.typtype,format_type(t.typbasetype,t.typtypmod) as base_type,t.typnotnull,t.typdefault,(select jsonb_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid=t.oid) as labels,(select jsonb_agg(jsonb_build_object('name',k.conname,'definition',pg_get_constraintdef(k.oid,true)) order by k.conname collate \"C\") from pg_constraint k where k.contypid=t.oid) as constraints from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname in ('public','spherier_members') and t.typtype in ('e','d')",
});

const SCHEMA_SQL = 'select jsonb_build_object(' + Object.entries(QUERIES).map(([key, sql]) =>
  "'" + key + "',(select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text collate \"C\"),'[]'::jsonb) from (" + sql + ') x)').join(',') + ') as inventory';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;

function canonicalSchema(schema) {
  if (!schema || Object.keys(schema).sort().join(',') !== Object.keys(QUERIES).sort().join(',') ||
    Object.values(schema).some(rows => !Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))) {
    throw Object.assign(new Error('invalid_schema_inventory'), { safeCode: 'invalid_schema_inventory' });
  }
  return Object.fromEntries(Object.keys(schema).sort().map(category => [category, schema[category].map(value => {
    const row = stable(value);
    // Both are sets of settings/roles, unlike an enum's ordered labels or a
    // function definition. Their catalog order can depend on local role OIDs.
    if (category === 'policies' && Array.isArray(row.roles)) row.roles = [...row.roles].sort();
    if (category === 'tables' && Array.isArray(row.reloptions)) row.reloptions = [...row.reloptions].sort();
    return row;
  }).sort((left, right) => {
    const a = JSON.stringify(left), b = JSON.stringify(right); return a < b ? -1 : a > b ? 1 : 0;
  })]));
}

function sameSchema(left, right) { return JSON.stringify(canonicalSchema(left)) === JSON.stringify(canonicalSchema(right)); }

module.exports = { QUERIES, SCHEMA_SQL, canonicalSchema, sameSchema };
