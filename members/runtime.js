'use strict';
const ORIGIN='https://spherier.astraliscoaching.com';
const STAGING_REF='ihhzqxtdtnvnyejtceeo';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERSONAL=new Set(['state','note','snapshot','history','journal','timeline','tour']);
const NETLIFY_ORIGIN=/^https:\/\/spherier-coachs-membres(?:-[a-z0-9]+)*\.netlify\.app$/;
const isMemberOrigin=value=>value===ORIGIN||NETLIFY_ORIGIN.test(value||'');
function destinationOrigins(config){
  const origins=config?.destinationOrigins===undefined?[ORIGIN]:config.destinationOrigins;
  if(!Array.isArray(origins)||!origins.length||origins.some(origin=>!isMemberOrigin(origin))||new Set(origins).size!==origins.length)throw Error('Destinations explicites invalides');
  return origins;
}
const reply=(statusCode,code,erreur,extra={})=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'},body:JSON.stringify({code,erreur,...extra})});
function validateTarget(c){
  const locationOK=c?.hosting==='netlify'
    ? NETLIFY_ORIGIN.test(c.siteUrl||'')&&UUID.test(c.siteId||'')
    : (!c?.hosting||c.hosting==='cloudron')&&c.siteUrl===ORIGIN&&!c.siteId;
  if(!c||c.environment!=='members-production'||!locationOK||!UUID.test(c.environmentId||'')||
    !/^[a-z]{20}$/.test(c.projectRef||'')||!Array.isArray(c.sourceProjectRefs)||!c.sourceProjectRefs.length||
    c.sourceProjectRefs.some(r=>!/^[a-z]{20}$/.test(r))||c.projectRef===STAGING_REF||c.sourceProjectRefs.includes(c.projectRef))throw Error('Cible membres distincte requise');
  if(c.handoff&&(c.hosting==='netlify'||c.handoff.kind!=='members'||c.handoff.environmentId!==c.environmentId||
    c.handoff.projectRef!==c.projectRef||!/^[a-z]{20}$/.test(c.handoff.destinationProjectRef||'')||
    c.handoff.destinationProjectRef===c.projectRef||destinationOrigins(c.handoff).some(origin=>origin===c.siteUrl)))throw Error('Transition membres incohérente');
  return c;
}
function validateEnvironment(c,env=process.env){
  validateTarget(c);
  const locationOK=c.hosting==='netlify'
    ? env.SITE_ID===c.siteId&&env.URL===c.siteUrl&&!env.CLOUDRON_APP_ORIGIN
    : env.CLOUDRON_APP_ORIGIN===ORIGIN&&!env.SITE_ID;
  if(env.SPHERIER_ENVIRONMENT!=='members-production'||!locationOK||env.CLUB!=='coachs'||
    env.SUPABASE_URL!==`https://${c.projectRef}.supabase.co`||!env.SUPABASE_SECRET_KEY||
    ['DB_PROSPECTS','N8N_SPHERIER_WEBHOOK_URL','N8N_SPHERIER_WEBHOOK_SECRET'].some(k=>env[k]))throw Error('Configuration membres incohérente');
}
function uuidFrom(event){
  let value;
  if(event.httpMethod==='GET')value=event.queryStringParameters?.uuid;
  else{if(event.isBase64Encoded||String(event.body||'').length>2000000)return null;try{value=JSON.parse(event.body||'{}')?.uuid;}catch{return null;}}
  return typeof value==='string'&&UUID.test(value.trim())?value.trim().toLowerCase():null;
}
function createGate({config,env=process.env,client}){
  return async function gate(name,event){
    if(['access','prospect-event','refresh'].includes(name))return reply(403,'members_only','Utilise le lien personnel transmis par le club.');
    if(name!=='referential'&&!PERSONAL.has(name))return reply(404,'not_found','Introuvable');
    try{
      validateEnvironment(config,env);
      const {data:identity,error}=await client.rpc('spherier_members_identity');
      if(error||identity?.environmentId!==config.environmentId||identity?.projectRef!==config.projectRef)throw Error('Identity mismatch');
      if(name==='referential')return null;
      const id=uuidFrom(event);if(!id)return reply(403,'member_unavailable','Ce lien ne donne pas accès à un espace membre actif.');
      const result=await client.from('member_access').select('status').eq('client_id',id).maybeSingle();
      if(result.error)throw Error('Registry unavailable');
      if(result.data?.status!=='active')return reply(403,'member_unavailable','Ce lien ne donne pas accès à un espace membre actif.');
      return null;
    }catch{return reply(503,'members_unavailable','Ton espace est temporairement indisponible. Tes données sont conservées. Réessaie dans quelques instants.');}
  };
}
function createSourceGate({config,client}){
  return async function route(event,{write=false}={}){
    const id=uuidFrom(event);if(!id)return reply(400,'invalid_link','Lien personnel invalide.');
    try{
      const identity=await client.rpc('spherier_source_identity');
      if(identity.error||identity.data?.environmentId!==config.environmentId||identity.data?.projectRef!==config.projectRef)throw Error('Source mismatch');
      const {data,error}=await client.from('member_routes').select('status,target_id,destination_origin').eq('source_id',id).maybeSingle();
      if(error)throw Error('Route unavailable');
      if(!data||['prepared','cancelled'].includes(data.status))return write?null:reply(200,'legacy','',{status:'legacy'});
      if(!destinationOrigins(config).includes(data.destination_origin)||!UUID.test(data.target_id))throw Error('Destination invalid');
      const destination=`${data.destination_origin}/?c=${data.target_id}`;
      const status=data.status==='migrated'?'migrated':'migrating';
      return reply(write?428:200,'member_'+status,status==='migrated'?'Ton espace membre est prêt. Ouvre ton lien personnel dans un nouvel onglet pour reprendre ton travail.':'Ton espace est en cours de transfert. Garde cette page ouverte et réessaie dans quelques instants.',{status,destination});
    }catch{return reply(503,'routing_unavailable','La vérification de ton espace est indisponible. Tes brouillons restent sur cet appareil. Réessaie.');}
  };
}
module.exports={ORIGIN,STAGING_REF,UUID,PERSONAL,NETLIFY_ORIGIN,isMemberOrigin,destinationOrigins,reply,uuidFrom,validateTarget,validateEnvironment,createGate,createSourceGate};
