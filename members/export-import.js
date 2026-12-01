'use strict';

// Archive imports are deliberately separate from a connected-source migration.
// No source connection, SQL file, source freeze or routing operation is accepted.
const {createHash}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {validateSourceExport,columns}=require('./source-export');
const {validateTarget,UUID}=require('./runtime');
const {TABLES,fingerprint}=require('./migration');
const preparedArchives=new WeakMap();
const DATE_FORMAT='YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
const dates={snapshots:['cree_le'],notes:['cree_le','maj_le'],journal_entries:['cree_le'],tour_completions:['completed_at']};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const fail=code=>{const error=new Error(code);error.archiveImportError=true;throw error;};
const q=name=>{if(!/^[a-z_]+$/.test(name))fail('invalid_internal_identifier');return '"'+name+'"';};
const dateSql=value=>`to_char(${value} at time zone 'UTC','${DATE_FORMAT}')`;
const fixedSchema=`create table snapshots(id uuid primary key,client_id uuid not null,cree_le timestamptz not null,libelle text,blob jsonb not null);
create table notes(id uuid primary key,client_id uuid not null,code text not null,texte text not null,cree_le timestamptz not null,maj_le timestamptz not null,revision bigint not null default 1,unique(client_id,code));`;

async function insertRows(db,table,rows){
  for(const row of rows){
    const keys=Object.keys(row);
    await db.query(`insert into public.${q(table)} (${keys.map(q).join(',')}) values (${keys.map((_,i)=>'$'+(i+1)).join(',')})`,keys.map(k=>row[k]!==null&&typeof row[k]==='object'?JSON.stringify(row[k]):row[k]));
  }
}
async function readRows(db,table,clientId){
  const datePairs=dates[table].flatMap(name=>["'"+name+"'",dateSql('t.'+q(name))]).join(',');
  return (await db.query(`select to_jsonb(t)||jsonb_build_object(${datePairs}) as row from public.${q(table)} t where client_id=$1`,[clientId])).rows.map(r=>r.row);
}
async function readMember(db,id){
  const result={};for(const table of TABLES)result[table]=await readRows(db,table,id);return result;
}
function memberPlan(raw,index){
  if(!raw||raw.approved!==true||!UUID.test(raw.sourceId||'')||!UUID.test(raw.targetId||raw.sourceId||'')||!UUID.test(raw.importId||''))fail('approved_member_mapping_required');
  return {sourceId:raw.sourceId.toLowerCase(),targetId:(raw.targetId||raw.sourceId).toLowerCase(),importId:raw.importId.toLowerCase(),index,
    auditMatchApproved:raw.auditMatchApproved===true,newAccessConfirmed:raw.newAccessConfirmed===true};
}

async function prepareArchiveImport({archiveBytes,expectedSha256,sourceProjectRef,targetIdentity,members}={}){
  if(!(Buffer.isBuffer(archiveBytes)||archiveBytes instanceof Uint8Array)||!/^[a-f0-9]{64}$/.test(expectedSha256||''))fail('archive_bytes_and_pinned_hash_required');
  const bytes=Buffer.from(archiveBytes);
  if(hash(bytes)!==expectedSha256)fail('archive_hash_mismatch');
  let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail('invalid_archive_json');}
  const validation=validateSourceExport(data,{projectRef:sourceProjectRef});
  validateTarget(targetIdentity);
  const targetConfig=structuredClone(targetIdentity),refs=targetConfig.sourceProjectRefs;
  if(new Set(refs).size!==refs.length||!refs.includes(sourceProjectRef))fail('archive_source_not_authorized');
  if(!Array.isArray(members)||!members.length)fail('explicit_member_selection_required');
  const selected=members.map(memberPlan);
  for(const key of ['sourceId','targetId','importId'])if(new Set(selected.map(m=>m[key])).size!==selected.length)fail('duplicate_member_mapping');
  // Only a fixed local schema is executed. All archive values use parameters.
  // PostgreSQL canonicalizes UUIDs/timestamps without losing microseconds.
  const local=new PGlite();let exportedAt;
  try{
    await local.exec(fixedSchema);
    for(const table of Object.keys(columns))await insertRows(local,table,data[table]);
    exportedAt=(await local.query(`select ${dateSql('$1::timestamptz')} as value`,[validation.exportedAt])).rows[0].value;
    for(const member of selected){
      const saved={snapshots:await readRows(local,'snapshots',member.sourceId),notes:await readRows(local,'notes',member.sourceId),journal_entries:[],tour_completions:[]};
      member.empty=!saved.snapshots.length&&!saved.notes.length;
      if(member.empty?!member.newAccessConfirmed:!member.auditMatchApproved)fail(member.empty?'empty_access_confirmation_required':'audit_match_approval_required');
      member.data=Object.fromEntries(TABLES.map(table=>[table,saved[table].map(row=>({...row,client_id:member.targetId}))]));
      member.fingerprint=fingerprint(member.data);
    }
  }catch(error){if(error.archiveImportError)throw error;fail('archive_normalization_failed');}
  finally{await local.close();}
  const prepared=Object.freeze({mode:'archive',archiveSha256:expectedSha256,sourceProjectRef,exportedAt,selectedMembers:selected.length,
    sourceWritesFenced:false,sourceLinksRouted:false});
  preparedArchives.set(prepared,{targetIdentity:targetConfig,members:selected,sourceProjectRef,sha256:expectedSha256,exportedAt});
  return prepared;
}

function context(prepared){const value=preparedArchives.get(prepared);if(!value)fail('prepared_archive_required');return value;}
async function targetIdentity(db,expected){
  const row=(await db.query('select environment_id::text,project_ref from spherier_members.identity where singleton')).rows[0];
  if(row?.environment_id!==expected.environmentId||row?.project_ref!==expected.projectRef)fail('archive_target_identity_mismatch');
}
async function transaction(db,apply,fn){
  await db.query(apply?'begin':'begin isolation level repeatable read read only');
  try{const result=await fn();await db.query('commit');return result;}
  catch(error){try{await db.query('rollback');}catch{/* Preserve the original failure. */}throw error;}
}
const summary=(ctx,member,status)=>({memberIndex:member.index,importId:member.importId,status,mode:'archive',archiveSha256:ctx.sha256,
  sourceProjectRef:ctx.sourceProjectRef,exportedAt:ctx.exportedAt,sourceWritesFenced:false,sourceLinksRouted:false,
  newAccess:member.empty,counts:Object.fromEntries(TABLES.map(t=>[t,member.data[t].length])),fingerprints:structuredClone(member.fingerprint)});

async function inspect(db,ctx,member){
  const receipts=(await db.query(`select to_jsonb(t)||jsonb_build_object('archive_exported_at',${dateSql('t.archive_exported_at')}) as row
    from spherier_members.archive_imports t where import_id=$1 or target_id=$2 or (source_project_ref=$3 and source_id=$4)`,[member.importId,member.targetId,ctx.sourceProjectRef,member.sourceId])).rows.map(r=>r.row);
  const access=(await db.query('select status,activated_at from public.member_access where client_id=$1',[member.targetId])).rows[0];
  if(receipts.length){
    const r=receipts[0];
    if(receipts.length!==1||r.import_id!==member.importId||r.source_project_ref!==ctx.sourceProjectRef||r.source_id!==member.sourceId||r.target_id!==member.targetId||
      r.archive_sha256!==ctx.sha256||r.archive_exported_at!==ctx.exportedAt||r.import_mode!=='archive'||r.source_writes_fenced!==false||r.source_links_routed!==false||!same(r.fingerprint,member.fingerprint))fail('archive_receipt_collision');
    if(r.activated_at){
      if(!access?.activated_at||!['active','suspended'].includes(access.status))fail('archive_activated_access_inconsistent');
      // The member may have new work. Never compare it to or replace it with an old archive.
      return {status:'already_activated',accessStatus:access.status};
    }
    if(access?.status!=='pending'||access.activated_at)fail('archive_pending_access_inconsistent');
    if(!same(fingerprint(await readMember(db,member.targetId)),member.fingerprint))fail('archive_pending_copy_changed');
    return {status:'already_pending'};
  }
  if(access)fail('archive_existing_target');
  const existing=await readMember(db,member.targetId);
  if(TABLES.some(t=>existing[t].length)||(await db.query('select migration_id from spherier_members.imports where target_id=$1',[member.targetId])).rows.length)fail('archive_existing_target');
  // Detect row identifiers already owned by another member before attempting an insert.
  for(const table of ['snapshots','notes']){
    const ids=member.data[table].map(r=>r.id);
    if(ids.length&&(await db.query(`select id from public.${q(table)} where id=any($1::uuid[]) limit 1`,[ids])).rows.length)fail('archive_row_collision');
  }
  return {status:'absent'};
}
async function run({target,prepared,apply=false,approved=false,activate=false,importIds,after=async()=>{}}){
  const ctx=context(prepared);
  if(typeof apply!=='boolean'||typeof approved!=='boolean')fail('explicit_archive_mode_required');
  if(activate&&apply&&!approved)fail('explicit_activation_approval_required');
  if(importIds!==undefined&&(!Array.isArray(importIds)||!importIds.length||new Set(importIds).size!==importIds.length||importIds.some(id=>!ctx.members.some(m=>m.importId===id))))fail('invalid_archive_member_selection');
  const members=importIds===undefined?ctx.members:ctx.members.filter(m=>importIds.includes(m.importId));
  const results=[];
  try{
    for(const member of members){
      const result=await transaction(target,apply,async()=>{
        await targetIdentity(target,ctx.targetIdentity);
        if(apply)await target.query("select pg_advisory_xact_lock(hashtextextended('spherier:access:'||$1::text,0))",[member.targetId]);
        const state=await inspect(target,ctx,member);
        if(state.status==='already_activated')return {...summary(ctx,member,state.status),accessStatus:state.accessStatus};
        if(activate){
          if(state.status!=='already_pending')fail('archive_pending_import_required');
          if(!apply)return summary(ctx,member,'would_activate');
          const updated=await target.query("update public.member_access set status='active',activated_at=clock_timestamp() where client_id=$1 and status='pending' and activated_at is null returning client_id",[member.targetId]);
          if(updated.rows.length!==1)fail('archive_activation_refused');
          await target.query('update spherier_members.archive_imports set activated_at=clock_timestamp() where import_id=$1 and activated_at is null',[member.importId]);
          await after('before_activation_commit',summary(ctx,member,'activating'));
          return summary(ctx,member,'activated');
        }
        if(state.status==='already_pending')return summary(ctx,member,state.status);
        if(!apply)return summary(ctx,member,'would_import_pending');
        await target.query("set local spherier.migration_admin='on'");
        await target.query("insert into public.member_access(client_id,status) values($1,'pending')",[member.targetId]);
        for(const table of ['snapshots','notes'])await insertRows(target,table,member.data[table]);
        if(!same(fingerprint(await readMember(target,member.targetId)),member.fingerprint))fail('archive_copy_mismatch');
        await target.query(`insert into spherier_members.archive_imports(import_id,source_project_ref,source_id,target_id,archive_sha256,archive_exported_at,fingerprint)
          values($1,$2,$3,$4,$5,$6,$7)`,[member.importId,ctx.sourceProjectRef,member.sourceId,member.targetId,ctx.sha256,ctx.exportedAt,JSON.stringify(member.fingerprint)]);
        await after('before_import_commit',summary(ctx,member,'importing'));
        return summary(ctx,member,'imported_pending');
      });
      results.push(result);
      if(apply)await after(activate?'activated':'imported',result);
    }
  }catch(error){if(error.archiveImportError)throw error;fail('archive_target_operation_failed');}
  return {mode:apply?'applied':'simulation',operation:activate?'activate_archive':'import_archive_pending',sourceWritesFenced:false,sourceLinksRouted:false,members:results};
}
const importArchive=options=>run({...options,activate:false});
const activateArchive=options=>run({...options,activate:true});
async function buildArchiveRouting({target,prepared,batchId}){
  if(!UUID.test(batchId||''))fail('archive_routing_batch_required');
  const ctx=context(prepared),checked=await importArchive({target,prepared});
  if(checked.members.some(member=>member.status!=='already_activated'||member.accessStatus!=='active'))fail('archive_routing_requires_active_members');
  const mappings=ctx.members.map(({sourceId,targetId})=>({sourceId,targetId}));
  return {mode:'verified-export',destinationOrigin:ctx.targetIdentity.siteUrl,draftPolicy:'server',mappings,
    verification:{kind:'archive-import-active',batchId,checkedAt:new Date().toISOString(),exportedAt:ctx.exportedAt,
      exportSha256:ctx.sha256,mappingSha256:require('./archive-routing').mappingHash(mappings)}};
}
module.exports={prepareArchiveImport,importArchive,activateArchive,buildArchiveRouting};
