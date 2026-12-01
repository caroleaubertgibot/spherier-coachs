'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {prepareArchiveImport,importArchive,activateArchive,buildArchiveRouting}=require('../members/export-import');
const root=path.resolve(__dirname,'..'),sql=file=>fs.readFileSync(path.join(root,file),'utf8');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sourceRef='a'.repeat(20),targetRef='b'.repeat(20);
const targetIdentity={hosting:'netlify',environment:'members-production',environmentId:randomUUID(),projectRef:targetRef,sourceProjectRefs:[sourceRef],siteId:randomUUID(),siteUrl:'https://spherier-coachs-membres-tests.netlify.app'};
const first=randomUUID(),second=randomUUID(),empty1=randomUUID(),empty2=randomUUID(),unselected=randomUUID(),pilot=randomUUID();
const stamp='2026-09-01T12:00:00.123456+02:00';
const snap=id=>({id:randomUUID(),client_id:id,cree_le:stamp,libelle:'Ancien bilan',blob:{referential_version:1,levels:{'FON-01-01':2},custom:{kept:true},selections:{current:['FON-01-01'],later:[]}}});
const note=id=>({id:randomUUID(),client_id:id,code:'FON-01-01',texte:"Note fictive\navec ses accents et '); delete from notes; --",cree_le:stamp,maj_le:'2026-09-01T10:00:00.123457Z'});
const data={_meta:{reference_projet:sourceRef,exporte_le:'2026-11-30T18:48:31.686123Z',tables:{snapshots:3,notes:3}},snapshots:[snap(first),snap(second),snap(unselected)],notes:[note(first),note(second),note(unselected)]};
const archiveBytes=Buffer.from(JSON.stringify(data)),expectedSha256=sha(archiveBytes);
const members=[first,second,empty1,empty2].map((sourceId,index)=>({sourceId,importId:randomUUID(),approved:true,...(index<2?{auditMatchApproved:true}:{newAccessConfirmed:true})}));
const preparation={archiveBytes,expectedSha256,sourceProjectRef:sourceRef,targetIdentity,members};
async function setup(){
  const db=new PGlite();await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
  await db.exec(sql('supabase/schema.sql'));
  for(const file of fs.readdirSync(path.join(root,'supabase/migrations')).sort())await db.exec(sql('supabase/migrations/'+file));
  await db.exec(sql('members/sql/target.sql'));
  await db.query('insert into spherier_members.identity(environment_id,project_ref) values($1,$2)',[targetIdentity.environmentId,targetRef]);
  await db.exec(sql('members/sql/export-import.sql'));
  await db.exec(sql('members/sql/export-import.sql'));
  return db;
}
async function allData(db){
  const result={};for(const table of ['public.snapshots','public.notes','public.journal_entries','public.tour_completions','public.member_access','spherier_members.archive_imports','spherier_members.imports'])result[table]=(await db.query('select to_jsonb(t) row from '+table+' t order by to_jsonb(t)::text')).rows;
  return result;
}
async function withAdmin(db,fn){await db.exec("begin;set local spherier.migration_admin='on';");try{await fn();await db.exec('commit');}catch(e){await db.exec('rollback');throw e;}}
(async()=>{
  // Every invalid input is rejected before receiving any target database at all.
  await assert.rejects(prepareArchiveImport({...preparation,archiveBytes:Buffer.concat([archiveBytes,Buffer.from(' ')])}),/archive_hash_mismatch/);
  await assert.rejects(prepareArchiveImport({...preparation,expectedSha256:'not-a-hash'}),/pinned_hash/);
  await assert.rejects(prepareArchiveImport({...preparation,sourceProjectRef:'c'.repeat(20)}),/source_project_mismatch/);
  await assert.rejects(prepareArchiveImport({...preparation,targetIdentity:{...targetIdentity,sourceProjectRefs:['c'.repeat(20)]}}),/archive_source_not_authorized/);
  await assert.rejects(prepareArchiveImport({...preparation,targetIdentity:{...targetIdentity,sourceProjectRefs:undefined}}),/distincte requise/);
  await assert.rejects(prepareArchiveImport({...preparation,targetIdentity:{...targetIdentity,projectRef:sourceRef}}),/distincte requise/);
  await assert.rejects(prepareArchiveImport({...preparation,members:[]}),/explicit_member_selection/);
  await assert.rejects(prepareArchiveImport({...preparation,members:[{...members[0],approved:false}]}),/approved_member_mapping/);
  await assert.rejects(prepareArchiveImport({...preparation,members:[members[0],members[0]]}),/duplicate_member_mapping/);
  const broken=structuredClone(data);broken._meta.tables.notes++;
  const brokenBytes=Buffer.from(JSON.stringify(broken));
  await assert.rejects(prepareArchiveImport({...preparation,archiveBytes:brokenBytes,expectedSha256:sha(brokenBytes)}),/export_count_mismatch/);
  await assert.rejects(prepareArchiveImport({...preparation,members:[{...members[0],auditMatchApproved:false}]}),/audit_match_approval/);
  await assert.rejects(prepareArchiveImport({...preparation,members:[{...members[2],newAccessConfirmed:false}]}),/empty_access_confirmation/);
  const invalidDate=structuredClone(data);invalidDate.notes[0].cree_le='2026-02-30T10:00:00.123456Z';
  const invalidDateBytes=Buffer.from(JSON.stringify(invalidDate));
  await assert.rejects(prepareArchiveImport({...preparation,archiveBytes:invalidDateBytes,expectedSha256:sha(invalidDateBytes)}),/archive_normalization_failed/);

  let forbiddenQueries=0;
  const noDb={query:async()=>{forbiddenQueries++;throw Error('Target access forbidden');}};
  await assert.rejects(importArchive({target:noDb,prepared:{...preparation},apply:true}),/prepared_archive_required/);
  assert.equal(forbiddenQueries,0);
  const prepared=await prepareArchiveImport(preparation);
  assert.equal(prepared.selectedMembers,4);assert.equal(prepared.sourceWritesFenced,false);assert.equal(prepared.sourceLinksRouted,false);
  const target=await setup();
  try{
    await target.query("insert into member_access(client_id,status,activated_at) values($1,'active',now())",[pilot]);
    await target.query('insert into notes(client_id,code,texte) values($1,$2,$3)',[pilot,'FON-01-01','Travail du pilote à préserver']);
    const pilotBefore=(await target.query('select to_jsonb(t) row from notes t where client_id=$1',[pilot])).rows;
    const baseline=await allData(target);
    const wrongTarget=await prepareArchiveImport({...preparation,targetIdentity:{...targetIdentity,environmentId:randomUUID()}});
    for(const apply of [false,true])await assert.rejects(importArchive({target,prepared:wrongTarget,apply}),/archive_target_identity_mismatch/);
    assert.deepEqual(await allData(target),baseline);
    const collision=await prepareArchiveImport({...preparation,members:[{...members[0],targetId:pilot}]});
    for(const apply of [false,true])await assert.rejects(importArchive({target,prepared:collision,apply}),/archive_existing_target/);
    assert.deepEqual(await allData(target),baseline);

    // A row ID collision belonging to an entirely different client is refused too.
    await target.query('insert into snapshots(id,client_id,blob) values($1,$2,$3)',[data.snapshots[0].id,pilot,'{}']);
    await assert.rejects(importArchive({target,prepared}),/archive_row_collision/);
    await assert.rejects(importArchive({target,prepared,apply:true}),/archive_row_collision/);
    await target.query('delete from snapshots where id=$1',[data.snapshots[0].id]);
    assert.deepEqual(await allData(target),baseline);

    const statements=[];
    const recorded={query:async(query,params)=>{statements.push(query);return target.query(query,params);}};
    const simulation=await importArchive({target:recorded,prepared});
    assert.equal(simulation.mode,'simulation');assert(simulation.members.every(m=>m.status==='would_import_pending'));
    assert(simulation.members.every(m=>m.sourceWritesFenced===false&&m.sourceLinksRouted===false));
    assert(statements.every(s=>/^(select |begin isolation level repeatable read read only$|commit$)/i.test(s)));
    assert(!statements.some(s=>/pg_advisory|insert |update |delete |set local/i.test(s)));
    assert.deepEqual(await allData(target),baseline);
    assert(!JSON.stringify(simulation).includes('Note fictive'));
    assert(!JSON.stringify(simulation).includes(first));
    // Exposed report objects cannot alter the prepared private expectations.
    simulation.members[0].fingerprints.notes.count=999;

    await assert.rejects(importArchive({target,prepared,apply:true,after:async phase=>{if(phase==='before_import_commit')throw Error('test interruption');}}),/archive_target_operation_failed/);
    assert.deepEqual(await allData(target),baseline);
    await assert.rejects(importArchive({target,prepared,apply:true,after:async phase=>{if(phase==='imported')throw Error('test interruption after commit');}}),/archive_target_operation_failed/);
    assert.equal((await target.query('select status from member_access where client_id=$1',[first])).rows[0].status,'pending');
    assert.equal((await target.query('select count(*)::int n from spherier_members.archive_imports')).rows[0].n,1);
    await assert.rejects(activateArchive({target:noDb,prepared,apply:true}),/explicit_activation_approval/);
    assert.equal(forbiddenQueries,0);
    const resumed=await importArchive({target,prepared,apply:true});
    assert.equal(resumed.members[0].status,'already_pending');assert(resumed.members.slice(1).every(m=>m.status==='imported_pending'));
    assert.equal((await target.query('select count(*)::int n from spherier_members.archive_imports')).rows[0].n,4);
    assert.equal((await target.query("select count(*)::int n from member_access where status='pending'")).rows[0].n,4);
    await assert.rejects(buildArchiveRouting({target,prepared,batchId:randomUUID()}),/archive_routing_requires_active_members/);
    assert.equal((await target.query('select count(*)::int n from snapshots where client_id=$1',[unselected])).rows[0].n,0);
    assert.equal((await target.query('select texte from notes where client_id=$1',[first])).rows[0].texte,data.notes[0].texte);
    const dateProof=(await target.query("select to_char(cree_le at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') created,to_char(maj_le at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') updated from notes where client_id=$1",[first])).rows[0];
    assert.deepEqual(dateProof,{created:'2026-09-01T10:00:00.123456Z',updated:'2026-09-01T10:00:00.123457Z'});
    const provenance=(await target.query('select import_mode,source_writes_fenced,source_links_routed,archive_sha256 from spherier_members.archive_imports where import_id=$1',[members[0].importId])).rows[0];
    assert.deepEqual(provenance,{import_mode:'archive',source_writes_fenced:false,source_links_routed:false,archive_sha256:expectedSha256});
    const differentReceipt=await prepareArchiveImport({...preparation,members:[{...members[0],importId:randomUUID()}]});
    await assert.rejects(importArchive({target,prepared:differentReceipt,apply:true}),/archive_receipt_collision/);
    const alteredArchive=Buffer.from(JSON.stringify({...data,_meta:{...data._meta,exporte_le:'2026-12-01T18:48:31.686123Z'}}));
    const differentArchive=await prepareArchiveImport({...preparation,archiveBytes:alteredArchive,expectedSha256:sha(alteredArchive)});
    await assert.rejects(importArchive({target,prepared:differentArchive,apply:true}),/archive_receipt_collision/);

    // Pending copies remain closed to the app and must still match at activation.
    await target.exec('set role service_role');
    await assert.rejects(target.query('select save_spherier_note_v2($1,$2,$3,null)',[first,'FON-01-01','Premature edit']),/access unavailable/);
    await assert.rejects(target.query('select * from spherier_members.archive_imports'),/permission denied/);
    await target.exec('reset role');
    await withAdmin(target,()=>target.query("update notes set texte='Changed pending data' where client_id=$1",[first]));
    await assert.rejects(activateArchive({target,prepared,apply:true,approved:true}),/archive_pending_copy_changed/);
    await assert.rejects(importArchive({target,prepared,apply:true}),/archive_pending_copy_changed/);
    await withAdmin(target,()=>target.query('update notes set texte=$1 where client_id=$2',[data.notes[0].texte,first]));
    const pendingState=await allData(target);
    const activationSimulation=await activateArchive({target,prepared});
    assert(activationSimulation.members.every(m=>m.status==='would_activate'));assert.deepEqual(await allData(target),pendingState);
    await assert.rejects(activateArchive({target,prepared,apply:true,approved:true,after:async phase=>{if(phase==='before_activation_commit')throw Error('activation interruption');}}),/archive_target_operation_failed/);
    assert.deepEqual(await allData(target),pendingState);
    await assert.rejects(activateArchive({target,prepared,apply:true,approved:true,after:async phase=>{if(phase==='activated')throw Error('activation acknowledgement lost');}}),/archive_target_operation_failed/);
    await target.query("update notes set texte='New member work after activation',revision=revision+1 where client_id=$1",[first]);
    const activationResumed=await activateArchive({target,prepared,apply:true,approved:true});
    assert.equal(activationResumed.members[0].status,'already_activated');assert(activationResumed.members.slice(1).every(m=>m.status==='activated'));
    const activeState=await allData(target);
    const routing=await buildArchiveRouting({target,prepared,batchId:randomUUID()});
    assert.deepEqual(routing.mappings,members.map(m=>({sourceId:m.sourceId,targetId:m.sourceId})));
    assert.equal(routing.verification.exportSha256,expectedSha256);
    assert.equal(routing.destinationOrigin,targetIdentity.siteUrl);
    assert.equal(require('../members/archive-routing').validateArchiveRouting({kind:'legacy',siteUrl:'https://spherier-coachs.netlify.app',projectRef:sourceRef,destinationOrigins:[targetIdentity.siteUrl],archiveRouting:routing}),routing);
    assert.deepEqual(await allData(target),activeState);
    assert((await importArchive({target,prepared,apply:true})).members.every(m=>m.status==='already_activated'));
    assert.deepEqual(await allData(target),activeState);
    await target.query("update member_access set status='suspended' where client_id=$1",[first]);
    const suspendedState=await allData(target);
    const suspended=await activateArchive({target,prepared,apply:true,approved:true});
    assert.equal(suspended.members[0].accessStatus,'suspended');
    assert.equal((await importArchive({target,prepared})).members[0].accessStatus,'suspended');
    await assert.rejects(buildArchiveRouting({target,prepared,batchId:randomUUID()}),/archive_routing_requires_active_members/);
    assert.deepEqual(await allData(target),suspendedState);
    assert.equal((await target.query('select texte from notes where client_id=$1',[first])).rows[0].texte,'New member work after activation');
    assert.deepEqual((await target.query('select to_jsonb(t) row from notes t where client_id=$1',[pilot])).rows,pilotBefore);
    for(const id of [empty1,empty2]){
      assert.equal((await target.query('select status from member_access where client_id=$1',[id])).rows[0].status,'active');
      assert.equal((await target.query('select count(*)::int n from snapshots where client_id=$1',[id])).rows[0].n,0);
      assert.equal((await target.query('select count(*)::int n from notes where client_id=$1',[id])).rows[0].n,0);
    }
    assert.equal((await target.query("select to_regclass('spherier_handoff.identity') name")).rows[0].name,null);
    assert.equal((await target.query('select count(*)::int n from spherier_members.imports')).rows[0].n,0);
    console.log('Import archive : hash, identité, sources autorisées, sélection approuvée, simulation en lecture seule, collisions, copie pending, activation séparée, reprises, suspension, pilote préservé, microsecondes exactes et deux accès vides : OK');
  }finally{await target.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
