#!/usr/bin/env node
'use strict';
// Connection URLs and passwords come only from process environment, never CLI args.
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {Client}=require('pg');
const {migrate,cancel}=require('./migration');
function connection(name,identity,ca){
 const url=new URL(process.env[name]||'');
 const direct=url.hostname===`db.${identity.projectRef}.supabase.co`;
 const pool=url.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(url.username)==='postgres.'+identity.projectRef;
 if(!['postgres:','postgresql:'].includes(url.protocol)||(!direct&&!pool)||url.pathname!=='/postgres')throw Error('Connexion Supabase incompatible');
 // pg lets sslmode in the URL override ssl options; require our verified TLS settings.
 for(const key of ['sslmode','sslrootcert','sslcert','sslkey'])url.searchParams.delete(key);
 return new Client({connectionString:url.toString(),ssl:{rejectUnauthorized:true,...(ca?{ca:fs.readFileSync(ca,'utf8')}:{})},connectionTimeoutMillis:15000,statement_timeout:60000});
}
async function main(){
 const args=process.argv.slice(2),apply=args.includes('--apply'),cancelMode=args.includes('--cancel');
 const file=args.find(a=>!a.startsWith('--'));
 if(!file||args.some(a=>a.startsWith('--')&&!['--apply','--cancel'].includes(a)))throw Error('Usage : node members/admin.js fichier-prive.json [--apply] [--cancel]');
 if(fs.statSync(file).mode&0o077)throw Error('Le fichier administratif doit être privé (chmod 600)');
 const plan=JSON.parse(fs.readFileSync(file,'utf8'));
 if(apply){
  if(!plan.approvedAt||!plan.member?.approved||(!plan.member.auditMatchApproved&&!plan.member.newAccessConfirmed)||!plan.backup?.restoredAt||plan.backup.sourceEnvironmentId!==plan.source.environmentId)throw Error('Validation du membre, correspondance de son audit et sauvegarde restaurée requises');
  const actual=createHash('sha256').update(fs.readFileSync(plan.backup.archivePath)).digest('hex');
  if(actual!==plan.backup.sha256)throw Error('Sauvegarde incohérente');
 }
 if(cancelMode&&!apply)throw Error('L’annulation exige --apply');
 const source=connection('SPHERIER_SOURCE_DATABASE_URL',plan.source,plan.source.caFile);
 const target=connection('SPHERIER_TARGET_DATABASE_URL',plan.target,plan.target.caFile);
 try{
  await source.connect();await target.connect();
  const options={source,target,sourceIdentity:plan.source,targetIdentity:plan.target,sourceId:plan.member.sourceId,targetId:plan.member.targetId,migrationId:plan.member.migrationId,destinationOrigin:plan.destinationOrigin||plan.target.siteUrl,apply,allowEmptySource:plan.member.newAccessConfirmed===true};
  console.log(JSON.stringify(await(cancelMode?cancel(options):migrate(options))));
 }finally{await source.end();await target.end();}
}
if(require.main===module)main().catch(()=>{console.error('Opération interrompue. Aucun détail personnel affiché. Vérifier les identités, la validation et les reçus avant reprise.');process.exitCode=1;});
module.exports={connection};
