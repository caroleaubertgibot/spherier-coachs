const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role service_role;create role anon;create role authenticated;');
    await db.exec(fs.readFileSync('supabase/schema.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20261024_journal.sql','utf8'));
    const member=randomUUID(),other=randomUUID();
    await db.query('insert into snapshots(client_id,blob) values($1,$2)',[member,JSON.stringify({levels:{A:2},selections:{current:['A']}})]);
    await db.query("insert into notes(client_id,code,texte) values($1,'A','Note existante')",[member]);
    await db.query("select add_spherier_journal_entry($1,$2,'2026-10-25',null,'Observation',1,null)",[member,randomUUID()]);
    const work=async()=>Promise.all(['snapshots','notes','journal_entries'].map(async table=>(await db.query(`select * from ${table}`)).rows));
    const before=await work(),migration=fs.readFileSync('supabase/migrations/20261025_tour_completion.sql','utf8');
    await db.exec(migration);await db.exec(migration);
    const complete=async id=>(await db.query('select complete_spherier_tour($1) as result',[id])).rows[0].result;
    const first=await complete(member);assert(first.completed_at);
    assert.deepEqual(await complete(member),first);
    await complete(other);await db.exec(migration);assert.deepEqual(await complete(member),first);
    assert.equal((await db.query('select count(*)::int as n from tour_completions')).rows[0].n,2);
    assert.deepEqual(await work(),before,'réponses, priorités, notes et journal intacts');
    await assert.rejects(complete(null));
    const privileges=(await db.query("select has_function_privilege('anon','complete_spherier_tour(uuid)','execute') as anon_rpc,has_function_privilege('authenticated','complete_spherier_tour(uuid)','execute') as authenticated_rpc,has_function_privilege('service_role','complete_spherier_tour(uuid)','execute') as server_rpc,has_table_privilege('anon','tour_completions','select') as anon_read,has_table_privilege('authenticated','tour_completions','select') as authenticated_read,has_table_privilege('service_role','tour_completions','update') as direct_update,has_table_privilege('service_role','tour_completions','delete') as direct_delete")).rows[0];
    assert.deepEqual(privileges,{anon_rpc:false,authenticated_rpc:false,server_rpc:true,anon_read:false,authenticated_read:false,direct_update:false,direct_delete:false});
    assert.equal((await db.query("select rowsecurity from pg_tables where tablename='tour_completions'")).rows[0].rowsecurity,true);
    console.log('Visite SQL : migration additive rejouable, confirmation permanente, accès restreint, données de travail intactes (une connexion) : OK');
  }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
