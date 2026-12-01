const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const D=require('../members/browser/drafts');
const sourceId=randomUUID(),targetId=randomUUID(),key=`spherier-v2-note-${sourceId}-FON-01-01`;
function storage(values={}){const map=new Map(Object.entries(values));return {get length(){return map.size;},key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
const source=storage({[key]:'Texte récent',unrelated:'Privé'}),records=D.collect(source,sourceId);
assert.deepEqual(records,[{key,value:'Texte récent'}]);
const message={type:'spherier-drafts',sourceId,targetId,records},target=storage();
D.stage(target,message);assert.equal(target.getItem(key.replace(sourceId,targetId)),'Texte récent');
assert.throws(()=>D.stage(storage({[key.replace(sourceId,targetId)]:'Autre texte'}),message),/autre brouillon/);
assert.throws(()=>D.validate({...message,records:[...records,{key:'unrelated',value:'Privé'}]},targetId));
assert.throws(()=>D.validate({...message,records:[...records,...records]},targetId));
assert.throws(()=>D.validate({...message,records:[{key,value:'a'.repeat(12001)}]},targetId));
assert.throws(()=>D.validate({...message,records:[{key:`spherier-v2-brouillon-${sourceId}`,value:'null'}]},targetId));
source.setItem(key,'Texte saisi pendant le transfert');D.acknowledge(source,records);
assert.equal(source.getItem(key),'Texte saisi pendant le transfert');
source.setItem(key,records[0].value);D.acknowledge(source,records);assert.equal(source.getItem(key),null);assert.equal(source.getItem('unrelated'),'Privé');
const limited=storage();let writes=0;const write=limited.setItem;limited.setItem=(k,v)=>{if(++writes===2)throw Error('Quota');return write(k,v);};
assert.throws(()=>D.stage(limited,{...message,records:[...records,{key:key.replace('FON-01-01','FON-01-02'),value:'Deuxième'}]}),/Quota/);assert.equal(limited.length,0);
for(const prefix of ['spherier-v2-brouillon-','spherier-v2-note-','spherier-suivi-practice-v1-','spherier-bilan-v1-']){
 const k=prefix+sourceId+(prefix==='spherier-v2-note-'?'-FON-01-01':'')+':onglet:'+randomUUID();
 assert.throws(()=>D.collect(storage({[k]:'Texte'}),sourceId),/onglet/);
}
const journal=`spherier-journal-v1-${sourceId}:onglet:${randomUUID()}`;
assert.equal(D.collect(storage({[journal]:JSON.stringify({drafts:{},outbox:[],preferences:{period:'all'}})}),sourceId).length,0);
assert.throws(()=>D.collect(storage({[journal]:JSON.stringify({drafts:{'':{text:'Une observation'}},outbox:[]})}),sourceId),/journal/);
console.log('Brouillons : validation, isolation des clés, quota, copie locale existante, saisie pendant transfert et blocage des brouillons de recette : OK');
