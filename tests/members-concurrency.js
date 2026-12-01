// A disposable PostgreSQL 17 fixture. No published port, volume or real data.
// SPHERIER_TEST_SSH optionally runs Docker on the explicitly selected test host.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..'),name='spherier-migration-test-'+randomUUID(),host=process.env.SPHERIER_TEST_SSH;
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
function launch(args){return host?spawn('ssh',['-o','BatchMode=yes',...(process.platform==='darwin'?['-o','UseKeychain=no']:[]),host,['docker',...args].map(quote).join(' ')],{stdio:'pipe'}):spawn('docker',args,{stdio:'pipe'});}
function processRun(args,input){const p=launch(args);let out='',err='';p.stdout.on('data',c=>out+=c);p.stderr.on('data',c=>err+=c);const done=new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',code=>code?reject(Error(err||'Commande échouée')):resolve(out.trim()));});p.stdin.end(input);return done;}
const sql=(db,text)=>processRun(['exec','-i',name,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],text);
function session(db){const p=launch(['exec','-i',name,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db]);let out='',err='';const waiters=[];p.stdout.on('data',c=>{out+=c;for(const w of waiters)if(out.includes(w.marker))w.resolve();});p.stderr.on('data',c=>err+=c);const done=new Promise((resolve,reject)=>{p.on('error',reject);p.on('close',code=>code?reject(Error(err)):resolve(out));});done.catch(()=>{});return {send:text=>p.stdin.write(text+'\n'),finish:text=>{if(!p.stdin.writableEnded&&!p.stdin.destroyed)p.stdin.end(text+'\n');},done,wait:marker=>new Promise((resolve,reject)=>{if(out.includes(marker))return resolve();const timer=setTimeout(()=>reject(Error('Session sans confirmation : '+marker)),15000);waiters.push({marker,resolve:()=>{clearTimeout(timer);resolve();}});})};}
async function blocked(db,application){for(let i=0;i<30;i++){if(await sql(db,`select count(*) from pg_stat_activity where application_name='${application}' and wait_event_type='Lock';`)==='1')return;await new Promise(r=>setTimeout(r,100));}throw Error('Le verrou attendu ne bloque pas '+application);}
(async()=>{
 let created=false;const sessions=[];
 try{
  await processRun(['run','-d','--name',name,'--network','none','--memory','256m','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17-alpine']);created=true;
  // The image first starts a socket-only server for initialization, then stops
  // it. Require the final TCP listener inside the isolated container; no port
  // is exposed to the host. A socket-ready check can race that restart.
  for(let i=0;i<100;i++){try{await processRun(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres','-d','postgres']);break;}catch{if(i===99)throw Error('PostgreSQL final indisponible');await new Promise(r=>setTimeout(r,200));}}
  await sql('postgres','create role service_role bypassrls;create role anon;create role authenticated;create database source_fixture;create database target_fixture;');
  const read=f=>fs.readFileSync(path.join(root,f),'utf8');
  await sql('source_fixture',execFileSync('git',['show','a335e91:supabase/schema.sql'],{cwd:root,encoding:'utf8'})+'\ngrant all on notes,snapshots to service_role;\n'+read('members/sql/source.sql'));
  await sql('target_fixture',read('supabase/schema.sql')+'\n'+fs.readdirSync(path.join(root,'supabase/migrations')).sort().map(f=>read('supabase/migrations/'+f)).join('\n')+'\n'+read('members/sql/target.sql'));
  const id=randomUUID(),prospect=randomUUID(),migration=randomUUID();
  await sql('source_fixture',`insert into notes(client_id,code,texte) values('${id}','FON-01-01','Départ'),('${prospect}','FON-01-01','Prospect');`);
  const writer=session('source_fixture');sessions.push(writer);writer.send(`begin;set role service_role;update notes set texte='Derniers mots' where client_id='${id}';select 'held';`);await writer.wait('held');
  const fence=sql('source_fixture',`set application_name='freeze_member';insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values('${id}','${id}','${migration}','migrating','https://spherier.astraliscoaching.com');`);fence.catch(()=>{});
  await blocked('source_fixture','freeze_member');
  await sql('source_fixture',`set role service_role;update notes set texte='Prospect continue' where client_id='${prospect}';`);
  writer.finish('commit;');await writer.done;await fence;
  assert.equal(await sql('source_fixture',`select texte from notes where client_id='${id}';`),'Derniers mots');
  await assert.rejects(sql('source_fixture',`set role service_role;update notes set texte='Trop tard' where client_id='${id}';`),/migration/);
  // A save that starts while the route transaction is open must see its commit.
  await sql('source_fixture',`update member_routes set status='cancelled' where source_id='${id}';`);
  const lock=session('source_fixture');sessions.push(lock);lock.send(`begin;update member_routes set status='migrating' where source_id='${id}';select 'fenced';`);await lock.wait('fenced');
  const late=sql('source_fixture',`set application_name='late_save';set role service_role;update notes set texte='Interdit après attente' where client_id='${id}';`);late.catch(()=>{});await blocked('source_fixture','late_save');lock.finish('commit;');await lock.done;await assert.rejects(late,/migration/);
  // A member suspension must similarly wait for an accepted write and block the next.
  await sql('target_fixture',`insert into member_access(client_id,status) values('${id}','active');set role service_role;select save_spherier_note_v2('${id}','FON-01-01','Départ',null);`);
  const member=session('target_fixture');sessions.push(member);member.send(`begin;set role service_role;select save_spherier_note_v2('${id}','FON-01-01','Derniers mots membres',1);select 'member_held';`);await member.wait('member_held');
  const suspend=sql('target_fixture',`set application_name='suspend_member';update member_access set status='suspended' where client_id='${id}';`);suspend.catch(()=>{});await blocked('target_fixture','suspend_member');member.finish('commit;');await member.done;await suspend;
  await assert.rejects(sql('target_fixture',`set role service_role;select save_spherier_note_v2('${id}','FON-01-01','Interdit',2);`),/access unavailable/);
  // The current members service has both access and transfer guards. A slow RPC
  // must finish before relocation freezes the account, without blocking others.
  const sourceTarget={environment:'members-production',environmentId:randomUUID(),projectRef:'a'.repeat(20),sourceProjectRefs:['c'.repeat(20)],siteUrl:'https://spherier.astraliscoaching.com'};
  const target={hosting:'netlify',environment:'members-production',environmentId:randomUUID(),projectRef:'b'.repeat(20),sourceProjectRefs:['a'.repeat(20)],siteId:randomUUID(),siteUrl:'https://spherier-coachs-membres-tests.netlify.app',transferSourceOrigins:[sourceTarget.siteUrl]};
  await sql('target_fixture',`insert into spherier_members.identity(environment_id,project_ref) values('${sourceTarget.environmentId}','${sourceTarget.projectRef}');update member_access set status='active' where client_id='${id}';insert into member_access(client_id,status) values('${prospect}','active');`);
  await sql('target_fixture',require('../members/rehome').prepareRehome(sourceTarget,target).sql);
  const movingWriter=session('target_fixture');sessions.push(movingWriter);
  movingWriter.send(`begin;set role service_role;select save_spherier_note_v2('${id}','FON-01-01','Derniers mots avant Pyxis',2);select 'rehome_held';`);await movingWriter.wait('rehome_held');
  const movingFence=sql('target_fixture',`set application_name='freeze_rehome';insert into member_routes(source_id,target_id,migration_id,status,destination_origin) values('${id}','${id}','${randomUUID()}','migrating','${target.siteUrl}');`);movingFence.catch(()=>{});
  await blocked('target_fixture','freeze_rehome');
  await sql('target_fixture',`set role service_role;select save_spherier_note_v2('${prospect}','FON-01-01','Autre membre disponible',null);`);
  movingWriter.finish('commit;');await movingWriter.done;await movingFence;
  assert.equal(await sql('target_fixture',`select texte from notes where client_id='${id}';`),'Derniers mots avant Pyxis');
  await assert.rejects(sql('target_fixture',`set role service_role;select save_spherier_note_v2('${id}','FON-01-01','Ancien appareil tardif',3);`),/migration/);
  const activation=session('target_fixture');sessions.push(activation);
  activation.send(`select pg_advisory_lock_shared(hashtextextended('spherier:access:${id}',0));select 'activation_held';`);await activation.wait('activation_held');
  const concurrentSuspend=sql('target_fixture',`set application_name='suspend_during_rehome';update member_access set status='suspended' where client_id='${id}';`);concurrentSuspend.catch(()=>{});
  await blocked('target_fixture','suspend_during_rehome');activation.finish(`select pg_advisory_unlock_shared(hashtextextended('spherier:access:${id}',0));`);await activation.done;await concurrentSuspend;
  console.log('PostgreSQL 17 réel : transfert membres avec double barrière, sauvegarde lente conservée, ancien appareil refusé, autre membre disponible et activation protégée contre une suspension concurrente : OK');
  console.log('PostgreSQL 17 réel : verrou attendant les écritures engagées, prospect indépendant, écriture en attente refusée après transfert, suspension atomique : OK');
 }finally{for(const s of sessions)try{s.finish('rollback;');}catch{}if(created)await processRun(['rm','-f',name]);}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
