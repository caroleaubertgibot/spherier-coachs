const {creerClientServeur}=require('./supabase-client');
const {estUuidV4}=require('./snapshot-v2');
const TABLE='journal_entries',PAGE_SIZE=20;
const columns='id,date_observation,code,texte,competence_nom,referential_version,cree_le';
const {validDate:dateValide}=require('./public/spherier-journal-core');
const codeValide=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value);
const publicEntry=row=>({id:row.id,date:row.date_observation,code:row.code,text:row.texte,competenceLabel:row.competence_nom,referentialVersion:row.referential_version,createdAt:row.cree_le});
function validerEntree(corps,referentiel){
  const erreurs=[];
  if(!corps||typeof corps!=='object'||Array.isArray(corps))return {erreurs:['Le corps doit être un objet JSON.']};
  if(!estUuidV4(corps.uuid))erreurs.push('Lien personnel invalide.');
  if(!estUuidV4(corps.id))erreurs.push('Identifiant d’entrée invalide.');
  if(!dateValide(corps.date))erreurs.push('Date d’observation invalide.');
  if(corps.code!==null&&!codeValide(corps.code))erreurs.push('Compétence invalide.');
  if(referentiel&&corps.code!==null&&!referentiel.competencies.some(c=>c.id===corps.code))erreurs.push('Cette compétence ne figure plus dans le référentiel.');
  if(typeof corps.text!=='string'||!corps.text.trim()||corps.text.length>2000)erreurs.push('Écris une observation de 1 à 2 000 caractères.');
  return erreurs.length?{erreurs}:{erreurs,clientId:corps.uuid.trim().toLowerCase(),entry:{id:corps.id.trim().toLowerCase(),date:corps.date,code:corps.code,text:corps.text.trim()}};
}
function memeEntree(a,b){return a.date===b.date&&a.code===b.code&&a.text===b.text;}
function validerLecture(params={}){
  const {uuid,cursor}=params,from=params.from||'',to=params.to||'',code=params.code||'all';
  if(!estUuidV4(uuid))throw Error('Lien personnel invalide.');
  if((from&&!dateValide(from))||(to&&!dateValide(to))||(from&&to&&from>to))throw Error('Période invalide.');
  if(!['all','general'].includes(code)&&!codeValide(code))throw Error('Filtre de compétence invalide.');
  let boundary=null;
  if(cursor){
    try{
      if(typeof cursor!=='string'||cursor.length>1024)throw Error();
      boundary=JSON.parse(Buffer.from(cursor,'base64url').toString());
      if(!boundary||!dateValide(boundary.date)||!estUuidV4(boundary.id)||typeof boundary.created!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(boundary.created)||!Number.isFinite(Date.parse(boundary.created))||boundary.from!==from||boundary.to!==to||boundary.code!==code)throw Error();
    }catch{throw Error('Curseur de journal invalide.');}
  }
  return {clientId:uuid.trim().toLowerCase(),from,to,code,boundary};
}
function pageJournal(rows,query){
  const items=rows.slice(0,PAGE_SIZE).map(publicEntry),last=items.at(-1);
  return {items,nextCursor:rows.length>PAGE_SIZE?Buffer.from(JSON.stringify({date:last.date,created:last.createdAt,id:last.id,from:query.from,to:query.to,code:query.code})).toString('base64url'):null};
}
async function lireEntree(clientId,id){
  const {data,error}=await creerClientServeur().from(TABLE).select(columns).eq('client_id',clientId).eq('id',id).maybeSingle();
  if(error)throw error;return data?publicEntry(data):null;
}
async function ajouterEntree(clientId,entry,reference){
  const {data,error}=await creerClientServeur().rpc('add_spherier_journal_entry',{
    p_client_id:clientId,p_id:entry.id,p_date:entry.date,p_code:entry.code,p_text:entry.text,
    p_version:reference.version,p_label:entry.code?reference.competencies.find(c=>c.id===entry.code).name:null,
  });
  if(error)throw error;
  if(data.conflict)throw Object.assign(Error('Cet identifiant correspond déjà à une autre observation. Le texte saisi reste conservé.'),{status:409});
  return publicEntry(data.entry);
}
async function lireJournal(query){
  let request=creerClientServeur().from(TABLE).select(columns).eq('client_id',query.clientId)
    .order('date_observation',{ascending:false}).order('cree_le',{ascending:false}).order('id',{ascending:false}).limit(PAGE_SIZE+1);
  if(query.from)request=request.gte('date_observation',query.from);
  if(query.to)request=request.lte('date_observation',query.to);
  if(query.code==='general')request=request.is('code',null);else if(query.code!=='all')request=request.eq('code',query.code);
  const b=query.boundary;
  if(b)request=request.or(`date_observation.lt.${b.date},and(date_observation.eq.${b.date},cree_le.lt.${b.created}),and(date_observation.eq.${b.date},cree_le.eq.${b.created},id.lt.${b.id})`);
  const {data,error}=await request;if(error)throw error;return pageJournal(data||[],query);
}
module.exports={validerEntree,validerLecture,memeEntree,dateValide,publicEntry,pageJournal,lireEntree,ajouterEntree,lireJournal};
