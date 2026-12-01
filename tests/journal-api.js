const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const reference={version:1,competencies:[{id:'A',name:'Compétence A'}]};
let existing=null,rows=[],args,filters=[],rpcConflict=false;
const client={
  rpc:async(name,payload)=>{args={name,payload};return {data:rpcConflict?{conflict:true}:{entry:{id:payload.p_id,date_observation:payload.p_date,code:payload.p_code,texte:payload.p_text,competence_nom:payload.p_label,referential_version:1,cree_le:'2026-10-24T12:00:00Z'}}};},
  from(table){filters.push(['table',table]);let single=false;const q={maybeSingle(){single=true;return q;},then(fn){return Promise.resolve({data:single?existing:rows}).then(fn);}};for(const m of ['select','eq','order','limit','gte','lte','is','or'])q[m]=(...a)=>{filters.push([m,...a]);return q;};return q;}
};
require.cache[require.resolve('../supabase-client')]={exports:{creerClientServeur:()=>client,TABLE_SNAPSHOTS:'snapshots'}};
require.cache[require.resolve('../referentiel-v2')]={exports:{getReferentielV2:async()=>reference}};
const {handler}=require('../netlify/functions/journal'),Journal=require('../journal');
const uuid=randomUUID(),id=randomUUID(),body={uuid,id,date:'2026-10-23',code:'A',text:' Observation '};
const post=body=>handler({httpMethod:'POST',body:JSON.stringify(body),headers:{'x-forwarded-for':'127.0.0.94'}});
const get=query=>handler({httpMethod:'GET',queryStringParameters:{uuid,...query}});
(async()=>{
  for(const value of [null,[],42,'text',{}, {...body,text:''},{...body,text:'x'.repeat(2001)},{...body,date:'2026-02-30'},{...body,id:'bad'},{...body,code:'UNKNOWN'},{...body,uuid:'bad'}])assert.equal((await post(value)).statusCode,400);
  assert.equal((await handler({httpMethod:'POST',body:'{'})).statusCode,400);
  assert.equal((await handler({httpMethod:'DELETE'})).statusCode,405);
  assert.equal((await handler({httpMethod:'POST',body:'x'.repeat(16001)})).statusCode,413);
  const saved=await post(body);assert.equal(saved.statusCode,201);assert.equal(args.name,'add_spherier_journal_entry');
  assert.equal(args.payload.p_text,'Observation');assert.equal(args.payload.p_client_id,uuid);assert.equal(args.payload.p_label,'Compétence A');
  existing={id,date_observation:body.date,code:'A',texte:'Observation',competence_nom:'Ancien nom',referential_version:1,cree_le:'2026-10-24T12:00:00Z'};
  reference.competencies=[];assert.equal((await post(body)).statusCode,200,'a retry after competency retirement still succeeds');
  assert.equal((await post({...body,text:'Autre texte'})).statusCode,409);
  existing=null;assert.equal((await post({...body,code:null})).statusCode,201);assert.equal(args.payload.p_label,null);
  rpcConflict=true;assert.equal((await post({...body,code:null})).statusCode,409);rpcConflict=false;
  rows=Array.from({length:21},()=>({id:randomUUID(),date_observation:'2026-10-23',code:null,texte:'Réflexion',competence_nom:null,referential_version:1,cree_le:'2026-10-24T12:00:00.123456+00:00'}));
  filters=[];const first=JSON.parse((await get({from:'2026-10-01',to:'2026-10-23',code:'general'})).body);
  assert.equal(first.items.length,20);assert(first.nextCursor);assert(!Object.hasOwn(first.items[0],'client_id'));
  for(const filter of [['eq','client_id',uuid],['gte','date_observation','2026-10-01'],['lte','date_observation','2026-10-23'],['is','code',null]])assert(filters.some(f=>JSON.stringify(f)===JSON.stringify(filter)));
  filters=[];rows=[];assert.equal((await get({from:'2026-10-01',to:'2026-10-23',code:'general',cursor:first.nextCursor})).statusCode,200);
  assert(filters.some(f=>f[0]==='or'&&f[1].includes('123456+00:00')&&f[1].includes(first.items.at(-1).id)));
  assert.equal((await get({cursor:first.nextCursor})).statusCode,400,'cursor is bound to its filters');
  for(const q of [{uuid:'bad'},{from:'2026-13-01'},{from:'2026-10-02',to:'2026-10-01'},{cursor:'null'},{code:'A),id.gt.x'}])assert.equal((await get(q)).statusCode,400);
  assert(Journal.dateValide('2024-02-29'));assert(!Journal.dateValide('2023-02-29'));
  console.log('Journal API : validation, accès par membre, ajout idempotent, filtres et pagination : OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
