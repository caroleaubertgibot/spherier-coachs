const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role service_role;create role anon;create role authenticated;');
    await db.exec(fs.readFileSync('supabase/schema.sql','utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/20260925_progression.sql','utf8'));
    const client=randomUUID(),other=randomUUID();
    await db.query("insert into snapshots(client_id,blob) values($1,'{\"referential_version\":1,\"levels\":{\"A\":2}}')",[client]);
    await db.query("insert into notes(client_id,code,texte) values($1,'A','Ma note')",[client]);
    const old=(await db.query('select * from snapshots')).rows,notes=(await db.query('select * from notes')).rows;
    const migration=fs.readFileSync('supabase/migrations/20261024_bilans.sql','utf8');await db.exec(migration);await db.exec(migration);
    assert.deepEqual((await db.query('select * from snapshots')).rows,old);
    const save=async(who,base,blob)=>(await db.query('select save_spherier_snapshot($1,$2,$3,$4) as result',[who,base,'Bilan',JSON.stringify(blob)])).rows[0].result;
    const blob={referential_version:1,kind:'checkpoint',checkpoint:{id:randomUUID(),observation:'Je laisse du silence.',competencies:[{code:'A',name:'Écouter'}]},levels:{A:2},audit:{maj:'2026-10-23'}};
    const first=await save(client,old[0].id,blob);assert.ok(first.snapshot?.id);
    const newer=await save(client,first.snapshot.id,{referential_version:1,kind:'autosave',levels:{A:3}});assert.ok(newer.snapshot);
    const retry=structuredClone(blob);retry.audit.maj='2026-10-24';retry.checkpoint.competencies[0].name='Écoute';
    assert.deepEqual(await save(client,old[0].id,retry),first,'replay succeeds even after another autosave');
    assert.equal((await db.query('select count(*)::int as n from snapshots where client_id=$1',[client])).rows[0].n,3);
    assert.equal((await save(client,old[0].id,{...blob,levels:{A:3}})).reused,true,'same request cannot change the saved checkpoint');
    const next={...blob,checkpoint:{...blob.checkpoint,id:randomUUID()}};
    assert.equal((await save(client,old[0].id,next)).conflict,true,'stale checkpoint is rejected');
    assert.ok((await save(other,null,blob)).snapshot,'idempotency keys are scoped to a member');
    assert.deepEqual((await db.query('select * from notes')).rows,notes);
    const privileges=(await db.query("select has_function_privilege('anon','save_spherier_snapshot(uuid,uuid,text,jsonb)','execute') as anon,has_function_privilege('service_role','save_spherier_snapshot(uuid,uuid,text,jsonb)','execute') as server")).rows[0];assert.deepEqual(privileges,{anon:false,server:true});
    console.log('Bilans SQL : migration additive, rejouabilité, conflit atomique, isolation et historique conservé : OK (une connexion)');
  }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
