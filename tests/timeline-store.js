const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const Store=require('../public/spherier-timeline-store');
const entry=(type,text,id=randomUUID())=>({id,type,text,date:'2026-10-25',createdAt:'2026-10-25T12:00:00Z',code:null});
const tick=()=>new Promise(r=>setImmediate(r));
(async()=>{
  const id=randomUUID(),a=entry('observation','Observation',id),b=entry('bilan','',id),calls=[];
  let pending=[];
  const store=Store.create({clientId:randomUUID(),fetcher:(url)=>{calls.push(url);return new Promise(resolve=>pending.push(resolve));}});
  assert.equal(store.get({}).loading,true);store.refresh();
  pending.shift()({ok:true,json:async()=>({items:[a],nextCursor:null})});await tick();assert.equal(pending.length,1,'refresh during a read fetches a fresh page');assert.equal(store.get({}).items.length,0);
  pending.shift()({ok:true,json:async()=>({items:[a,b],nextCursor:'next'})});await tick();assert.equal(store.get({}).items.length,2,'separate types cannot collide');
  const more=store.read({},{more:true});assert(calls.at(-1).includes('cursor=next'));pending.shift()({ok:true,json:async()=>({items:[b,entry('observation','Ancienne observation')],nextCursor:null})});await more;assert.equal(store.get({}).items.length,3);
  const filter=store.get({code:'A'});assert.equal(filter.loading,true);pending.shift()({ok:false,json:async()=>({erreur:'Indisponible'})});await tick();assert.match(store.get({code:'A'}).error,/Indisponible/);assert.equal(store.get({code:'A'}).loaded,false);assert.equal(store.get({}).items.length,3);
  console.log('Ligne de temps : requêtes indépendantes, réponse périmée, relecture après ajout et absence de doublon : OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
