const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {PGlite}=require('@electric-sql/pglite');
const {migrate,cancel,exportMember,fingerprint,normalize}=require('../members/migration');
const {verifyTransfer}=require('../members/verify-transfer');
const root=require('node:path').resolve(__dirname,'..');
const sql=name=>fs.readFileSync(root+'/'+name,'utf8');
(async()=>{
 const source=new PGlite(),target=new PGlite();
 const sourceIdentity={environmentId:randomUUID(),projectRef:'a'.repeat(20)},targetIdentity={environmentId:randomUUID(),projectRef:'b'.repeat(20),sourceProjectRefs:['a'.repeat(20),'c'.repeat(20)]};
 const member=randomUUID(),prospect=randomUUID(),move=randomUUID();
 const opts={source,target,sourceIdentity,targetIdentity,sourceId:member,migrationId:move};
 try{
  // A project may have a valid identity yet still be outside this import's scope.
  // Refuse it before any connection/query, including the apply-mode session lock.
  let forbiddenQueries=0;
  const untouchedDb={query:async()=>{forbiddenQueries++;throw Error('Unexpected database access');}};
  for(const apply of [false,true]){
   for(const sourceProjectRefs of [undefined,null,[],{},sourceIdentity.projectRef,[null],[sourceIdentity.projectRef,'invalid'],[sourceIdentity.projectRef,sourceIdentity.projectRef]]){
    await assert.rejects(migrate({...opts,source:untouchedDb,target:untouchedDb,targetIdentity:{...targetIdentity,sourceProjectRefs},apply}),/Liste explicite et valide/);
   }
   await assert.rejects(migrate({...opts,source:untouchedDb,target:untouchedDb,targetIdentity:{...targetIdentity,sourceProjectRefs:['z'.repeat(20)]},apply}),/Base source non autorisée/);
  }
  assert.equal(forbiddenQueries,0,'rejected sources must not access either database');
  for(const db of [source,target])await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
  await source.exec(execFileSync('git',['show','a335e91e5db5dfdab2f0620aa4aed9ef6849997a:supabase/schema.sql'],{cwd:root,encoding:'utf8'}));
  await source.exec('grant all on notes,snapshots to service_role;');
  for(const id of [member,prospect]){
   await source.query('insert into snapshots(client_id,cree_le,blob) values($1,$2,$3)',[id,'2026-09-14T10:00:00.123456Z',JSON.stringify({referential_version:1,levels:{'FON-01-01':2},custom:'historique conservé'})]);
   await source.query('insert into notes(client_id,code,texte,cree_le,maj_le) values($1,$2,$3,$4,$4)',[id,'FON-01-01','Une note\navec ses accents.','2026-09-14T10:00:00.654321Z']);
  }
  const before=await exportMember(source,member),other=await exportMember(source,prospect);
  await source.exec(sql('members/sql/source.sql'));await source.exec(sql('members/sql/source.sql'));
  await source.query("insert into spherier_handoff.identity(environment_id,project_ref,kind) values($1,$2,'legacy')",[sourceIdentity.environmentId,sourceIdentity.projectRef]);
  await target.exec(sql('supabase/schema.sql'));
  for(const file of fs.readdirSync(root+'/supabase/migrations').sort())await target.exec(sql('supabase/migrations/'+file));
  await target.exec(sql('members/sql/target.sql'));await target.exec(sql('members/sql/target.sql'));
  await target.query('insert into spherier_members.identity(environment_id,project_ref) values($1,$2)',[targetIdentity.environmentId,targetIdentity.projectRef]);
  assert.equal((await migrate(opts)).mode,'simulation');
  assert.equal((await source.query('select count(*)::int n from member_routes')).rows[0].n,0);
  await assert.rejects(migrate({...opts,apply:true,after:async phase=>{if(phase==='frozen')throw Error('Interruption');}}),/Interruption/);
  await source.exec('set role service_role');
  await assert.rejects(source.query("update notes set texte='Interdit' where client_id=$1",[member]),/migration/);
  await source.query("update notes set texte='Prospect continue' where client_id=$1",[prospect]);
  await source.exec('reset role');
  assert.deepEqual(await exportMember(source,member),before);
  await assert.rejects(migrate({...opts,apply:true,after:async phase=>{if(phase==='imported')throw Error('Interruption copie');}}),/Interruption copie/);
  assert.equal((await target.query('select status from member_access where client_id=$1',[member])).rows[0].status,'pending');
  await target.exec('set role service_role');
  await assert.rejects(target.query('select complete_spherier_tour($1)',[member]),/access unavailable/);
  await target.exec('reset role');
  await assert.rejects(migrate({...opts,apply:true,after:async phase=>{if(phase==='activated')throw Error('Interruption activation');}}),/Interruption activation/);
  await target.exec('set role service_role');
  await target.query('select save_spherier_note_v2($1,$2,$3,$4)',[member,'FON-01-01','Travail après activation',1]);
  await target.exec('reset role');
  assert.equal((await migrate({...opts,apply:true})).status,'migrated');
  assert.equal((await exportMember(target,member)).notes[0].texte,'Travail après activation');
  await assert.rejects(cancel(opts),/Annulation source/);
  await target.query("update member_access set status='suspended' where client_id=$1",[member]);
  await target.exec('set role service_role');
  await assert.rejects(target.query('select save_spherier_note_v2($1,$2,$3,$4)',[member,'FON-01-01','Refusé',2]),/access unavailable/);
  await target.exec('reset role');
  await migrate({...opts,apply:true});
  assert.equal((await target.query('select status from member_access where client_id=$1',[member])).rows[0].status,'suspended');
  assert.deepEqual(await exportMember(source,member),before);
  const second={...opts,sourceId:prospect,migrationId:randomUUID()};
  await assert.rejects(migrate({...second,apply:true,after:async p=>{if(p==='imported')throw Error('pause');}}),/pause/);
  // A revoked import permission stops resumption, while cancellation can still
  // release an unactivated, unchanged copy after its receipt has been checked.
  const revokedSecond={...second,targetIdentity:{...targetIdentity,sourceProjectRefs:['z'.repeat(20)]}};
  await assert.rejects(migrate({...revokedSecond,apply:true}),/Base source non autorisée/);
  await cancel(revokedSecond);
  assert.equal((await target.query('select count(*)::int n from notes where client_id=$1',[prospect])).rows[0].n,0);
  await source.exec('set role service_role');await source.query("update notes set texte='Reprise prospect' where client_id=$1",[prospect]);await source.exec('reset role');
  await migrate({...second,apply:true});
  assert.equal((await exportMember(target,prospect)).notes[0].texte,'Reprise prospect');
  assert.deepEqual((await exportMember(source,prospect)).snapshots,other.snapshots);
  await assert.rejects(migrate({...opts,targetIdentity:{...targetIdentity,environmentId:randomUUID()}}),/destination/);
  // A new mapping cannot overwrite an existing member or a global row identifier.
  await assert.rejects(migrate({...opts,sourceId:randomUUID(),migrationId:randomUUID(),targetId:member}),/existe déjà/);
  assert.equal(fingerprint(before).snapshots.count,1);
  const absent={...opts,sourceId:randomUUID(),migrationId:randomUUID()};
  assert.equal((await migrate(absent)).counts.snapshots,0);
  await assert.rejects(migrate({...absent,apply:true}),/Aucune donnée source/);
  const {destinationConstraint}=require('../members/handoff-destinations');
  const netlifyOrigin='https://spherier-coachs-membres-tests.netlify.app';
  const oldOrigin='https://spherier.astraliscoaching.com';
  // A new host cannot make existing routes disappear from the SQL allowlist.
  await assert.rejects(source.exec('begin;'+destinationConstraint({destinationOrigins:[netlifyOrigin]})+'commit;'),/check constraint/);
  await source.exec('rollback');
  await source.exec('begin;'+destinationConstraint({destinationOrigins:[oldOrigin,netlifyOrigin]})+'commit;');
  await assert.rejects(source.query('insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values($1,$2,$3,$4,$5)',[randomUUID(),randomUUID(),randomUUID(),'prepared','https://evil.example']),/check constraint/);
  await source.exec('set role service_role');
  await assert.rejects(source.query('insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values($1,$2,$3,$4,$5)',[randomUUID(),randomUUID(),randomUUID(),'prepared',netlifyOrigin]),/permission denied/);
  await source.exec('reset role');
  const netlifyMember=randomUUID();
  await source.query('insert into notes(client_id,code,texte) values($1,$2,$3)',[netlifyMember,'FON-01-01','Transfert Netlify']);
  const netlifyOptions={...opts,sourceId:netlifyMember,migrationId:randomUUID(),destinationOrigin:netlifyOrigin};
  await migrate({...netlifyOptions,apply:true});
  assert.equal((await source.query('select destination_origin from member_routes where source_id=$1',[netlifyMember])).rows[0].destination_origin,netlifyOrigin);
  assert.equal((await exportMember(target,netlifyMember)).notes[0].texte,'Transfert Netlify');
  // The cutover check is read-only, requires final routing/activation and catches
  // a missing note or a changed text even when row counts still agree.
  const beforeVerification=fingerprint(await exportMember(target,netlifyMember));
  const verification=await verifyTransfer(netlifyOptions);
  assert.equal(verification.verified,true);
  assert.equal(verification.counts.notes,1);
  assert.deepEqual(verification.fingerprints,beforeVerification);
  assert(!JSON.stringify(verification).includes('Transfert Netlify'));
  assert.deepEqual(fingerprint(await exportMember(target,netlifyMember)),beforeVerification);
  await target.query("update notes set texte='Un nouveau travail' where client_id=$1",[netlifyMember]);
  await assert.rejects(verifyTransfer(netlifyOptions),/target_changed_since_import/);
  assert.equal((await exportMember(target,netlifyMember)).notes[0].texte,'Un nouveau travail');
  await target.query("update notes set texte='Transfert Netlify' where client_id=$1",[netlifyMember]);
  await source.query("update member_routes set status='migrating' where source_id=$1",[netlifyMember]);
  await assert.rejects(verifyTransfer(netlifyOptions),/source_routing_incomplete/);
  await source.query("update member_routes set status='migrated' where source_id=$1",[netlifyMember]);
  await target.query("update member_access set status='suspended' where client_id=$1",[netlifyMember]);
  await assert.rejects(verifyTransfer(netlifyOptions),/target_access_inactive/);
  await target.query("update member_access set status='active' where client_id=$1",[netlifyMember]);
  await assert.rejects(verifyTransfer({...netlifyOptions,migrationId:randomUUID()}),/source_routing_incomplete/);
  assert.equal((await verifyTransfer(netlifyOptions)).verified,true);
  await assert.rejects(migrate({...netlifyOptions,destinationOrigin:oldOrigin}),/autre migration/);
  await assert.rejects(migrate({...netlifyOptions,destinationOrigin:'https://evil.example'}),/Destination/);
  // A current staging account also carries journals, explicit checkpoints and tour completion.
  const staging=new PGlite(),stagingIdentity={environmentId:randomUUID(),projectRef:'c'.repeat(20)};
  try{
   await staging.exec('create role service_role bypassrls;create role anon;create role authenticated;');
   await staging.exec(sql('supabase/schema.sql'));
   for(const file of fs.readdirSync(root+'/supabase/migrations').sort())await staging.exec(sql('supabase/migrations/'+file));
   const sid=randomUUID(),tid=randomUUID(),snapshotId=randomUUID();
   await staging.query('insert into snapshots(id,client_id,cree_le,blob) values($1,$2,$3,$4)',[snapshotId,sid,'2026-10-27T08:12:01.123456Z',JSON.stringify({kind:'checkpoint',referential_version:1,levels:{'FON-01-01':3},checkpoint:{observation:'Ce qui a progressé'},selections:{current:['FON-01-01'],later:[]},practice:{'FON-01-01':{action:'Laisser un silence',situation:'Début de séance',evidence:'La personne reprend la parole'}}})]);
   await staging.query('insert into notes(client_id,code,texte,revision,cree_le,maj_le) values($1,$2,$3,8,$4,$4)',[sid,'FON-01-01','Texte personnel\nà conserver','2026-10-27T08:12:01.654321Z']);
   await staging.query('insert into journal_entries(client_id,id,date_observation,texte,referential_version,cree_le) values($1,$2,$3,$4,1,$5)',[sid,randomUUID(),'2026-10-26','Observation générale','2026-10-27T08:12:01.456789Z']);
   await staging.query('insert into tour_completions(client_id,completed_at) values($1,$2)',[sid,'2026-10-27T08:12:01.987654Z']);
   const saved=await exportMember(staging,sid);
   await staging.exec(sql('members/sql/source.sql'));await staging.query("insert into spherier_handoff.identity(environment_id,project_ref,kind) values($1,$2,'staging')",[stagingIdentity.environmentId,stagingIdentity.projectRef]);
   await migrate({source:staging,target,sourceIdentity:stagingIdentity,targetIdentity,sourceId:sid,targetId:tid,migrationId:randomUUID(),apply:true});
   assert.deepEqual(await exportMember(target,tid),normalize(saved,tid));
   assert.deepEqual(await exportMember(staging,sid),saved);
  }finally{await staging.close();}
  console.log('Migration membres : sources autorisées avant accès DB, simulation, identités, barrière ciblée, prospects actifs, interruptions à chaque phase, reprise sans écrasement, suspension, annulation sûre malgré retrait de la source et dates intactes : OK');
 }finally{await source.close();await target.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
