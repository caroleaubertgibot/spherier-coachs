// Read-only increases recorded during the three calendar months before a bilan.
const {creerClientServeur,TABLE_SNAPSHOTS}=require('./supabase-client');
const {dayOf,startDay}=require('./timeline');
const PAGE_SIZE=200;
const rated=value=>[1,2,3].includes(value);
const stamp=value=>new Date(value).toISOString().slice(0,19)+'.'+(String(value).match(/\.(\d{1,6})/)?.[1]||'').padEnd(6,'0')+'Z';
const compare=(a,b)=>stamp(a.cree_le).localeCompare(stamp(b.cree_le))||a.id.localeCompare(b.id);
function period(target){
  const to=dayOf(target.cree_le),[year,month,day]=to.split('-').map(Number);
  const first=new Date(Date.UTC(year,month-4,1));
  const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  first.setUTCDate(Math.min(day,last));
  return {from:first.toISOString().slice(0,10),to};
}
function accumulator(target,baseline=null){
  const dates=period(target),previous=new Map(),increases=new Map(),catalog=target.blob.checkpoint?.competencies;
  const allowed=new Set(catalog?catalog.map(c=>c.code):Object.keys(target.blob.levels||{}));
  let compared=false;
  function consume(row,record=true){
    if(row.blob.referential_version!==target.blob.referential_version){previous.clear();increases.clear();compared=false;return;}
    for(const [code,level] of Object.entries(row.blob.levels||{})){
      if(!allowed.has(code)||!rated(level))continue;
      if(record&&previous.has(code)){
        compared=true;
        if(level>previous.get(code))increases.set(code,{code,before:previous.get(code),after:level,at:row.cree_le});
      }
      previous.set(code,level);
    }
  }
  if(baseline)consume(baseline,false);
  return {consume,finish(){return {...dates,compared,items:[...increases.values()].map(item=>({...item,current:target.blob.levels?.[item.code]??null})).sort((a,b)=>stamp(b.at).localeCompare(stamp(a.at))||a.code.localeCompare(b.code))};}};
}
function calculate(target,rows){
  const from=startDay(period(target).from),history=rows.filter(s=>compare(s,target)<=0).sort(compare);
  const baseline=history.filter(s=>stamp(s.cree_le)<stamp(from)).at(-1);
  const calc=accumulator(target,baseline);
  history.filter(s=>stamp(s.cree_le)>=stamp(from)).forEach(s=>calc.consume(s));
  return calc.finish();
}
async function read(clientId,target){
  const client=creerClientServeur(),from=startDay(period(target).from);
  const columns='id,cree_le,referential_version:blob->referential_version,levels:blob->levels';
  const row=s=>({id:s.id,cree_le:s.cree_le,blob:{referential_version:s.referential_version,levels:s.levels||{}}});
  const {data:base,error:baseError}=await client.from(TABLE_SNAPSHOTS).select(columns).eq('client_id',clientId)
    .lt('cree_le',from).order('cree_le',{ascending:false}).order('id',{ascending:false}).limit(1);
  if(baseError)throw baseError;
  const calc=accumulator(target,base?.[0]?row(base[0]):null);let boundary=null;
  for(;;){
    let query=client.from(TABLE_SNAPSHOTS).select(columns).eq('client_id',clientId).gte('cree_le',from)
      .or(`cree_le.lt.${target.cree_le},and(cree_le.eq.${target.cree_le},id.lte.${target.id})`)
      .order('cree_le',{ascending:true}).order('id',{ascending:true}).limit(PAGE_SIZE);
    if(boundary)query=query.or(`cree_le.gt.${boundary.cree_le},and(cree_le.eq.${boundary.cree_le},id.gt.${boundary.id})`);
    const {data,error}=await query;if(error)throw error;
    for(const s of data||[])calc.consume(row(s));
    if(!data||data.length<PAGE_SIZE)break;
    boundary=data.at(-1);
  }
  return calc.finish();
}
module.exports={period,calculate,read,compare};
