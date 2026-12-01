'use strict';
const {identity,transaction}=require('./migration');
const {UUID,ORIGIN,NETLIFY_ORIGIN}=require('./runtime');

// Advance a link already migrated to the current members service, after its
// account has moved again. Never re-import the obsolete assessment at this URL.
async function retargetMigratedMember({source,target,sourceIdentity,targetIdentity,
 intermediateIdentity,sourceId,targetId,migrationId,finalMigrationId,destinationOrigin,apply=false}){
 for(const value of [sourceId,targetId,migrationId,finalMigrationId,intermediateIdentity?.environmentId])if(!UUID.test(value||''))throw Error('Identifiant explicite requis');
 if(!NETLIFY_ORIGIN.test(destinationOrigin||'')||targetIdentity.siteUrl!==destinationOrigin||
    sourceIdentity.projectRef===targetIdentity.projectRef||intermediateIdentity.projectRef===targetIdentity.projectRef||
    !targetIdentity.sourceProjectRefs?.includes(intermediateIdentity.projectRef))throw Error('Destination finale incompatible');
 await identity(source,'spherier_handoff',sourceIdentity);await identity(target,'spherier_members',targetIdentity);
 const receipt=(await target.query('select * from spherier_members.imports where migration_id=$1',[finalMigrationId])).rows[0];
 if(!receipt?.activated_at||receipt.source_environment!==intermediateIdentity.environmentId||receipt.source_id!==targetId||receipt.target_id!==targetId)throw Error('Transfert final non activé ou incompatible');
 if((await target.query('select status from public.member_access where client_id=$1',[targetId])).rows[0]?.status!=='active')throw Error('Accès final inactif');
 return transaction(source,async()=>{
  if(apply){
   await source.query("select pg_advisory_xact_lock(hashtextextended('spherier:transfer:'||$1::text,0))",[sourceId]);
   await source.query("select pg_advisory_xact_lock(hashtextextended('spherier:handoff:'||$1::text,0))",[sourceId]);
  }
  const route=(await source.query('select * from public.member_routes where source_id=$1'+(apply?' for update':''),[sourceId])).rows[0];
  if(!route||route.status!=='migrated'||route.target_id!==targetId||route.migration_id!==migrationId||
    ![ORIGIN,destinationOrigin].includes(route.destination_origin))throw Error('Ancien lien incompatible');
  if(apply&&route.destination_origin!==destinationOrigin){
   await source.query('update public.member_routes set destination_origin=$1 where source_id=$2',[destinationOrigin,sourceId]);
  }
  return {mode:apply?'applied':'simulation',status:route.destination_origin===destinationOrigin?'already_routed':apply?'routed':'route_verified',dataCopied:false};
 },{readOnly:!apply});
}
module.exports={retargetMigratedMember};
