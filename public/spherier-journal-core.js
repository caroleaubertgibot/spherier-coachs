(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SpherierJournalCore=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='0001-01-01'&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
  const today=(now=new Date())=>`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  function bounds(period,from='',to='',day=today()){
    const date=new Date(day+'T12:00:00Z'),iso=d=>d.toISOString().slice(0,10),year=date.getUTCFullYear(),month=date.getUTCMonth();
    if(period==='month')return [iso(new Date(Date.UTC(year,month,1,12))),iso(new Date(Date.UTC(year,month+1,0,12)))];
    if(period==='previous')return [iso(new Date(Date.UTC(year,month-1,1,12))),iso(new Date(Date.UTC(year,month,0,12)))];
    if(period==='quarter'){date.setUTCDate(date.getUTCDate()-89);return [iso(date),day];}
    return period==='custom'?[from,to]:['',''];
  }
  const query=q=>({from:q?.from||'',to:q?.to||'',code:q?.code||'all'});
  const key=q=>JSON.stringify(query(q));
  const matches=(e,q)=>!((q.from&&e.date<q.from)||(q.to&&e.date>q.to)||(q.code==='general'&&e.code)||(q.code!=='all'&&q.code!=='general'&&e.code!==q.code));
  const compare=(a,b)=>b.date.localeCompare(a.date)||(b.createdAt||'').localeCompare(a.createdAt||'')||b.id.localeCompare(a.id);
  return {validDate,today,bounds,query,key,matches,compare};
});
