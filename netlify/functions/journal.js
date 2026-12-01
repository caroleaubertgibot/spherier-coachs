require('dotenv').config({quiet:true});
const Journal=require('../../journal');
const {getReferentielV2}=require('../../referentiel-v2');
const {creerLimiteur,ipClient}=require('../../limiteur');
const limit=creerLimiteur({max:120});
const response=(statusCode,data)=>({statusCode,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'},body:JSON.stringify(data)});
exports.handler=async event=>{
  if(!['GET','POST'].includes(event.httpMethod))return response(405,{erreur:'Utilise GET ou POST.'});
  if(event.httpMethod==='GET'){
    let query;try{query=Journal.validerLecture(event.queryStringParameters||{});}catch(error){return response(400,{erreur:error.message});}
    try{return response(200,await Journal.lireJournal(query));}
    catch{console.error('journal: lecture impossible');return response(502,{erreur:'Lecture du journal impossible. Réessaie.'});}
  }
  if(String(event.body||'').length>16000)return response(413,{erreur:'Données trop volumineuses.'});
  if(limit.depasse(ipClient(event)))return response(429,{erreur:'Trop de demandes. Réessaie dans quelques minutes.'});
  let body;try{body=JSON.parse(event.body||'{}');}catch{return response(400,{erreur:'Corps de requête JSON invalide.'});}
  const parsed=Journal.validerEntree(body);
  if(parsed.erreurs.length)return response(400,{erreur:parsed.erreurs.join(' ')});
  try{
    // A repeated add is recognized even if its competency was retired meanwhile.
    const existing=await Journal.lireEntree(parsed.clientId,parsed.entry.id);
    if(existing)return Journal.memeEntree(existing,parsed.entry)?response(200,{entry:existing}):response(409,{erreur:'Cet identifiant correspond déjà à une autre observation. Le texte saisi reste conservé.'});
    const reference=await getReferentielV2(),validation=Journal.validerEntree(body,reference);
    if(validation.erreurs.length)return response(400,{erreur:validation.erreurs.join(' ')});
    return response(201,{entry:await Journal.ajouterEntree(parsed.clientId,parsed.entry,reference)});
  }catch(error){
    if(error.status===409)return response(409,{erreur:error.message});
    console.error('journal: ajout impossible');return response(502,{erreur:'Ajout au journal impossible. Ton texte reste en attente.'});
  }
};
