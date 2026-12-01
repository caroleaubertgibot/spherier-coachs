const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createGate,createSourceGate,ORIGIN}=require('../members/runtime');
(async()=>{
 const id=randomUUID(),destination=randomUUID(),environmentId=randomUUID();
 const config={environment:'members-production',environmentId,projectRef:'b'.repeat(20),sourceProjectRefs:['a'.repeat(20)],siteUrl:ORIGIN};
 const env={SPHERIER_ENVIRONMENT:'members-production',CLOUDRON_APP_ORIGIN:ORIGIN,CLUB:'coachs',SUPABASE_URL:'https://'+config.projectRef+'.supabase.co',SUPABASE_SECRET_KEY:'fake'};
 let status='active',fail=false,identity={environmentId,projectRef:config.projectRef},route=null;
 const client={rpc:async()=>({data:identity,error:fail?'fail':null}),from:table=>({select:()=>({eq:(key,value)=>({maybeSingle:async()=>({data:table==='member_access'?(value===id?{status}:null):route,error:fail?'fail':null})})})})};
 const gate=createGate({config,env,client});
 for(const name of ['state','note','snapshot','history','journal','timeline','tour']){
  for(const method of ['GET','POST']){
   const event={httpMethod:method,queryStringParameters:{uuid:id},body:JSON.stringify({uuid:id})};
   assert.equal(await gate(name,event),null);
   status='pending';assert.equal((await gate(name,event)).statusCode,403);status='suspended';assert.equal((await gate(name,event)).statusCode,403);status='active';
   const wrong={...event,queryStringParameters:{uuid:randomUUID()},body:JSON.stringify({uuid:randomUUID()})};assert.equal((await gate(name,wrong)).statusCode,403);
  }
 }
 for(const body of ['null','[]','{','{}'])assert.equal((await gate('note',{httpMethod:'POST',body})).statusCode,403);
 for(const name of ['access','prospect-event','refresh'])assert.equal((await gate(name,{})).statusCode,403);
 fail=true;assert.equal((await gate('state',{httpMethod:'GET',queryStringParameters:{uuid:id}})).statusCode,503);fail=false;
 for(const key of ['SUPABASE_URL','CLOUDRON_APP_ORIGIN','SPHERIER_ENVIRONMENT']){const value=env[key];env[key]='wrong';assert.equal((await gate('referential',{})).statusCode,503);env[key]=value;}
 identity={...identity,environmentId:randomUUID()};assert.equal((await gate('referential',{})).statusCode,503);identity={environmentId,projectRef:config.projectRef};
 const source=createSourceGate({config:{environmentId,projectRef:config.projectRef},client});
 const event={httpMethod:'GET',queryStringParameters:{uuid:id}};
 assert.equal(JSON.parse((await source(event)).body).status,'legacy');assert.equal(await source(event,{write:true}),null);
 for(const next of ['migrating','migrated']){
  route={status:next,target_id:destination,destination_origin:ORIGIN};
  assert.equal(JSON.parse((await source(event)).body).status,next);
  assert.equal((await source(event,{write:true})).statusCode,428);
 }
 route.destination_origin='https://untrusted.example';assert.equal((await source(event)).statusCode,503);
 const netlifyOrigin='https://spherier-coachs-membres-tests.netlify.app';
 route.destination_origin=netlifyOrigin;
 assert.equal((await source(event)).statusCode,503,'une adresse Netlify non déclarée reste refusée');
 const netlifySource=createSourceGate({config:{environmentId,projectRef:config.projectRef,destinationOrigins:[netlifyOrigin]},client});
 assert.equal(JSON.parse((await netlifySource(event)).body).destination,netlifyOrigin+'/?c='+destination);
 route.destination_origin=ORIGIN;
 assert.equal((await netlifySource(event)).statusCode,503,'aucun ancien domaine accepté implicitement');
 const {wrap}=require('../members/source-handler');route=null;
 for(const throws of [false,true]){
  route=null;
  const handler=wrap({name:'note',client,config:{environmentId,projectRef:config.projectRef},handler:async()=>{route={status:'migrating',target_id:destination,destination_origin:ORIGIN};if(throws)throw Error('Barrière SQL');return {statusCode:502,body:'Échec de sauvegarde'};}});
  const response=await handler({httpMethod:'POST',body:JSON.stringify({uuid:id})});assert.equal(response.statusCode,428);assert.equal(response.headers.Location,undefined);
 }
 console.log('Accès membres : tous les endpoints, inconnus, suspension, panne, mauvaise base, intégrations bloquées et anciennes sauvegardes 428 : OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
