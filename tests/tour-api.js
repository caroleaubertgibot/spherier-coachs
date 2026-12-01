const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const saved=new Map(),calls=[];let unavailable=false;
const client={
  async rpc(name,args){
    calls.push({name,args});assert.equal(name,'complete_spherier_tour');
    if(unavailable)return {error:Error('Offline')};
    if(!saved.has(args.p_client_id))saved.set(args.p_client_id,{completed_at:new Date().toISOString()});
    return {data:saved.get(args.p_client_id)};
  },
  from(table){
    assert.equal(table,'tour_completions');let id;
    return {select(columns){assert.equal(columns,'completed_at');return this;},eq(column,value){assert.equal(column,'client_id');id=value;return this;},async maybeSingle(){calls.push({read:id});return unavailable?{error:Error('Offline')}:{data:saved.get(id)||null};}};
  },
};
require.cache[require.resolve('../supabase-client')]={exports:{creerClientServeur:()=>client,TABLE_SNAPSHOTS:'snapshots'}};
const {handler}=require('../netlify/functions/tour');
const uuid=randomUUID(),other=randomUUID();
const post=body=>handler({httpMethod:'POST',body:JSON.stringify(body),headers:{'x-forwarded-for':'127.0.0.95'}});
const get=id=>handler({httpMethod:'GET',queryStringParameters:{uuid:id}});
(async()=>{
  for(const body of [null,[],1,'text',{}, {uuid:'bad'},{uuid,completed:false}])assert.equal((await post(body)).statusCode,400);
  for(const id of [undefined,'bad',[]])assert.equal((await get(id)).statusCode,400);
  assert.equal((await handler({httpMethod:'POST',body:'{'})).statusCode,400);
  assert.equal((await handler({httpMethod:'POST',body:'x'.repeat(257)})).statusCode,413);
  assert.equal((await handler({httpMethod:'DELETE'})).statusCode,405);
  assert.equal(calls.length,0,'les corps invalides ne touchent pas la base');
  assert.deepEqual(JSON.parse((await get(uuid)).body),{completed:false,completedAt:null});
  const first=await post({uuid:uuid.toUpperCase()});assert.equal(first.statusCode,200);
  assert.equal(JSON.parse(first.body).completed,true);
  assert.equal((await post({uuid})).body,first.body,'une relance conserve la première confirmation');
  assert.equal((await get(uuid)).body,first.body);
  assert.deepEqual(JSON.parse((await get(other)).body),{completed:false,completedAt:null});
  assert.equal(first.headers['Cache-Control'],'no-store');
  unavailable=true;assert.equal((await get(uuid)).statusCode,502);assert.equal((await post({uuid:other})).statusCode,502);
  unavailable=false;for(let i=0;i<120;i++)await post({uuid});
  assert.equal((await post({uuid})).statusCode,429);
  console.log('Visite API : validation, séparation des membres, idempotence, indisponibilité et limite de débit : OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
