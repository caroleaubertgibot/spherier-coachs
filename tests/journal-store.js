const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const Store=require('../public/spherier-journal-store');
const Core=require('../public/spherier-journal-core');
const response=(data,status=200)=>({ok:status<400,status,json:async()=>structuredClone(data)});
const tick=()=>new Promise(r=>setImmediate(r));
const memory=()=>{const map=new Map();return {map,key:k=>k,read:k=>map.get(k)??null,write:(k,v)=>{map.set(k,v);return true;},warn:()=>{}};};
const reference={competencies:[{id:'A'},{id:'B'}]},day=Core.today();
function make(extra={}){return Store.create({clientId:'fake',reference,storage:memory(),conservation:()=>'',...extra});}
(async()=>{
  assert.deepEqual(Core.bounds('month','','','2027-01-12'),['2027-01-01','2027-01-31']);
  assert.deepEqual(Core.bounds('previous','','','2024-03-15'),['2024-02-01','2024-02-29']);
  const [start,end]=Core.bounds('quarter','','','2026-10-24');assert.equal((Date.parse(end)-Date.parse(start))/86400000,89);
  const storage=memory(),server=new Map();let release,calls=0;
  const fetcher=async(url,options)=>{
    if(!options?.method)return response({items:[...server.values()],nextCursor:null});
    calls++;const entry=JSON.parse(options.body),saved=server.get(entry.id)||{...entry,createdAt:'2026-10-24T12:00:00Z'};
    server.set(saved.id,saved);
    if(calls===1)return new Promise(r=>release=()=>r(response({entry:saved})));
    return response({entry:saved});
  };
  const queue=make({storage,fetcher});queue.edit('A',{text:'Premier progrès',date:day});
  const id=queue.add('A');assert.equal(queue.add('A'),id);assert.equal(calls,1);
  queue.edit('A',{text:'Une nouvelle observation pendant l’ajout'});release();await tick();
  assert.equal(queue.pending(),false);assert.equal(queue.draft('A').text,'Une nouvelle observation pendant l’ajout');assert.equal(queue.inspect().entries.length,1);
  queue.add('A');await tick();assert.equal(server.size,2);assert.equal(queue.draft('A').text,'');
  // A failed acknowledgement must replay the same entry id after a reload.
  const lostStorage=memory();let serverEntry;
  const lost=make({storage:lostStorage,fetcher:async(url,options)=>{serverEntry={...JSON.parse(options.body),createdAt:'2026-10-24T12:00:00Z'};throw Error('Connexion interrompue');}});
  lost.edit('',{text:'Réflexion générale',date:day});const lostId=lost.add('');await tick();assert(lost.pending());
  let retries=0;
  const restored=make({storage:lostStorage,fetcher:async(url,options)=>{retries++;assert.equal(JSON.parse(options.body).id,lostId);return response({entry:serverEntry});}});
  await restored.flush();assert.equal(retries,1);assert.equal(restored.pending(),false);assert.equal(restored.draft('').text,'');
  // A reconnect during a pending failed request must not lose the retry.
  let fail,attempt=0;const reconnect=make({fetcher:async(url,options)=>{
    attempt++;if(attempt===1)return new Promise(r=>fail=()=>r(response({erreur:'Hors ligne'},503)));
    return response({entry:{...JSON.parse(options.body),createdAt:'2026-10-24T12:00:00Z'}});
  }});
  reconnect.edit('B',{text:'Reprise',date:day});reconnect.add('B');await reconnect.flush();fail();await tick();await tick();assert.equal(attempt,2);assert.equal(reconnect.pending(),false);
  // Old GETs cannot hide an entry confirmed while the read was pending.
  let finishRead,reads=0,committed;
  const stale=make({fetcher:async(url,options)=>{
    if(options?.method){committed={...JSON.parse(options.body),createdAt:'2026-10-24T12:00:00Z'};return response({entry:committed});}
    reads++;if(reads===1)return new Promise(r=>finishRead=()=>r(response({items:[],nextCursor:null})));
    return response({items:[committed],nextCursor:null});
  }});
  stale.get({});stale.edit('',{text:'Toujours visible',date:day});stale.add('');await tick();finishRead();await tick();await tick();
  assert.equal(stale.get({}).items[0].text,'Toujours visible');assert.equal(reads,2);
  // Drafts are kept by competency, without turning them into journal entries.
  const draftStorage=memory(),drafts=make({storage:draftStorage,fetcher:()=>{throw Error('Unexpected request');}});
  drafts.edit('A',{text:'Brouillon A',date:'2026-10-01'});drafts.edit('B',{text:'Brouillon B',date:'2026-10-02'});
  drafts.setPreferences({period:'custom',from:'2026-10-01',to:'2026-10-02',competence:'A'});
  const draftReload=make({storage:draftStorage,fetcher:()=>{throw Error('Unexpected request');}});
  assert.equal(draftReload.draft('A').text,'Brouillon A');assert.equal(draftReload.draft('B').text,'Brouillon B');assert.equal(draftReload.pending(),false);assert.equal(draftReload.inspect().preferences.period,'custom');
  assert.throws(()=>draftReload.add(''));assert.throws(()=>draftReload.edit('unknown',{text:'x'}));
  console.log('Journal contrôleur : brouillons, double clic, réponse perdue, reconnexion, lecture tardive et dates : OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
