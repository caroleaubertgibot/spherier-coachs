const assert = require('node:assert/strict');
const {create,mergeSaved,mergeAudit} = require('../public/spherier-answer-save');
const {validerEtNormaliser} = require('../snapshot-v2');
const {referential} = require('./progression-fixture');
const {randomUUID} = require('node:crypto');
const tick = () => new Promise(resolve => setTimeout(resolve,10));
(async () => {
  const before={levels:{A:0,B:0},current:[],later:[],priorites:{},practice:{}};
  const local={...before,levels:{A:1,B:2}},remote={...before,levels:{A:3,B:0}};
  assert.deepEqual(mergeSaved(before,local,remote).state.levels,{A:3,B:2});
  assert.deepEqual(local.levels,{A:1,B:2});
  assert.deepEqual(mergeAudit({passees:['A']},{passees:[]},{passees:['A','B']},{A:2}),{passees:['B'],derniere:null});
  let pending=true,release,calls=0,active=0,maxActive=0;
  const phases=[];
  const q=create({pending:()=>pending,retryDelay:10000,changed:s=>phases.push(s),save:async()=>{
    calls++; active++; maxActive=Math.max(maxActive,active);
    const ok=await new Promise(r=>{release=r;}); active--; return ok;
  }});
  q.request(); await tick(); q.request(); q.request();
  assert.equal(calls,1); release(true); await tick();
  assert.equal(calls,2); assert.equal(maxActive,1);
  // Reconnection arriving during a failed request must not be forgotten.
  q.retry(); release(false); await tick(); assert.equal(calls,3);
  pending=false;release(true);await tick();assert.equal(q.phase(),'saved');q.stop();
  const saveId=randomUUID(),body={uuid:randomUUID(),levels:{},selections:{current:[],later:[]},client_save_id:saveId};
  assert.equal(validerEtNormaliser({referentiel:referential,corps:body}).blob.client_save_id,saveId);
  for(const bad of ['',null,{},'invalid']) assert.ok(validerEtNormaliser({referentiel:referential,corps:{...body,client_save_id:bad}}).erreurs.length);
  const old={...body}; delete old.client_save_id;
  assert.deepEqual(validerEtNormaliser({referentiel:referential,corps:old}).erreurs,[]);
  console.log('File de réponses : sérialisation, reconnexion en vol, priorité serveur et identifiant de confirmation compatible : OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
