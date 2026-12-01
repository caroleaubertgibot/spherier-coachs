'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {PGlite}=require('@electric-sql/pglite');
const {prepareMembers}=require('../members/prepare');
const {prepareRehome}=require('../members/rehome');
const {migrate,cancel,exportMember,fingerprint}=require('../members/migration');
const {ORIGIN,validateTarget}=require('../members/runtime');

(async()=>{
 const root=path.resolve(__dirname,'..'),scratch=fs.mkdtempSync(path.join(os.tmpdir(),'spherier-rehome-'));
 const sourceTarget={environment:'members-production',environmentId:randomUUID(),projectRef:'a'.repeat(20),sourceProjectRefs:['c'.repeat(20)],siteUrl:ORIGIN};
 const target={hosting:'netlify',environment:'members-production',environmentId:randomUUID(),projectRef:'b'.repeat(20),sourceProjectRefs:[sourceTarget.projectRef],siteId:randomUUID(),siteUrl:'https://spherier-coachs-membres-tests.netlify.app',transferSourceOrigins:[ORIGIN]};
 const source=new PGlite(),destination=new PGlite();let server;
 try{
  for(const db of [source,destination])await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
  const current=prepareMembers({target:sourceTarget,destination:path.join(scratch,'current')});
  const next=prepareMembers({target,destination:path.join(scratch,'next')});
  const transition=prepareMembers({target:sourceTarget,rehomeTo:target,destination:path.join(scratch,'transition')});
  const read=(build,file)=>fs.readFileSync(path.join(build.directory,file),'utf8');
  await source.exec(read(current,'admin/initialize-empty-members.sql'));
  await destination.exec(read(next,'admin/initialize-empty-members.sql'));
  const id=randomUUID(),other=randomUUID(),inactive=randomUUID();
  for(const member of [id,other,inactive])await source.query("insert into member_access(client_id,status,activated_at) values($1,'active','2026-10-29T07:12:00.123456Z')",[member]);
  await source.query('insert into snapshots(client_id,cree_le,libelle,blob) values($1,$2,$3,$4)',[id,'2026-11-20T18:03:04.123456Z','Bilan à conserver',JSON.stringify({referential_version:1,kind:'checkpoint',levels:{'FON-01-01':3},selections:{current:['FON-01-02'],later:['FON-01-03']},practice:{'FON-01-02':{action:'Laisser un silence'}},checkpoint:{observation:'Progrès depuis le premier transfert'}})]);
  await source.query('insert into notes(client_id,code,texte,revision,cree_le,maj_le) values($1,$2,$3,12,$4,$5)',[id,'FON-01-01','Ma note actuelle\navec ses derniers mots.','2026-10-27T10:00:00.654321Z','2026-11-20T18:05:00.987654Z']);
  await source.query('insert into journal_entries(client_id,id,date_observation,texte,referential_version,cree_le) values($1,$2,$3,$4,1,$5)',[id,randomUUID(),'2026-11-20','Observation de pratique','2026-11-20T18:06:00.456789Z']);
  await source.query('insert into tour_completions(client_id,completed_at) values($1,$2)',[id,'2026-10-27T07:12:00.987654Z']);
  await source.query("update member_access set status='suspended' where client_id=$1",[inactive]);
  const saved=await exportMember(source,id),sourceFp=fingerprint(saved);

  // The general source script remains forbidden on a members production base.
  await assert.rejects(source.exec(fs.readFileSync(path.join(root,'members/sql/source.sql'),'utf8')),/cannot be a source/);await source.exec('rollback');
  const sql=read(transition,'admin/rehome-source.sql');
  await assert.rejects(destination.exec(sql),/Identité membres source/);await destination.exec('rollback');
  assert.equal((await destination.query("select to_regclass('public.member_routes') n")).rows[0].n,null);
  await source.exec(sql);await source.exec(sql);
  assert.deepEqual(fingerprint(await exportMember(source,id)),sourceFp);
  assert.equal((await source.query('select count(*)::int n from member_routes')).rows[0].n,0);
  const handoff=JSON.parse(read(transition,'members-config.json')).handoff;
  assert.equal(handoff.kind,'members');assert.deepEqual(handoff.destinationOrigins,[target.siteUrl]);
  assert.throws(()=>prepareRehome(sourceTarget,{...target,sourceProjectRefs:['z'.repeat(20)]}));
  assert.throws(()=>prepareRehome(sourceTarget,{...target,transferSourceOrigins:[]}));
  assert.match(read(next,'public/member-origins.js'),/https:\/\/spherier\.astraliscoaching\.com/);
  assert.throws(()=>prepareRehome(sourceTarget,{...target,environmentId:sourceTarget.environmentId}));
  assert.throws(()=>validateTarget({...target,handoff}));
  assert.throws(()=>validateTarget({...sourceTarget,handoff:{...handoff,projectRef:target.projectRef}}));
  execFileSync(process.execPath,['verify-artifact.js'],{cwd:transition.directory,stdio:'pipe'});
  const options={source,target:destination,sourceIdentity:sourceTarget,targetIdentity:target,sourceId:id,migrationId:randomUUID(),destinationOrigin:target.siteUrl};
  assert.equal((await migrate(options)).mode,'simulation');
  await assert.rejects(migrate({...options,sourceId:inactive,migrationId:randomUUID(),apply:true}),/source inactif/);
  await assert.rejects(migrate({...options,apply:true,after:async phase=>{if(phase==='frozen')throw Error('stop after freeze');}}),/stop after freeze/);
  await source.exec('set role service_role');
  for(const query of [
   ['select save_spherier_note_v2($1,$2,$3,$4)',[id,'FON-01-01','Ancien appareil',12]],
   ['select save_spherier_snapshot($1,$2,$3,$4)',[id,saved.snapshots[0].id,'Sauvegarde tardive',JSON.stringify({referential_version:1,levels:{'FON-01-01':2}})]],
   ['select add_spherier_journal_entry($1,$2,$3,$4,$5,$6,$7)',[id,randomUUID(),'2026-11-21',null,'Ancienne page',1,null]],
   ['select complete_spherier_tour($1)',[id]],
  ])await assert.rejects(source.query(...query),/migration/,query[0]);
  await source.query('select save_spherier_note_v2($1,$2,$3,null)',[other,'FON-01-01','Autre membre toujours actif']);
  await source.exec('reset role');
  await assert.rejects(migrate({...options,apply:true,after:async phase=>{if(phase==='imported')throw Error('stop after copy');}}),/stop after copy/);
  assert.deepEqual(await exportMember(destination,id),saved);
  await cancel(options);
  assert.equal((await destination.query('select count(*)::int n from member_access where client_id=$1',[id])).rows[0].n,0);
  assert.equal((await source.query('select status from member_access where client_id=$1',[id])).rows[0].status,'active');
  await assert.rejects(migrate({...options,apply:true,after:async phase=>{if(phase==='activated')throw Error('stop after activation');}}),/stop after activation/);
  await destination.exec('set role service_role');
  await destination.query('select save_spherier_note_v2($1,$2,$3,$4)',[id,'FON-01-01','Nouveau travail chez Pyxis',12]);
  await destination.exec('reset role');
  await migrate({...options,apply:true});await migrate({...options,apply:true});
  assert.equal((await exportMember(destination,id)).notes[0].texte,'Nouveau travail chez Pyxis');
  assert.deepEqual(fingerprint(await exportMember(source,id)),sourceFp);
  assert.equal((await destination.query('select count(*)::int n from snapshots where client_id=$1',[id])).rows[0].n,1);
  await assert.rejects(cancel(options),/Annulation source/);

  // A historical test/lead link must point directly to the final receiver.
  // Its older answers must never be copied over the member's current work.
  const earlier=new PGlite();
  try{
   await earlier.exec('create role service_role bypassrls;create role anon;create role authenticated;');
   await earlier.exec(execFileSync('git',['show','a335e91:supabase/schema.sql'],{cwd:root,encoding:'utf8'}));
   await earlier.exec(fs.readFileSync(path.join(root,'members/sql/source.sql'),'utf8'));
   const earlierIdentity={environmentId:randomUUID(),projectRef:'c'.repeat(20)},earlierMigration=randomUUID();
   await earlier.query("insert into spherier_handoff.identity(environment_id,project_ref,kind) values($1,$2,'staging')",[earlierIdentity.environmentId,earlierIdentity.projectRef]);
   await earlier.query('insert into notes(client_id,code,texte) values($1,$2,$3)',[id,'FON-01-01','Ancien texte de recette']);
   await earlier.query("insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values($1,$1,$2,'migrated',$3)",[id,earlierMigration,ORIGIN]);
   const oldData=fingerprint(await exportMember(earlier,id)),currentData=fingerprint(await exportMember(destination,id));
   const {retargetMigratedMember}=require('../members/route-admin');
   const routeOptions={source:earlier,target:destination,sourceIdentity:earlierIdentity,targetIdentity:target,intermediateIdentity:sourceTarget,sourceId:id,targetId:id,migrationId:earlierMigration,finalMigrationId:options.migrationId,destinationOrigin:target.siteUrl};
   assert.equal((await retargetMigratedMember(routeOptions)).mode,'simulation');
   assert.equal((await earlier.query('select destination_origin from member_routes')).rows[0].destination_origin,ORIGIN);
   await assert.rejects(retargetMigratedMember({...routeOptions,finalMigrationId:randomUUID(),apply:true}),/non activé/);
   // Until the source allowlist and pages are prepared, a route change cannot pass.
   await assert.rejects(retargetMigratedMember({...routeOptions,apply:true}),/check constraint/);
   await earlier.exec(require('../members/handoff-destinations').destinationConstraint({destinationOrigins:[ORIGIN,target.siteUrl]}));
   await retargetMigratedMember({...routeOptions,apply:true});
   assert.equal((await retargetMigratedMember({...routeOptions,apply:true})).status,'already_routed');
   assert.equal((await earlier.query('select destination_origin from member_routes')).rows[0].destination_origin,target.siteUrl);
   assert.deepEqual(fingerprint(await exportMember(earlier,id)),oldData);
   assert.deepEqual(fingerprint(await exportMember(destination,id)),currentData);
  }finally{await earlier.close();}

  // Exercise the generated Cloudron server with both access and handoff guards.
  const client={rpc:async name=>({data:(await source.query('select '+name+'() d')).rows[0].d}),
   from:table=>({select:()=>({eq:(column,value)=>({maybeSingle:async()=>({data:(await source.query('select * from '+table+' where '+column+'=$1',[value])).rows[0]||null})})})})};
  let calls=0,freezeDuringSave=false;
  const env={SPHERIER_ENVIRONMENT:'members-production',CLOUDRON_APP_ORIGIN:ORIGIN,CLUB:'coachs',SUPABASE_URL:`https://${sourceTarget.projectRef}.supabase.co`,SUPABASE_SECRET_KEY:'fake'};
  const {createServer:generatedServer}=require(path.join(transition.directory,'http-server.js'));
  server=generatedServer({root:transition.directory,env,client,invoke:async()=>{
   calls++;
   if(freezeDuringSave){await source.query("insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values($1,$1,$2,'migrating',$3)",[other,randomUUID(),target.siteUrl]);throw Error('Save caught by SQL barrier');}
   return {statusCode:200,body:'{}'};
  }});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+server.address().port;
  const post=member=>({method:'POST',headers:{'Content-Type':'application/json',Origin:ORIGIN},body:JSON.stringify({uuid:member})});
  assert.equal((await fetch(origin+'/health')).status,200);
  const routed=await fetch(origin+'/api/member-route?uuid='+id);assert.equal(routed.status,200);
  assert.equal((await routed.json()).destination,target.siteUrl+'/?c='+id);
  for(const name of ['state','history','timeline','journal','tour'])assert.equal((await fetch(origin+'/api/'+name+'?uuid='+id)).status,428);
  for(const name of ['note','snapshot','journal','tour']){
   const response=await fetch(origin+'/.netlify/functions/'+name,post(id));assert.equal(response.status,428);assert.equal(response.headers.get('location'),null);
  }
  assert.equal(calls,0);
  assert.equal((await fetch(origin+'/api/member-route?uuid='+randomUUID())).status,403);
  assert.equal((await fetch(origin+'/api/member-route',post(other))).status,405);
  assert.equal((await fetch(origin+'/api/note',post(other))).status,200);
  freezeDuringSave=true;assert.equal((await fetch(origin+'/api/note',post(other))).status,428);
  assert.equal((await fetch(origin+'/admin/rehome-source.sql')).status,404);
  console.log('Transfert membres existants : source exacte, installation sans copie, suspension respectée, quatre écritures bloquées, autre membre actif, dates et textes conservés, reprise sans écrasement et API 428 : OK');
 }finally{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  await source.close();await destination.close();fs.rmSync(scratch,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
