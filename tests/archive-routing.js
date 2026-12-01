'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {mappingHash,validateArchiveRouting,createArchiveSourceGate}=require('../members/archive-routing');
const {wrap}=require('../members/source-handler');
const member=randomUUID(),target=randomUUID(),prospect=randomUUID(),origin='https://spherier-coachs-membres-pyxis.netlify.app';
const config={kind:'legacy',environmentId:randomUUID(),siteUrl:'https://spherier-coachs.netlify.app',projectRef:'a'.repeat(20),destinationOrigins:[origin],archiveRouting:{mode:'verified-export',destinationOrigin:origin,draftPolicy:'server',mappings:[{sourceId:member,targetId:target}],verification:{kind:'archive-import-active',batchId:randomUUID(),checkedAt:'2026-12-01T13:00:00Z',exportedAt:'2026-11-30T18:48:31.686Z',exportSha256:'a'.repeat(64)}}};
config.archiveRouting.verification.mappingSha256=mappingHash(config.archiveRouting.mappings);
const client=new Proxy({},{get(){throw Error('No source database calls are allowed');}});
const get=id=>({httpMethod:'GET',queryStringParameters:{uuid:id}});
const post=id=>({httpMethod:'POST',body:JSON.stringify({uuid:id,texte:'Texte local'})});
(async()=>{
 const route=wrap({name:'member-route',client,config});
 const moved=await route(get(member));assert.equal(moved.statusCode,200);assert.equal(JSON.parse(moved.body).destination,origin+'/?c='+target);assert.equal(JSON.parse(moved.body).draftPolicy,'server');assert.equal(moved.headers['Cache-Control'],'no-store');
 const other=await route(get(prospect));assert.equal(JSON.parse(other.body).status,'legacy');assert(!other.body.includes(member));assert(!other.body.includes(target));
 assert.equal((await route(get('not-a-uuid'))).statusCode,400);assert.equal((await route(post(member))).statusCode,405);
 for(const name of ['state','history','note','snapshot']){
  let called=0;const api=wrap({name,client,config,handler:async()=>{called++;return {statusCode:200,body:'ok'};}});
  assert.equal((await api(name==='note'||name==='snapshot'?post(member):get(member))).statusCode,428);assert.equal(called,0);
  assert.equal((await api(name==='note'||name==='snapshot'?post(prospect):get(prospect))).statusCode,200);assert.equal(called,1);
 }
 const rejects=(change,pattern)=>{const copy=structuredClone(config);change(copy);assert.throws(()=>validateArchiveRouting(copy),pattern);};
 rejects(c=>c.archiveRouting.verification.kind='unverified',/verification_required/);
 rejects(c=>c.archiveRouting.destinationOrigin='https://evil.example',/destination_invalid/);
 rejects(c=>c.archiveRouting.mappings[0].targetId=randomUUID(),/mapping_changed/);
 rejects(c=>c.archiveRouting.mappings.push({...c.archiveRouting.mappings[0]}),/mapping_duplicate/);
 rejects(c=>c.archiveRouting.mappings=[],/mappings_required/);
 rejects(c=>c.archiveRouting.draftPolicy='merge',/destination_invalid/);
 assert.equal(await createArchiveSourceGate({config})(post(prospect),{write:true}),null);
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'spherier-archive-package-'));
 try{
  const built=require('../members/prepare').prepareLegacy({source:config,destination:path.join(scratch,'legacy')});
  assert.equal(require('../scripts/netlify/verify-package').verifyPackage(built.directory).kind,'lead-magnet');
  assert(!fs.existsSync(path.join(built.directory,'admin/source-barrier.sql')));
  const receipt=JSON.parse(fs.readFileSync(path.join(built.directory,'admin/archive-routing.json')));
  assert.equal(receipt.sourceWritesFenced,false);assert.equal(receipt.databaseMigrationRequired,false);
  for(const name of fs.readdirSync(path.join(built.directory,'public'))){
   const bytes=fs.readFileSync(path.join(built.directory,'public',name),'utf8');
   assert(!bytes.includes(member)&&!bytes.includes(target),'Liste des liens personnelle exposée');
  }
  fs.symlinkSync(path.resolve(__dirname,'../node_modules'),path.join(built.directory,'node_modules'),'dir');
  const {zipFunctions}=await import('@netlify/zip-it-and-ship-it');
  const entries=await zipFunctions(path.join(built.directory,'netlify/functions'),path.join(scratch,'bundled'),{basePath:built.directory,archiveFormat:'none'});
  assert(entries.some(e=>e.name==='member-route'));assert(entries.some(e=>e.name==='access'));
 }finally{fs.rmSync(scratch,{recursive:true,force:true});}
 console.log('Orientation depuis export : membre protégé par HTTP428, prospect inchangé, destination bornée, aucune requête source, empreinte du lot et priorité serveur : OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
