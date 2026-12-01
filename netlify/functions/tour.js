require('dotenv').config({quiet:true});
const {creerClientServeur}=require('../../supabase-client');
const {estUuidV4}=require('../../snapshot-v2');
const {creerLimiteur,ipClient}=require('../../limiteur');
const limit=creerLimiteur({max:120});
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(data)});

exports.handler=async event=>{
  const method=event.httpMethod;
  if(!['GET','POST'].includes(method))return response(405,{erreur:'Utilise GET ou POST.'});
  let uuid;
  if(method==='POST'){
    if(String(event.body||'').length>256)return response(413,{erreur:'Données trop volumineuses.'});
    let body;try{body=JSON.parse(event.body||'{}');}catch{return response(400,{erreur:'Corps de requête JSON invalide.'});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='uuid'))return response(400,{erreur:'Le corps doit contenir uniquement le lien personnel.'});
    uuid=body.uuid;
  }else uuid=event.queryStringParameters?.uuid;
  if(!estUuidV4(uuid))return response(400,{erreur:'Lien personnel invalide.'});
  if(method==='POST'&&limit.depasse(ipClient(event)))return response(429,{erreur:'Trop de demandes. Réessaie dans quelques minutes.'});
  try{
    const client=creerClientServeur(),id=uuid.trim().toLowerCase();
    const {data,error}=method==='POST'
      ?await client.rpc('complete_spherier_tour',{p_client_id:id})
      :await client.from('tour_completions').select('completed_at').eq('client_id',id).maybeSingle();
    if(error)throw error;
    return response(200,{completed:!!data?.completed_at,completedAt:data?.completed_at||null});
  }catch{
    console.error('tour: confirmation indisponible');
    return response(502,{erreur:'La confirmation de la visite est indisponible. Réessaie.'});
  }
};
