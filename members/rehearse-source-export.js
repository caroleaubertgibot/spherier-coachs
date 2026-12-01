'use strict';

const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {validateSourceExport,columns}=require('./source-export');
const {TABLES,exportMember,normalize,fingerprint,migrate}=require('./migration');
const {verifyTransfer}=require('./verify-transfer');
const {destinationConstraint}=require('./handoff-destinations');
const root=path.resolve(__dirname,'..');
const quote=s=>{if(!/^[a-z_]+$/.test(s))throw Error('invalid_sql_identifier');return '"'+s+'"';};
async function insertRows(db,table,rows){
  const name=table.split('.').map(quote).join('.');
  for(const row of rows){const keys=Object.keys(row);await db.query(`insert into ${name} (${keys.map(quote).join(',')}) values (${keys.map((_,i)=>'$'+(i+1)).join(',')})`,keys.map(k=>row[k]&&typeof row[k]==='object'?JSON.stringify(row[k]):row[k]));}
}
async function rows(db,table){return (await db.query('select to_jsonb(t) r from '+table.split('.').map(quote).join('.')+' t')).rows.map(x=>x.r);}

// Every write below is made to in-memory databases. This function accepts no
// connection string and cannot open a live database or activate a real account.
async function rehearseSourceExport({data,schema,projectRef,roster,reference,destinationBuildDirectory,destinationIdentity,destinationData,onProgress=()=>{}}){
  const validation=validateSourceExport(data,{projectRef});
  const source=new PGlite(),target=new PGlite();
  const sourceIdentity={projectRef,environmentId:randomUUID()};
  const report={mode:'isolated-offline-rehearsal',productionWrites:false,realAccountsActivated:false,source:validation,members:[],sourceIdentityIsTemporary:true};
  try{
    for(const db of [source,target])await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
    await source.exec(schema);
    await source.exec('begin');
    for(const table of Object.keys(columns))await insertRows(source,'public.'+table,data[table]);
    await source.exec('commit');
    const sourceBefore={snapshots:await rows(source,'public.snapshots'),notes:await rows(source,'public.notes'),journal_entries:[],tour_completions:[]};
    // Exported timestamp strings are interpreted by PostgreSQL, preserving their
    // microseconds. The source copy provides the canonical values for comparison.
    assert.equal(sourceBefore.snapshots.length,validation.counts.snapshots,'source_snapshot_count');
    assert.equal(sourceBefore.notes.length,validation.counts.notes,'source_note_count');
    for(const table of ['snapshots','notes']){
      const byId=new Map(sourceBefore[table].map(r=>[r.id,r]));
      for(const row of data[table]){
        const restored=byId.get(row.id);assert(restored,'restored_row_missing');
        for(const [key,value] of Object.entries(row))if(!['cree_le','maj_le'].includes(key))assert.deepEqual(restored[key],value,'restored_field_'+key);
      }
    }
    await source.exec('grant all on notes,snapshots to service_role;');
    await source.exec(fs.readFileSync(path.join(__dirname,'sql/source.sql'),'utf8'));
    await source.query("insert into spherier_handoff.identity(environment_id,project_ref,kind) values($1,$2,'legacy')",[sourceIdentity.environmentId,projectRef]);
    await source.exec(destinationConstraint({destinationOrigins:[destinationIdentity.siteUrl]}));
    await target.exec(fs.readFileSync(path.join(destinationBuildDirectory,'admin/initialize-empty-members.sql'),'utf8'));
    await target.exec("begin;set local spherier.migration_admin='on';");
    for(const table of ['public.member_access',...TABLES.map(t=>'public.'+t),'spherier_members.imports'])await insertRows(target,table,destinationData[table]||[]);
    await target.exec('commit');
    const activeBefore=(await rows(target,'public.member_access')).map(x=>x.client_id);
    const currentBefore=Object.fromEntries(await Promise.all(activeBefore.map(async id=>[id,fingerprint(await exportMember(target,id))])));
    assert(reference.competencies.every(c=>typeof c.id==='string'&&c.id),'invalid_reference_format');
    const referenceCodes=new Set(reference.competencies.map(c=>c.id));
    const selectedIds=new Set();
    const {composerEtat}=require(path.join(destinationBuildDirectory,'snapshot-v2.js'));
    for(const member of roster.members){
      const entry={name:member.name,matchMethod:member.method,candidates:member.candidates.length,auditMatchApproved:member.auditMatchApproved===true,identityConfirmationRequired:member.identityConfirmationRequired===true};
      report.members.push(entry);
      if(member.candidates.length!==1){entry.status='mapping_missing_or_ambiguous';continue;}
      const id=member.candidates[0].uuid;
      if(selectedIds.has(id))throw Error('duplicate_member_mapping');selectedIds.add(id);
      const original=await exportMember(source,id),expected=normalize(original,id);
      entry.snapshots=original.snapshots.length;entry.notes=original.notes.length;
      const emptySource=!entry.snapshots&&!entry.notes;
      if(emptySource&&member.newAccessConfirmed!==true){entry.status='no_saved_data_new_access_requires_confirmation';continue;}
      entry.newAccess=emptySource;
      if(activeBefore.includes(id))throw Error('existing_target_member_collision');
      const latest=original.snapshots.slice().sort((a,b)=>a.cree_le.localeCompare(b.cree_le)).at(-1);
      const levels=latest?.blob?.levels||{};
      entry.answers=Object.values(levels).filter(v=>Number(v)>0).length;
      entry.nonEmptyNotes=original.notes.filter(n=>n.texte.trim()).length;
      entry.unknownCodes=[...new Set([...Object.keys(levels),...original.notes.map(n=>n.code)].filter(code=>!referenceCodes.has(code)))];
      assert.equal(entry.unknownCodes.length,0,'incompatible_reference_codes');
      const options={source,target,sourceIdentity,targetIdentity:destinationIdentity,sourceId:id,targetId:id,migrationId:randomUUID(),destinationOrigin:destinationIdentity.siteUrl,allowEmptySource:member.newAccessConfirmed===true};
      assert.equal((await migrate(options)).mode,'simulation');
      // Rehearse a stop after copy, followed by resumption without duplication.
      await assert.rejects(migrate({...options,apply:true,after:async phase=>{if(phase==='imported')throw Error('expected_rehearsal_stop');}}),/expected_rehearsal_stop/);
      assert.deepEqual(fingerprint(await exportMember(target,id)),fingerprint(expected),'pending_copy_exact');
      await migrate({...options,apply:true});
      await migrate({...options,apply:true});
      const copied=await exportMember(target,id);
      assert.deepEqual(fingerprint(copied),fingerprint(expected),'copy_exact');
      for(const table of TABLES){const byId=new Map(copied[table].map(row=>[row.id||row.client_id,row]));for(const row of expected[table])assert.deepEqual(byId.get(row.id||row.client_id),row,'exact_row_'+table);}
      assert.equal((await verifyTransfer(options)).verified,true);
      if(latest){
        const before=composerEtat({referentiel:reference,snapshot:latest});
        const after=composerEtat({referentiel:reference,snapshot:copied.snapshots.find(s=>s.id===latest.id)});
        assert.deepEqual(after,before,'displayed_state_exact');
        for(const [code,level] of Object.entries(levels))assert.equal(after.computed.levels[code],level,'existing_answer_preserved');
        entry.activePriorities=after.snapshot.blob.selections?.current?.length??0;
        entry.backlog=after.snapshot.blob.selections?.later?.length??0;
      }
      entry.status='rehearsal_passed';entry.exactRows=true;entry.retryWithoutDuplicates=true;
      onProgress({name:entry.name,snapshots:entry.snapshots,notes:entry.notes,status:entry.status});
    }
    for(const id of activeBefore)assert.deepEqual(fingerprint(await exportMember(target,id)),currentBefore[id],'existing_target_preserved');
    const sourceAfter={snapshots:await rows(source,'public.snapshots'),notes:await rows(source,'public.notes'),journal_entries:[],tour_completions:[]};
    assert.deepEqual(fingerprint(sourceAfter),fingerprint(sourceBefore),'all_source_data_unchanged');
    for(const db of [source,target]){
      const security=(await db.query("select tablename,rowsecurity from pg_tables where schemaname='public' and tablename in ('snapshots','notes')")).rows;
      assert(security.length===2&&security.every(x=>x.rowsecurity),'rls_required');
      assert.equal((await db.query("select count(*)::int n from pg_policies where schemaname='public' and tablename in ('snapshots','notes')")).rows[0].n,0,'no_public_policy');
      await db.exec('set role anon');
      for(const table of ['snapshots','notes']){
        try{assert.equal((await db.query('select count(*)::int n from '+table)).rows[0].n,0,'anonymous_data_visible');}
        catch(error){if(error.code!=='42501')throw error;}
      }
      await db.exec('reset role');
    }
    report.allSourceRowsPreserved=true;report.existingDestinationMembersPreserved=true;report.rlsChecked=true;
    report.passed=report.members.filter(m=>m.status==='rehearsal_passed').length;
    report.withSavedData=report.members.filter(m=>m.status==='rehearsal_passed'&&!m.newAccess).length;
    report.newAccesses=report.members.filter(m=>m.status==='rehearsal_passed'&&m.newAccess).length;
    report.checkedAt=new Date().toISOString();return report;
  }finally{await source.close();await target.close();}
}
module.exports={rehearseSourceExport};
