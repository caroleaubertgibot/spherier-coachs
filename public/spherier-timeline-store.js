(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./spherier-journal-core'));else root.SpherierTimelineStore=factory(root.SpherierJournalCore);})(typeof globalThis!=='undefined'?globalThis:this,function(Core){
  const valid=e=>e&&['observation','bilan'].includes(e.type)&&typeof e.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(e.id)&&Core.validDate(e.date)&&typeof e.text==='string'&&e.text.length<=2000&&(e.code===null||typeof e.code==='string');
  function create({clientId,fetcher,changed=()=>{}}){
    const pages=new Map();let epoch=0;
    const make=q=>({query:q,items:[],loaded:false,loading:false,error:'',nextCursor:null});
    function get(query){const q=Core.query(query),key=Core.key(q);if(!pages.has(key)){pages.set(key,make(q));void read(q);}const p=pages.get(key);return {...p,hasMore:!!p.nextCursor};}
    async function read(query,{more=false}={}){
      const q=Core.query(query),key=Core.key(q);
      if(q.from&&!Core.validDate(q.from)||q.to&&!Core.validDate(q.to)||q.from&&q.to&&q.from>q.to)return;
      if(!pages.has(key))pages.set(key,make(q));const p=pages.get(key);
      if(p.loading||more&&!p.nextCursor)return;
      p.loading=true;p.error='';const started=epoch;changed();
      try{
        const params=new URLSearchParams({uuid:clientId,...q});if(more)params.set('cursor',p.nextCursor);
        const response=await fetcher('/api/timeline?'+params,{cache:'no-store'}),data=await response.json();
        if(!response.ok)throw Error(data.erreur||'Lecture impossible.');
        if(!Array.isArray(data.items)||data.items.some(e=>!valid(e))||data.nextCursor!==null&&typeof data.nextCursor!=='string')throw Error('Réponse de la ligne de temps incomplète.');
        if(started!==epoch)return;
        p.items=[...new Map([...(more?p.items:[]),...data.items].map(e=>[e.type+':'+e.id,e])).values()];p.nextCursor=data.nextCursor;p.loaded=true;
      }catch(error){if(started===epoch)p.error=error.message;}
      finally{p.loading=false;changed();if(started!==epoch)void read(q);}
    }
    function refresh(){epoch++;return Promise.all([...pages.values()].map(p=>read(p.query)));}
    return {get,read,refresh};
  }
  return {create};
});
