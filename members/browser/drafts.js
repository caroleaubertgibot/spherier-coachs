(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.SpherierDraftTransfer=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 function kind(key,id){
  if(key===`spherier-v2-brouillon-${id}`)return {type:'assessment'};
  const prefix=`spherier-v2-note-${id}-`;
  if(key.startsWith(prefix)){
   const code=key.slice(prefix.length);
   if(/^[A-Za-z0-9_-]{1,64}$/.test(code)&&!code.endsWith('-base'))return {type:'note',code};
  }
  return null;
 }
 function validate(message,targetId){
  if(!message||message.type!=='spherier-drafts'||!UUID.test(message.sourceId||'')||message.targetId!==targetId||
    !UUID.test(targetId)||!Array.isArray(message.records)||message.records.length>300||JSON.stringify(message).length>2000000)throw Error('Brouillons invalides');
  const keys=new Set();
  for(const record of message.records){
   const type=record&&typeof record.key==='string'&&kind(record.key,message.sourceId);
   if(!type||typeof record.value!=='string'||keys.has(record.key))throw Error('Brouillon non reconnu');
   keys.add(record.key);
   if(type.type==='note'&&record.value.length>12000)throw Error('Note trop longue');
   if(type.type==='assessment'){
    const parsed=JSON.parse(record.value);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!parsed.levels||typeof parsed.levels!=='object'||Array.isArray(parsed.levels))throw Error('Réponses invalides');
   }
  }
  return message.records;
 }
 function collect(storage,id){
  if(!UUID.test(id))throw Error('Lien invalide');
  const records=[];
  for(let i=0;i<storage.length;i++){
   const key=storage.key(i);
   if(kind(key,id))records.push({key,value:storage.getItem(key)});
   // New staging drafts may belong to separate browser tabs. Never choose one silently.
   if(((key.startsWith(`spherier-v2-note-${id}-`)||key.startsWith(`spherier-v2-brouillon-${id}:`))&&key.includes(':onglet:')&&!key.endsWith('-base'))||
      key.startsWith(`spherier-suivi-practice-v1-${id}`)||key.startsWith(`spherier-bilan-v1-${id}`)){
    throw Error('Du travail reste dans un onglet de recette. Garde cet onglet ouvert et contacte l’équipe du club avant de poursuivre le transfert.');
   }
   if(key.startsWith(`spherier-journal-v1-${id}`)){
    const entry=JSON.parse(storage.getItem(key));
    if(!entry||entry.outbox?.length||Object.values(entry.drafts||{}).some(d=>d.text?.trim()))throw Error('Une entrée du journal reste sur cet appareil. Garde cet onglet ouvert et contacte l’équipe du club avant de poursuivre le transfert.');
   }
  }
  validate({type:'spherier-drafts',sourceId:id,targetId:id,records},id);return records;
 }
 function destinationKey(record,sourceId,targetId){return record.key.replace(sourceId,targetId);}
 function stage(storage,message){
  validate(message,message.targetId);
  const before=[];
  for(const r of message.records){
   const key=destinationKey(r,message.sourceId,message.targetId),value=storage.getItem(key);
   if(value!==null&&value!==r.value)throw Error('Un autre brouillon est déjà présent sur cet appareil. Enregistre-le dans ton espace membre avant de reprendre ce transfert.');
   before.push({key,value});
  }
  try{
   for(const r of message.records){const key=destinationKey(r,message.sourceId,message.targetId);storage.setItem(key,r.value);if(storage.getItem(key)!==r.value)throw Error('Stockage indisponible');}
  }catch(error){for(const r of before){try{if(r.value===null)storage.removeItem(r.key);else storage.setItem(r.key,r.value);}catch{/* Keep source intact when the receiver cannot persist. */}}throw error;}
 }
 function acknowledge(storage,records){
  for(const r of records)if(storage.getItem(r.key)===r.value)storage.removeItem(r.key);
 }
 return {UUID,kind,validate,collect,destinationKey,stage,acknowledge};
});
