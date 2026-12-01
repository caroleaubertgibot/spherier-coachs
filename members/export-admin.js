#!/usr/bin/env node
'use strict';
// Dedicated archive CLI. Default: read-only simulation. No source connection.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {Client}=require('pg');
const {UUID,validateTarget}=require('./runtime');
const {prepareArchiveImport,importArchive,activateArchive}=require('./export-import');
const ROOT=path.resolve(__dirname,'..');
const CODE_FILES=['members/export-admin.js','members/export-import.js','members/source-export.js','members/migration.js','members/runtime.js','members/archive-routing.js','members/sql/export-import.sql','package-lock.json'].sort();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
function fail(code){const error=new Error(code);error.archiveImportError=true;throw error;}
function errorCode(error){return error.archiveImportError&&/^[a-z][a-z0-9_]*$/.test(error.message)?error.message:'archive_admin_operation_failed';}
function codeIdentity(){
  const files=Object.fromEntries(CODE_FILES.map(file=>[file,sha(fs.readFileSync(path.join(ROOT,file)))]));
  return {sha256:sha(JSON.stringify(files)),files};
}
function parseArgs(args){
  if(!Array.isArray(args)||args.some(arg=>typeof arg!=='string'))fail('archive_admin_usage');
  const flags=args.filter(arg=>arg.startsWith('--')),files=args.filter(arg=>!arg.startsWith('--'));
  if(files.length!==1||flags.some(flag=>!['--apply','--activate'].includes(flag))||new Set(flags).size!==flags.length)fail('archive_admin_usage');
  const apply=flags.includes('--apply'),activate=flags.includes('--activate');
  if(activate&&!apply)fail('archive_activation_requires_apply');
  return {file:files[0],apply,activate};
}
function connectionOptions(value,identity){
  let url;try{url=new URL(value||'');}catch{fail('archive_target_connection_required');}
  const direct=url.hostname===`db.${identity.projectRef}.supabase.co`;
  const pool=url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username)==='postgres.'+identity.projectRef;
  if(!['postgres:','postgresql:'].includes(url.protocol)||(!direct&&!pool)||url.pathname!=='/postgres'||url.hash)fail('archive_target_connection_mismatch');
  // URL sslmode overrides pg's TLS object. Always use certificate verification.
  for(const key of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(key);
  if([...url.searchParams].length)fail('archive_target_connection_options_refused');
  const ssl={rejectUnauthorized:true};
  if(identity.caFile){if(typeof identity.caFile!=='string')fail('archive_target_ca_invalid');ssl.ca=fs.readFileSync(identity.caFile,'utf8');}
  return {connectionString:url.toString(),ssl,connectionTimeoutMillis:15000,statement_timeout:60000};
}
async function loadPlan(file,{apply=false,activate=false}={}){
  const location=path.resolve(file),stat=fs.lstatSync(location);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o777)!==0o600)fail('archive_plan_requires_mode_600');
  const plan=JSON.parse(fs.readFileSync(location,'utf8'));
  if(plan?.format!=='spherier-archive-cutover-v1'||!plan.archive||!plan.cutover)fail('archive_plan_format_invalid');
  const allowed=['format','archive','cutover','target','members','approvedAt','activationApprovedAt','code','backup'];
  if(Object.keys(plan).some(key=>!allowed.includes(key)))fail('archive_plan_fields_invalid');
  if(plan.cutover.accepted!==true||plan.cutover.mode!=='archive'||plan.cutover.sourceWritesFenced!==false||plan.cutover.sourceLinksRouted!==false||
    plan.cutover.archiveSha256!==plan.archive.sha256)fail('archive_cutover_acceptance_required');
  validateTarget(plan.target);
  const local=filePath=>{if(typeof filePath!=='string'||!filePath)fail('archive_local_file_required');return path.resolve(path.dirname(location),filePath);};
  const archiveBytes=fs.readFileSync(local(plan.archive.path));
  if(!/^[a-f0-9]{64}$/.test(plan.archive.sha256||'')||sha(archiveBytes)!==plan.archive.sha256)fail('archive_hash_mismatch');
  // Pin the human-approved date too. Full export validation happens below.
  let exportedAt;try{exportedAt=JSON.parse(archiveBytes.toString('utf8'))._meta?.exporte_le;}catch{fail('invalid_archive_json');}
  if(!validDate(plan.archive.exportedAt)||plan.archive.exportedAt!==exportedAt)fail('archive_export_date_mismatch');
  if(apply){
    if(!validDate(plan.approvedAt)||(activate&&!validDate(plan.activationApprovedAt)))fail('archive_phase_approval_required');
    if(!UUID.test(plan.code?.packageId||'')||!/^[a-f0-9]{64}$/.test(plan.code?.sha256||'')||plan.code.sha256!==codeIdentity().sha256)fail('archive_code_package_mismatch');
    const backup=plan.backup;
    if(!validDate(backup?.restoredAt)||backup.targetEnvironmentId!==plan.target.environmentId||backup.projectRef!==plan.target.projectRef||!/^[a-f0-9]{64}$/.test(backup.sha256||''))fail('archive_target_backup_required');
    if(sha(fs.readFileSync(local(backup.archivePath)))!==backup.sha256)fail('archive_target_backup_mismatch');
  }
  const prepared=await prepareArchiveImport({archiveBytes,expectedSha256:plan.archive.sha256,sourceProjectRef:plan.archive.projectRef,targetIdentity:plan.target,members:plan.members});
  return {plan,prepared};
}
function aggregate(result,prepared,plan){
  const statuses={};let snapshots=0,notes=0;
  for(const member of result.members){statuses[member.status]=(statuses[member.status]||0)+1;snapshots+=member.counts.snapshots;notes+=member.counts.notes;}
  return {mode:result.mode,operation:result.operation,members:result.members.length,statuses,archiveRows:{snapshots,notes},
    archiveSha256:prepared.archiveSha256,exportedAt:prepared.exportedAt,codePackageSha256:plan.code?.sha256||null,
    sourceWritesFenced:false,sourceLinksRouted:false};
}
async function main(args=process.argv.slice(2),env=process.env,{createClient=options=>new Client(options)}={}){
  const mode=parseArgs(args),{plan,prepared}=await loadPlan(mode.file,mode);
  // All archive, membership, approvals, code and backup checks precede connection.
  const target=createClient(connectionOptions(env.SPHERIER_TARGET_DATABASE_URL,plan.target));
  try{
    await target.connect();
    const result=await(mode.activate?activateArchive({target,prepared,apply:true,approved:true}):importArchive({target,prepared,apply:mode.apply}));
    return aggregate(result,prepared,plan);
  }finally{await target.end();}
}
if(require.main===module)main().then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(errorCode(error));process.exitCode=1;});
module.exports={parseArgs,connectionOptions,codeIdentity,loadPlan,aggregate,main,errorCode};
