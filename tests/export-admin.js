'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID,createHash}=require('node:crypto');
const {parseArgs,connectionOptions,codeIdentity,loadPlan,aggregate,main,errorCode}=require('../members/export-admin');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const ref='a'.repeat(20),targetRef='b'.repeat(20),now=new Date().toISOString();
const target={hosting:'netlify',environment:'members-production',environmentId:randomUUID(),projectRef:targetRef,sourceProjectRefs:[ref],siteId:randomUUID(),siteUrl:'https://spherier-coachs-membres-tests.netlify.app'};
(async()=>{
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'spherier-export-admin-'));
  try{
    const file=path.join(scratch,'plan.json'),archivePath=path.join(scratch,'archive.json'),backupPath=path.join(scratch,'backup.dump');
    const bytes=Buffer.from(JSON.stringify({_meta:{reference_projet:ref,exporte_le:'2026-11-30T18:48:31.686Z',tables:{snapshots:0,notes:0}},snapshots:[],notes:[]}));
    const backupBytes=Buffer.from('Fictitious restored backup');
    fs.writeFileSync(archivePath,bytes,{mode:0o600});fs.writeFileSync(backupPath,backupBytes,{mode:0o600});
    const plan={format:'spherier-archive-cutover-v1',archive:{path:'archive.json',sha256:sha(bytes),projectRef:ref,exportedAt:'2026-11-30T18:48:31.686Z'},
      cutover:{mode:'archive',accepted:true,archiveSha256:sha(bytes),sourceWritesFenced:false,sourceLinksRouted:false},target,
      members:[{sourceId:randomUUID(),importId:randomUUID(),approved:true,newAccessConfirmed:true}],approvedAt:now,activationApprovedAt:now,
      code:{packageId:randomUUID(),sha256:codeIdentity().sha256},backup:{archivePath:'backup.dump',sha256:sha(backupBytes),restoredAt:now,targetEnvironmentId:target.environmentId,projectRef:targetRef}};
    const write=value=>fs.writeFileSync(file,JSON.stringify(value),{mode:0o600});write(plan);
    assert.deepEqual(parseArgs([file]),{file,apply:false,activate:false});
    assert.deepEqual(parseArgs([file,'--apply','--activate']),{file,apply:true,activate:true});
    for(const args of [[],[file,'--unknown'],[file,'--apply','--apply'],[file,'other.json'],[file,'--activate']])assert.throws(()=>parseArgs(args),/archive_/);
    const url=`postgresql://postgres:fake-test-password@db.${targetRef}.supabase.co/postgres?sslmode=no-verify`;
    const options=connectionOptions(url,target);
    assert.equal(options.ssl.rejectUnauthorized,true);assert(!options.connectionString.includes('sslmode'));
    const pool=connectionOptions(`postgresql://postgres.${targetRef}:fake-test-password@aws-0-eu.pooler.supabase.com:5432/postgres`,target);
    assert.equal(pool.ssl.rejectUnauthorized,true);
    for(const value of [undefined,`postgresql://postgres:x@db.${ref}.supabase.co/postgres`,'postgresql://postgres:x@evil.example/postgres',url.replace('/postgres?','/other?'),url+'&options=-csearch_path=evil'])assert.throws(()=>connectionOptions(value,target),/archive_target_connection/);
    assert.equal((await loadPlan(file)).prepared.selectedMembers,1);
    assert.equal((await loadPlan(file,{apply:true})).prepared.archiveSha256,sha(bytes));
    assert.equal((await loadPlan(file,{apply:true,activate:true})).prepared.selectedMembers,1);

    let clientCreations=0;
    const neverConnect={createClient:()=>{clientCreations++;throw Error('Network adapter must not be constructed');}};
    const env={SPHERIER_TARGET_DATABASE_URL:url};
    const rejects=async(change,pattern,args=['--apply'])=>{
      const copy=structuredClone(plan);change(copy);write(copy);
      await assert.rejects(main([file,...args],env,neverConnect),pattern);assert.equal(clientCreations,0);write(plan);
    };
    await rejects(p=>p.format='connected-source',/archive_plan_format/);
    await rejects(p=>p.source={database:'never-read'},/archive_plan_fields/);
    await rejects(p=>p.cutover.accepted=false,/archive_cutover_acceptance/);
    await rejects(p=>p.cutover.sourceWritesFenced=true,/archive_cutover_acceptance/);
    await rejects(p=>p.cutover.sourceLinksRouted=true,/archive_cutover_acceptance/);
    await rejects(p=>p.cutover.archiveSha256='f'.repeat(64),/archive_cutover_acceptance/);
    await rejects(p=>p.archive.exportedAt=now,/archive_export_date/);
    await rejects(p=>p.archive.projectRef='c'.repeat(20),/source_project_mismatch/);
    await rejects(p=>p.target.sourceProjectRefs=['c'.repeat(20)],/archive_source_not_authorized/);
    await rejects(p=>p.members[0].approved=false,/approved_member_mapping/);
    await rejects(p=>p.members[0].newAccessConfirmed=false,/empty_access_confirmation/);
    await rejects(p=>delete p.approvedAt,/archive_phase_approval/);
    await rejects(p=>delete p.activationApprovedAt,/archive_phase_approval/,['--apply','--activate']);
    await rejects(p=>p.code.sha256='f'.repeat(64),/archive_code_package_mismatch/);
    await rejects(p=>p.code.packageId='not-an-id',/archive_code_package_mismatch/);
    await rejects(p=>p.backup.targetEnvironmentId=randomUUID(),/archive_target_backup_required/);
    await rejects(p=>p.backup.projectRef=ref,/archive_target_backup_required/);
    await rejects(p=>delete p.backup.restoredAt,/archive_target_backup_required/);
    await rejects(p=>p.backup.sha256='f'.repeat(64),/archive_target_backup_mismatch/);
    fs.writeFileSync(archivePath,Buffer.concat([bytes,Buffer.from(' ')]));
    await assert.rejects(main([file,'--apply'],env,neverConnect),/archive_hash_mismatch/);assert.equal(clientCreations,0);fs.writeFileSync(archivePath,bytes);
    fs.chmodSync(file,0o644);await assert.rejects(main([file],env,neverConnect),/archive_plan_requires_mode_600/);fs.chmodSync(file,0o600);
    const link=path.join(scratch,'link.json');fs.symlinkSync(file,link);await assert.rejects(main([link],env,neverConnect),/archive_plan_requires_mode_600/);
    // A source credential cannot be used as a fallback for the target connection.
    await assert.rejects(main([file],{SPHERIER_SOURCE_DATABASE_URL:url},neverConnect),/archive_target_connection_required/);
    await assert.rejects(main([file],{SPHERIER_TARGET_DATABASE_URL:`postgresql://postgres:x@db.${ref}.supabase.co/postgres`},neverConnect),/archive_target_connection_mismatch/);
    assert.equal(clientCreations,0);
    const report=aggregate({mode:'simulation',operation:'import_archive_pending',members:[{importId:plan.members[0].importId,memberIndex:0,status:'would_import_pending',counts:{snapshots:0,notes:0}}]},
      {archiveSha256:sha(bytes),exportedAt:plan.archive.exportedAt},plan);
    assert.equal(report.members,1);assert.equal(report.sourceWritesFenced,false);assert.equal(report.sourceLinksRouted,false);
    for(const value of [plan.members[0].sourceId,plan.members[0].importId,target.environmentId,'fake-test-password'])assert(!JSON.stringify(report).includes(value));
    assert.equal(errorCode(new Error('Password or private path must not appear')),'archive_admin_operation_failed');
    assert.equal(errorCode(Object.assign(new Error('archive_hash_mismatch'),{archiveImportError:true})),'archive_hash_mismatch');
    console.log('CLI archive : simulation par défaut, phases séparées, plan 0600, acceptation archive, code figé, sauvegarde cible restaurée, TLS vérifié, refus avant connexion et sortie sans données personnelles : OK');
  }finally{fs.rmSync(scratch,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
