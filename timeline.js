// Read-only chronological view of journal observations and explicit checkpoints.
const Journal=require('./journal');
const {creerClientServeur,TABLE_SNAPSHOTS}=require('./supabase-client');
const {estUuidV4}=require('./snapshot-v2');
const PAGE_SIZE=20;
const paris=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const parts=stamp=>Object.fromEntries(paris.formatToParts(new Date(stamp)).map(p=>[p.type,p.value]));
function dayOf(stamp){const p=parts(stamp);return `${p.year}-${p.month}-${p.day}`;}
function startDay(day){
  const wanted=Date.parse(day+'T00:00:00Z');let candidate=wanted;
  for(let i=0;i<3;i++){const p=parts(candidate),wall=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);candidate+=wanted-wall;}
  return new Date(candidate).toISOString();
}
function nextDay(day){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
const timestamp=stamp=>new Date(stamp).toISOString().slice(0,19)+'.'+(String(stamp).match(/\.(\d{1,6})/)?.[1]||'').padEnd(6,'0')+'Z';
const compare=(a,b)=>b.date.localeCompare(a.date)||timestamp(b.createdAt).localeCompare(timestamp(a.createdAt))||b.id.localeCompare(a.id)||b.type.localeCompare(a.type);
function validate(params={}){
  const query=Journal.validerLecture({...params,cursor:undefined});
  if(params.cursor)try{
    if(typeof params.cursor!=='string'||params.cursor.length>1200)throw Error();
    const b=JSON.parse(Buffer.from(params.cursor,'base64url').toString());
    if(b.v!==1||!['observation','bilan'].includes(b.type)||!Journal.dateValide(b.date)||!estUuidV4(b.id)||typeof b.created!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(b.created)||!Number.isFinite(Date.parse(b.created))||b.from!==query.from||b.to!==query.to||b.code!==query.code||b.clientId!==query.clientId)throw Error();
    query.boundary=b;
  }catch{throw Error('Curseur de la ligne de temps invalide.');}
  return query;
}
const observation=e=>({...e,type:'observation'});
const bilan=s=>({id:s.id,type:'bilan',code:null,date:dayOf(s.cree_le),createdAt:s.cree_le,text:s.blob.checkpoint?.observation||'',label:s.libelle||'Mon bilan'});
function page(observations,checkpoints,query,hasMore=false){
  const all=[...observations,...checkpoints].sort(compare),items=all.slice(0,PAGE_SIZE),last=items.at(-1);
  return {items,nextCursor:last&&(hasMore||all.length>PAGE_SIZE)?Buffer.from(JSON.stringify({v:1,type:last.type,id:last.id,date:last.date,created:last.createdAt,from:query.from,to:query.to,code:query.code,clientId:query.clientId})).toString('base64url'):null};
}
async function readCheckpoints(query){
  if(!['all','general'].includes(query.code))return {items:[],hasMore:false};
  let request=creerClientServeur().from(TABLE_SNAPSHOTS).select('id,libelle,cree_le,checkpoint:blob->checkpoint')
    .eq('client_id',query.clientId).eq('blob->>kind','checkpoint').order('cree_le',{ascending:false}).order('id',{ascending:false}).limit(PAGE_SIZE+1);
  if(query.from)request=request.gte('cree_le',startDay(query.from));
  if(query.to)request=request.lt('cree_le',startDay(nextDay(query.to)));
  const b=query.boundary;
  if(b){
    request=request.lt('cree_le',startDay(nextDay(b.date)));
    request=request.or(`cree_le.lt.${startDay(b.date)},cree_le.lt.${b.created},and(cree_le.eq.${b.created},id.${b.type==='observation'?'lte':'lt'}.${b.id})`);
  }
  const {data,error}=await request;if(error)throw error;
  const rows=data||[];return {items:rows.slice(0,PAGE_SIZE).map(s=>bilan({...s,blob:{checkpoint:s.checkpoint}})),hasMore:rows.length>PAGE_SIZE};
}
async function read(query){
  const [entries,checkpoints]=await Promise.all([Journal.lireJournal(query),readCheckpoints(query)]);
  return page(entries.items.map(observation),checkpoints.items,query,!!entries.nextCursor||checkpoints.hasMore);
}
module.exports={validate,read,page,compare,observation,bilan,dayOf,startDay,nextDay};
