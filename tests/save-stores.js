const assert=require('node:assert/strict');
const Notes=require('../public/spherier-note-store');
const Practice=require('../public/spherier-practice-store');
const clone=value=>JSON.parse(JSON.stringify(value));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const response=data=>({ok:true,status:200,json:async()=>clone(data)});
const memory=()=>{const values=new Map();return {key:x=>x,read:k=>values.get(k)??null,write:(k,v)=>{values.set(k,v);return true;},remove:k=>values.delete(k),keys:()=>[...values.keys()],warn:()=>{throw Error('Unexpected storage warning');}};};
(async()=>{
  // Returning while a previous read is pending must eventually get a fresh version.
  const notes={A:{texte:'Avant',revision:1}},reads=[];
  const queue=Notes.create({clientId:'test',notes:()=>notes,storage:memory(),conservation:()=>'',fetcher:()=>new Promise(resolve=>reads.push(resolve))});
  const job=queue.open('A');const first=queue.refresh('A');await queue.refresh('A');
  reads[0](response({notes:{A:{texte:'Avant',revision:1}}}));await first;
  assert.equal(reads.length,2,'a queued refresh must execute');
  reads[1](response({notes:{A:{texte:'Après',revision:2}}}));await tick();
  assert.equal(job.pendingText,'Après');

  // A reconnect arriving before a failed request finishes must keep its retry.
  let releaseFailure,calls=0;
  const reconnect=Notes.create({clientId:'retry',notes:()=>({}),storage:memory(),conservation:()=>'',delay:60000,fetcher:()=>{
    calls++;
    if(calls===1)return new Promise(resolve=>{releaseFailure=resolve;});
    return Promise.resolve(response({note:{texte:'À conserver',revision:1}}));
  }});
  reconnect.edit('A','À conserver');const failed=reconnect.save('A');await reconnect.flush();
  releaseFailure({ok:false,json:async()=>({erreur:'Hors ligne'})});await failed;await tick();
  assert.equal(calls,2);assert.equal(reconnect.pending(),false);assert.equal(reconnect.jobs.get('A').text,'À conserver');

  // Leaving a page waits for the text typed during an earlier request, too.
  const writes=[],saved={};let left=false;
  const leaving=Notes.create({clientId:'leave',notes:()=>saved,storage:memory(),conservation:()=>'',delay:60000,
    fetcher:(_url,options)=>new Promise(resolve=>writes.push({text:JSON.parse(options.body).texte,resolve}))});
  leaving.edit('A','Première version');const sent=leaving.save('A');
  leaving.edit('A','Première version complétée');
  const drained=leaving.drain().then(ok=>{left=ok;return ok;});
  writes[0].resolve(response({note:{texte:writes[0].text,revision:1}}));await sent;await tick();
  assert.equal(left,false);assert.equal(writes.length,2);
  writes[1].resolve(response({note:{texte:writes[1].text,revision:2}}));
  assert.equal(await drained,true);assert.equal(saved.A.texte,'Première version complétée');
  leaving.edit('A','Texte hors ligne');const blocked=leaving.drain();
  writes[2].resolve({ok:false,json:async()=>({erreur:'Hors ligne'})});
  assert.equal(await blocked,false);assert.equal(leaving.pending(),true);
  assert.equal(leaving.jobs.get('A').pendingText,'Texte hors ligne');

  // A stale read finishing after a successful write must not roll the snapshot back.
  const data={snapshot:{id:'old',blob:{practice:{A:{action:'Avant'}},levels:{A:1},selections:{current:['A'],later:[]},audit:{passees:[]},priorites:{}}},computed:{levels:{A:1}},notes:{}};
  let releaseRead,server=clone(data);
  const engine=Practice.create({clientId:'test',reference:{version:1,competencies:[{id:'A'}]},data,storage:memory(),conservation:()=>'',delay:60000,fetcher:async(url,options)=>{
    if(!options?.method)return new Promise(resolve=>{releaseRead=resolve;});
    const body=JSON.parse(options.body);server={snapshot:{id:'new',blob:{...body}},computed:{levels:{A:1}}};return response(server);
  }});
  const reading=engine.refresh();await tick();engine.edit('A','action','Après');await engine.save();
  releaseRead(response(data));await reading;
  assert.equal(engine.inspect().practice.A.action,'Après');assert.equal(engine.inspect().data.snapshot.id,'new');assert.equal(engine.pending(),false);
  console.log('Files de sauvegarde : actualisation en attente et réponse ancienne après écriture : OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
