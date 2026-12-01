'use strict';
// Routing for an explicitly accepted export cutover. It does not fence the old
// database or stop an old request that was already running before publication.
const {createHash}=require('node:crypto');
const {UUID,isMemberOrigin,uuidFrom,reply}=require('./runtime');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&Number.isFinite(Date.parse(value));
function mappingHash(mappings){
  return sha(JSON.stringify(mappings.map(({sourceId,targetId})=>({sourceId,targetId})).sort((a,b)=>a.sourceId.localeCompare(b.sourceId))));
}
function validateArchiveRouting(config){
  const routing=config?.archiveRouting;
  if(config?.kind!=='legacy'||config.siteUrl!=='https://spherier-coachs.netlify.app'||!/^[a-z]{20}$/.test(config.projectRef||''))throw Error('archive_source_invalid');
  if(routing?.mode!=='verified-export'||routing.draftPolicy!=='server'||!isMemberOrigin(routing.destinationOrigin)||!config.destinationOrigins?.includes(routing.destinationOrigin))throw Error('archive_destination_invalid');
  const proof=routing.verification;
  if(proof?.kind!=='archive-import-active'||!UUID.test(proof.batchId||'')||!date(proof.checkedAt)||!date(proof.exportedAt)||!/^[a-f0-9]{64}$/.test(proof.exportSha256||''))throw Error('archive_verification_required');
  if(!Array.isArray(routing.mappings)||!routing.mappings.length)throw Error('archive_mappings_required');
  const sources=new Set(),targets=new Set();
  for(const entry of routing.mappings){
    if(!entry||Object.keys(entry).sort().join(',')!=='sourceId,targetId'||!UUID.test(entry.sourceId||'')||!UUID.test(entry.targetId||'')||entry.sourceId!==entry.sourceId.toLowerCase()||entry.targetId!==entry.targetId.toLowerCase())throw Error('archive_mapping_invalid');
    if(sources.has(entry.sourceId)||targets.has(entry.targetId))throw Error('archive_mapping_duplicate');
    sources.add(entry.sourceId);targets.add(entry.targetId);
  }
  if(proof.mappingSha256!==mappingHash(routing.mappings))throw Error('archive_mapping_changed');
  return routing;
}
function createArchiveSourceGate({config}){
  const routing=validateArchiveRouting(config),routes=new Map(routing.mappings.map(r=>[r.sourceId,r.targetId]));
  return async(event,{write=false}={})=>{
    const id=uuidFrom(event);if(!id)return reply(400,'invalid_link','Lien personnel invalide.');
    const targetId=routes.get(id);
    if(!targetId)return write?null:reply(200,'legacy','',{status:'legacy'});
    return reply(write?428:200,'member_migrated','Ton espace membre est prêt. Ouvre ton lien personnel pour reprendre ton travail.',{
      status:'migrated',destination:routing.destinationOrigin+'/?c='+targetId,draftPolicy:'server',
    });
  };
}
module.exports={mappingHash,validateArchiveRouting,createArchiveSourceGate};
