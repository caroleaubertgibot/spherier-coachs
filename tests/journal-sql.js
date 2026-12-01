const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role service_role;create role anon;create role authenticated;');
    await db.exec(fs.readFileSync('supabase/schema.sql','utf8'));
    const client=randomUUID(),id=randomUUID(),other=randomUUID();
    await db.query("insert into snapshots(client_id,blob) values($1,'{\"levels\":{\"A\":2}}');",[client]);
    await db.query("insert into notes(client_id,code,texte) values($1,'A','Note existante')",[client]);
    const beforeSnapshots=(await db.query('select * from snapshots')).rows,beforeNotes=(await db.query('select * from notes')).rows;
    const migration=fs.readFileSync('supabase/migrations/20261024_journal.sql','utf8');await db.exec(migration);await db.exec(migration);
    const add=async(clientId,entryId,date,code,text,label)=> (await db.query('select add_spherier_journal_entry($1,$2,$3,$4,$5,$6,$7) as result',[clientId,entryId,date,code,text,1,label])).rows[0].result;
    const first=await add(client,id,'2026-10-23','A',' Observation ','Compétence A');
    assert.equal(first.entry.texte,'Observation');
    assert.deepEqual(await add(client,id,'2026-10-23','A','Observation','Nouveau nom'),first,'a retry preserves the original row and date');
    assert.equal((await add(client,id,'2026-10-23','A','Autre texte','Compétence A')).conflict,true);
    await add(client,randomUUID(),'2026-10-24',null,'Réflexion générale',null);
    await add(other,id,'2026-10-23','A','Autre membre','Compétence A');
    assert.equal((await db.query('select count(*)::int as n from journal_entries where client_id=$1',[client])).rows[0].n,2);
    assert.deepEqual((await db.query('select * from snapshots')).rows,beforeSnapshots);
    assert.deepEqual((await db.query('select * from notes')).rows,beforeNotes);
    await assert.rejects(add(client,randomUUID(),'2026-10-24',null,' ',null));
    await assert.rejects(add(client,randomUUID(),'2026-10-24',null,'x'.repeat(2001),null));
    const privileges=(await db.query("select has_function_privilege('anon','add_spherier_journal_entry(uuid,uuid,date,text,text,integer,text)','execute') as anon_rpc,has_function_privilege('service_role','add_spherier_journal_entry(uuid,uuid,date,text,text,integer,text)','execute') as server_rpc,has_table_privilege('anon','journal_entries','select') as anon_read,has_table_privilege('authenticated','journal_entries','select') as authenticated_read,has_table_privilege('service_role','journal_entries','update') as direct_update")).rows[0];
    assert.deepEqual(privileges,{anon_rpc:false,server_rpc:true,anon_read:false,authenticated_read:false,direct_update:false});
    assert.equal((await db.query("select rowsecurity from pg_tables where tablename='journal_entries'")).rows[0].rowsecurity,true);
    console.log('Journal SQL : migration additive, idempotence, données existantes intactes, accès restreint (une connexion) : OK');
  }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
