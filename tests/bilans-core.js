const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const Bilan=require('../public/spherier-bilan-store');
const Practice=require('../public/spherier-practice-store');
const {startFixture,referential}=require('./progression-fixture');
const {validerEtNormaliser}=require('../snapshot-v2');
const clone=x=>structuredClone(x);
const A=referential.competencies[0].id,B=referential.competencies[1].id,C=referential.competencies[2].id;
function storage(){const values=new Map();return {key:k=>k,read:k=>values.get(k)||null,write:(k,v)=>{values.set(k,v);return true;},remove:k=>values.delete(k),values};}
(async()=>{
  const user=randomUUID(),f=await startFixture(),mem=storage();
  try{
    const fetcher=(url,options)=>fetch(f.url+url,options),data=await (await fetcher('/api/state?uuid='+user)).json();
    const practice=Practice.create({clientId:user,reference:referential,data,fetcher,storage:mem,delay:10,conservation:()=>''});
    let lost=false,lose=false;
    const options={clientId:user,reference:referential,practice,storage:mem,conservation:()=>'',fetcher:async(url,opts)=>{const r=await fetcher(url,opts);if(lose&&!lost&&opts?.method==='POST'){lost=true;throw Error('Confirmation perdue');}return r;}};
    let store=Bilan.create(options);store.edit('Mon premier bilan');
    practice.editLevel(A,2);practice.edit(A,'action','Écouter sans relancer.');
    f.control.snapshotDelay=40;const save=store.create();assert.equal(await store.create(),null);const first=await save;
    assert.equal(first.blob.levels[A],2);assert.equal(first.blob.practice[A].action,'Écouter sans relancer.');assert.equal(first.blob.checkpoint.observation,'Mon premier bilan');assert.equal(store.inspect().draft,'');
    assert.equal(f.snapshots.get(user).filter(s=>s.blob.kind==='checkpoint').length,1);
    // Changed inputs while an autosave is in flight must drain before the checkpoint.
    practice.editLevel(A,1);void practice.save();practice.editLevel(A,3);store.edit('Après progression');const second=await store.create();assert.equal(second.blob.levels[A],3);assert.deepEqual(f.snapshots.get(user).find(s=>s.id===first.id),first);
    // Replay the original request after a lost acknowledgement and a more recent save.
    lose=true;store.edit('Après coupure');assert.equal(await store.create(),null);assert.ok(store.inspect().request);const committed=f.latest(user);
    practice.editLevel(A,1);await practice.drain();const latest=f.latest(user).id;
    store=Bilan.create(options);assert.equal(store.inspect().draft,'Après coupure');const recovered=await store.create();assert.equal(recovered.id,committed.id);assert.equal(f.latest(user).id,latest);assert.equal(practice.inspect().levels[A],1);assert.equal(store.pending(),false);
    // A concurrent device requires re-reading, and never loses the observation draft.
    store.edit('À relire');let race=true;
    const raced=Bilan.create({...options,fetcher:async(url,opts)=>{if(opts?.method==='POST'&&race){race=false;const latest=f.latest(user);f.snapshots.set(user,[...f.snapshots.get(user),{...clone(latest),id:randomUUID(),cree_le:new Date().toISOString(),blob:{...clone(latest.blob),kind:'autosave',levels:{[A]:3}}}]);}return fetcher(url,opts);}});
    assert.equal(await raced.create(),null);assert.equal(raced.inspect().request,null);assert.equal(raced.inspect().draft,'À relire');assert.match(raced.inspect().error,/suivi a changé/);assert.equal(practice.inspect().levels[A],3);
    // The saved checkpoint stays frozen when editing resumes before its response arrives.
    store=Bilan.create(options);store.edit('Pendant la confirmation');
    const pending=store.create();
    for(let i=0;i<100&&f.latest(user).blob.checkpoint?.observation!=='Pendant la confirmation';i++)await new Promise(r=>setTimeout(r,5));
    practice.editLevel(A,2);await practice.drain();const frozen=await pending;
    assert.equal(frozen.blob.levels[A],3);assert.equal(f.latest(user).blob.levels[A],2);assert.equal(practice.inspect().levels[A],2);
    const ref={version:1,competencies:[{id:A},{id:B},{id:C}]},a={id:'a',cree_le:'2026-01-01',blob:{referential_version:1,levels:{[A]:2,[B]:0}}},b={id:'b',cree_le:'2026-02-01',blob:{referential_version:1,levels:{[A]:3,[B]:1,[C]:0}}};
    assert.deepEqual(Bilan.compare(a,b,ref),{common:1,before:0,after:100,changes:[{code:A,before:2,after:3}],added:1,removed:0});
    assert.equal(Bilan.compare({...a,blob:{...a.blob,levels:{}}},b,ref).before,null);
    assert.throws(()=>Bilan.compare(a,{...b,blob:{...b.blob,referential_version:2}},ref),/versions différentes/);
    assert.throws(()=>Bilan.compare(a,a,ref),/différents/);
    const oldCatalog={competencies:[{code:'RETIREE',name:'Ancienne compétence'}]};
    assert.equal(Bilan.compare({...a,blob:{referential_version:1,levels:{RETIREE:1},checkpoint:oldCatalog}},{...b,blob:{referential_version:1,levels:{RETIREE:3},checkpoint:oldCatalog}},ref).common,1);
    for(const checkpoint of [null,[],{id:randomUUID(),observation:null},{id:'bad',observation:''},{id:randomUUID(),observation:'x'.repeat(2001)}])assert.ok(validerEtNormaliser({referentiel:referential,corps:{uuid:user,kind:'checkpoint',checkpoint}}).erreurs.length);
    assert.ok(validerEtNormaliser({referentiel:referential,corps:{uuid:user,kind:'autosave',checkpoint:{id:randomUUID(),observation:''}}}).erreurs.length);
    assert.equal(validerEtNormaliser({referentiel:referential,corps:{uuid:user,kind:'checkpoint'}}).erreurs.length,0,'old checkpoint clients remain compatible');
    console.log('Bilans : file de sauvegarde, double clic, reprise sans doublon, conflit, comparaison et compatibilité : OK');
  }finally{await new Promise(resolve=>f.server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
