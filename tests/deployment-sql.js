// Full upgrade rehearsal from the exact production-era schema, with synthetic data.
// PGlite uses one connection; remote concurrent transactions remain a release gate.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {composerEtat}=require('../snapshot-v2');
const Followup=require('../public/spherier-followup-state');
const reference=JSON.parse(fs.readFileSync('design/2026-10-23-couleurs/reference.json','utf8'));
const baseline='a335e91e5db5dfdab2f0620aa4aed9ef6849997a';
const migrations=fs.readdirSync('supabase/migrations').filter(file=>file.endsWith('.sql')).sort();
const fingerprintSQL=fs.readFileSync('supabase/checks/data-fingerprint.sql','utf8');
const fingerprint=async db=>(await db.exec(fingerprintSQL)).find(result=>result.rows?.[0]?.table_name)?.rows;
(async()=>{
  const db=new PGlite();let restored;
  try{
    await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
    await db.exec(execFileSync('git',['show',`${baseline}:supabase/schema.sql`],{encoding:'utf8'}));
    await db.exec('grant all on snapshots,notes to service_role;');
    const codes=reference.competencies.map(c=>c.id),members=Array.from({length:7},()=>randomUUID());
    const allLevels=Object.fromEntries(codes.map((code,i)=>[code,i%3+1]));
    const samples=[
      {referential_version:1,levels:{[codes[0]]:1},selections:{current:[],later:[]}},
      {referential_version:1,levels:allLevels,selections:{current:codes.slice(0,3),later:codes.slice(3,10)}},
      {referential_version:1,levels:{[codes[0]]:2},selections:{current:[codes[0]],later:[codes[1]]},priorites:{themes:{[reference.competencies[0].theme]:codes.slice(0,2)},dimensions:{},classement:codes.slice(0,5)},audit:{passees:[codes[2]],derniere:{dimensionId:reference.dimensions[0].id,themeId:reference.themes[0].id,code:codes[2]}}},
      {referential_version:1,levels:allLevels,selections:{current:[],later:[codes[3]]},priorites:{themes:{},dimensions:{},classement:[]}},
      {referential_version:1,levels:{[codes[0]]:3,RETIRED:2},selections:{current:[codes[0]],later:['RETIRED']},historical_field:{text:'Champ ancien à conserver tel quel'}},
      {referential_version:0,levels:{OLD:2},selections:{current:[],later:[]}},
    ];
    for(let i=0;i<samples.length;i++){
      await db.query('insert into snapshots(id,client_id,cree_le,libelle,blob) values($1,$2,$3,$4,$5)',[randomUUID(),members[i],'2026-09-14T09:00:00Z','Ancien bilan '+i,JSON.stringify(samples[i])]);
      for(const [j,text] of ['Une note existante\navec ses accents : éàç.','', 'x'.repeat(4000)].entries())await db.query('insert into notes(id,client_id,code,texte,cree_le,maj_le) values($1,$2,$3,$4,$5,$6)',[randomUUID(),members[i],codes[j],text,'2026-09-01T08:00:00Z','2026-09-14T09:05:00Z']);
    }
    const beforeSnapshots=(await db.query('select * from snapshots order by id')).rows;
    const beforeNotes=(await db.query('select * from notes order by id')).rows;
    const beforeFingerprint=await fingerprint(db);assert.equal(beforeFingerprint.length,2);
    const backup=await db.dumpDataDir();
    const apply=async target=>{for(const file of migrations)await target.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));};
    await apply(db);await apply(db);
    assert.deepEqual(await fingerprint(db),beforeFingerprint);
    assert.deepEqual((await db.query('select * from snapshots order by id')).rows,beforeSnapshots);
    assert.deepEqual((await db.query('select * from notes order by id')).rows.map(({revision,...row})=>row),beforeNotes);
    assert((await db.query('select revision from notes')).rows.every(row=>row.revision===1));
    for(const table of ['journal_entries','tour_completions'])assert.equal((await db.query(`select count(*)::int as n from ${table}`)).rows[0].n,0);
    for(const old of beforeSnapshots.filter(row=>row.blob.referential_version===reference.version)){
      const state=composerEtat({referentiel:reference,snapshot:old}),view=Followup.project({...state,notes:{}},reference);
      for(const [code,level] of Object.entries(old.blob.levels))if(codes.includes(code))assert.equal(view.state.levels[code],level);
      const original=new Set([...(old.blob.selections?.current||[]),...(old.blob.selections?.later||[]),...(old.blob.priorites?.classement||[])]);
      const carried=new Set([...view.state.priorities.current,...view.state.priorities.later,...view.unavailableCodes]);
      for(const code of original)assert(carried.has(code),`priorité ancienne conservée : ${code}`);
    }
    // Rehearse restore into another isolated database, then reapply the upgrade.
    restored=new PGlite({loadDataDir:backup});
    assert.deepEqual(await fingerprint(restored),beforeFingerprint);
    await apply(restored);assert.deepEqual(await fingerprint(restored),beforeFingerprint);
    await restored.exec(fs.readFileSync('supabase/checks/deployment-readiness.sql','utf8'));
    // The actual legacy server wrote directly with service_role. Block those
    // writes even if an old function instance is still alive after deployment.
    await db.exec('set role service_role');
    await assert.rejects(db.query("insert into snapshots(client_id,blob) values($1,'{}')",[members[0]]),/permission denied/i);
    await assert.rejects(db.query("update notes set texte='Ancien serveur' where client_id=$1",[members[0]]),/permission denied/i);
    await assert.rejects(db.query('delete from notes where client_id=$1',[members[0]]),/permission denied/i);
    const saved=(await db.query('select save_spherier_note_v2($1,$2,$3,$4) as result',[members[0],codes[0],'Nouvelle sauvegarde',1])).rows[0].result.note;
    assert.equal(saved.texte,'Nouvelle sauvegarde');assert.equal(saved.revision,2);
    const previous=beforeSnapshots.find(row=>row.client_id===members[0]);
    const next=(await db.query('select save_spherier_snapshot($1,$2,$3,$4) as result',[members[0],previous.id,'Après bascule',JSON.stringify({...previous.blob,kind:'autosave'})])).rows[0].result;
    assert(next.snapshot);assert.equal(next.snapshot.client_id,members[0]);
    const stale=(await db.query('select save_spherier_snapshot($1,$2,$3,$4) as result',[members[0],previous.id,'Concurrent',JSON.stringify({...previous.blob,kind:'autosave'})])).rows[0].result;
    assert.equal(stale.conflict,true);
    await db.exec('reset role');
    console.log(`Bascule SQL : ${migrations.length} migrations appliquées deux fois, ${beforeSnapshots.length} snapshots et ${beforeNotes.length} notes intacts, priorités conservées, restauration locale, ancien serveur bloqué et nouvelles écritures acceptées : OK`);
  }finally{await restored?.close();await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
