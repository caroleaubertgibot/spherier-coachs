const assert=require('node:assert/strict');
const Store=require('../public/spherier-practice-store');
const Priorities=require('../public/spherier-priorities-core');
const clone=value=>JSON.parse(JSON.stringify(value));
const tick=()=>new Promise(r=>setImmediate(r));
const response=(data,status=200)=>({ok:status<400,status,json:async()=>clone(data)});
const memory=()=>{const values=new Map();return {values,key:k=>k,read:k=>values.get(k)??null,write:(k,v)=>{values.set(k,v);return true;},remove:k=>values.delete(k)};};
const reference={version:2,competencies:['A','B','C','D','E','F'].map(id=>({id}))};
const base=()=>({snapshot:{id:'s0',blob:{levels:{A:1,B:2,C:0,D:2,E:1,F:1},practice:{A:{action:'Avant',situation:'Une séance',evidence:'Observer',observation:'Ancienne observation'}},selections:{current:['A','B','D'],later:['C']},priorites:{themes:{theme:['E']},dimensions:{},classement:[]},audit:{passees:['C'],derniere:{mode:'dimension',dimension:'COM',theme:'COM-02',code:'A'}}}},computed:{levels:{A:1,B:2,C:0,D:2,E:1,F:1}}});
function harness(){
  let data=base(),seq=0;
  const calls=[];
  const fetcher=async(url,options)=>{
    if(!options?.method)return response(data);
    const body=JSON.parse(options.body);calls.push(body);
    if(body.base_snapshot_id!==data.snapshot.id)return response({},409);
    data={snapshot:{id:'s'+(++seq),blob:clone(body)},computed:{levels:clone(body.levels)}};
    return response(data);
  };
  const make=(extra={})=>Store.create({clientId:'fake',reference,data:clone(data),fetcher,storage:memory(),delay:60000,conservation:()=>'',...extra});
  return {make,calls,get:()=>data};
}
(async()=>{
  // A reassessment, action and explicit selection share one atomic snapshot.
  const h=harness(),engine=h.make(),old=clone(h.get());
  engine.edit('A','action','Après');engine.editLevel('C',3);
  const selection=Priorities.change(engine.inspect().priorities,'replace','C','A');
  engine.editPriorities(selection);await engine.save();
  assert.equal(h.calls.length,1);assert.equal(h.get().computed.levels.C,3);
  assert.deepEqual(h.get().snapshot.blob.selections,{current:['C','B','D'],later:['E','A']});
  assert.equal(h.get().snapshot.blob.practice.A.action,'Après');
  assert.equal(h.get().snapshot.blob.practice.A.observation,'Ancienne observation');
  assert.deepEqual(h.get().snapshot.blob.audit.derniere,old.snapshot.blob.audit.derniere);
  assert.deepEqual(h.get().snapshot.blob.audit.passees,[]);
  assert.deepEqual(h.get().snapshot.blob.priorites.themes,old.snapshot.blob.priorites.themes);
  assert.equal(h.get().snapshot.blob.kind,'autosave');
  // The last removal must stay empty despite historic theme selections.
  for(const code of [...engine.inspect().priorities.current])engine.editPriorities(Priorities.change(engine.inspect().priorities,'remove',code));
  await engine.save();await engine.refresh();
  assert.deepEqual(Priorities.read(engine.inspect().priorities).current,[]);
  assert.deepEqual(engine.inspect().priorities.priorites.classement,[]);
  assert.equal(engine.inspect().priorities.priorites.mode,'manual');
  assert.equal(engine.inspect().practice.A.action,'Après');

  // Distinct answers and practice changes on two devices merge after CAS failure.
  const separate=harness(),one=separate.make(),two=separate.make();
  one.editLevel('A',3);two.editLevel('B',1);two.edit('D','action','Autre action');
  await one.save();await two.save();await tick();
  assert.equal(two.pending(),false);assert.equal(separate.get().computed.levels.A,3);assert.equal(separate.get().computed.levels.B,1);
  assert.equal(separate.get().snapshot.blob.practice.D.action,'Autre action');
  // An unchanged priority list never overwrites changes elsewhere.
  const independent=harness(),first=independent.make(),second=independent.make();
  first.editPriorities(Priorities.change(first.inspect().priorities,'remove','A'));
  second.editLevel('B',3);await first.save();await second.save();await tick();
  assert.deepEqual(independent.get().snapshot.blob.selections.current,['B','D']);
  assert.equal(independent.get().computed.levels.B,3);

  // Same answer: both intents remain visible across reload and focus refresh.
  const overlap=harness(),left=overlap.make(),storage=memory(),right=overlap.make({storage});
  left.editLevel('A',2);right.editLevel('A',3);await left.save();await right.save();
  assert.equal(right.inspect().conflicts[0].kind,'level');assert.equal(overlap.get().computed.levels.A,2);
  const restored=overlap.make({storage});await restored.refresh();
  assert.equal(restored.inspect().conflicts[0].kind,'level');assert.equal(restored.inspect().levels.A,3);
  restored.resolve('A','local','level');await tick();assert.equal(overlap.get().computed.levels.A,3);
  // Priority ordering and reserve form one choice, never a hybrid of two lists.
  const grouping=harness(),a=grouping.make(),b=grouping.make();
  a.editPriorities(Priorities.change(a.inspect().priorities,'replace','C','A'));
  b.editPriorities(Priorities.change(b.inspect().priorities,'remove','B'));
  await a.save();await b.save();
  assert.equal(b.inspect().conflicts[0].kind,'priorities');
  b.resolve('','remote','priorities');await tick();
  assert.deepEqual(b.inspect().priorities.current,['C','B','D']);assert.equal(b.pending(),false);

  // A second click during a slow save must survive the first acknowledgement.
  const slow=harness();let release;const storageSlow=memory();
  const queue=slow.make({storage:storageSlow,fetcher:async(url,options)=>{
    if(!options?.method)return response(slow.get());
    const body=JSON.parse(options.body);
    const saved={snapshot:{id:'slow'+slow.calls.length,blob:body},computed:{levels:body.levels}};
    slow.calls.push(body);
    if(slow.calls.length===1)return new Promise(r=>release=()=>r(response(saved)));
    return response(saved);
  }});
  queue.editLevel('A',2);queue.editPriorities(Priorities.change(queue.inspect().priorities,'remove','A'));
  const pending=queue.save();queue.editLevel('A',1);queue.editPriorities(Priorities.change(queue.inspect().priorities,'add','A'));
  await queue.save();release();await pending;await tick();
  assert.equal(queue.inspect().levels.A,1);assert.deepEqual(queue.inspect().priorities.current,['B','D','A']);assert.equal(queue.pending(),false);
  assert.equal(slow.calls.at(-1).levels.A,1);assert.deepEqual(slow.calls.at(-1).selections.current,['B','D','A']);
  assert.equal(storageSlow.values.size,0);

  // Lost response after commit: the witness recognizes our own write after reload.
  const lost=harness(),lostStorage=memory();let lostData,releaseLost;
  const unreliable=lost.make({storage:lostStorage,fetcher:async(url,options)=>{
    if(!options?.method)return response(lostData||lost.get());
    if(lostData)return response({erreur:'Hors ligne'},503);
    const body=JSON.parse(options.body);lostData={snapshot:{id:'committed',blob:body},computed:{levels:body.levels}};
    return new Promise(resolve=>releaseLost=()=>resolve(response({erreur:'Réponse perdue'},503)));
  }});
  unreliable.editLevel('A',2);unreliable.editPriorities(Priorities.change(unreliable.inspect().priorities,'remove','A'));
  const lostRequest=unreliable.save();unreliable.editLevel('A',3);
  unreliable.editPriorities(Priorities.change(unreliable.inspect().priorities,'add','A'));
  await unreliable.save();releaseLost();await lostRequest;await tick();
  const recovered=lost.make({data:lostData,storage:lostStorage,fetcher:async(url,options)=>{
    if(!options?.method)return response(lostData);
    const body=JSON.parse(options.body);lostData={snapshot:{id:'recovered',blob:body},computed:{levels:body.levels}};return response(lostData);
  }});
  assert.deepEqual(recovered.inspect().conflicts,[]);await recovered.save();
  assert.equal(lostData.computed.levels.A,3);assert.deepEqual(lostData.snapshot.blob.selections.current,['B','D','A']);

  // Old practice-only drafts still resume with the server's newer answers/list.
  const legacy=harness(),legacyStorage=memory();
  legacyStorage.write('spherier-suivi-practice-v1-fake',JSON.stringify({basePractice:legacy.get().snapshot.blob.practice,patch:{A:{...legacy.get().snapshot.blob.practice.A,action:'Ancien brouillon'}}}));
  const oldDraft=legacy.make({storage:legacyStorage});await oldDraft.save();
  assert.equal(legacy.get().snapshot.blob.practice.A.action,'Ancien brouillon');
  assert.deepEqual(legacy.get().snapshot.blob.selections,base().snapshot.blob.selections);
  assert.throws(()=>engine.editLevel('retired',3));assert.throws(()=>engine.editPriorities({current:['A','B','C','D'],later:[]}));
  // Cancel outstanding timers in deliberately abandoned devices.
  await right.save();await b.save();
  console.log('Pilotage : sauvegarde commune, retrait à zéro, conflits, reprise, latence et conservation des autres données : OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
