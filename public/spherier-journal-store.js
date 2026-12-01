(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./spherier-journal-core'));
  else root.SpherierJournalStore=factory(root.SpherierJournalCore);
})(typeof globalThis!=='undefined'?globalThis:this,function(Core){
  'use strict';
  const copy=value=>JSON.parse(JSON.stringify(value));
  function create({clientId,reference,fetcher,storage,changed=()=>{},added=()=>{},conservation=()=>'',id=()=>crypto.randomUUID()}){
    const known=new Set(reference.competencies.map(c=>c.id)),rows=new Map(),queries=new Map();
    const storageKey=storage.key(`spherier-journal-v1-${clientId}`);
    let readable=true,raw=null,drafts={},outbox=[],preferences={period:'all',from:'',to:'',competence:'all'},selected='',epoch=0,warning='';
    const entryValid=e=>e&&typeof e.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(e.id)&&Core.validDate(e.date)&&(e.code===null||typeof e.code==='string')&&typeof e.text==='string'&&e.text.trim()&&e.text.length<=2000;
    const draft=code=>drafts[code||'']||{text:'',date:Core.today()};
    const inspect=()=>({drafts:copy(drafts),outbox:outbox.map(job=>({...job})),preferences:copy(preferences),selected,warning,entries:[...rows.values()].sort(Core.compare)});
    const emit=()=>changed(inspect());
    function persist(){if(!readable)return;storage.write(storageKey,JSON.stringify({version:1,drafts,outbox:outbox.map(({entry,error})=>({entry,error})),preferences,selected}));}
    try{
      raw=storage.read(storageKey);
      if(raw){
        const data=JSON.parse(raw);
        if(data?.version!==1||!data.drafts||Array.isArray(data.drafts)||!Array.isArray(data.outbox)||data.outbox.some(j=>!entryValid(j.entry)))throw Error();
        for(const [code,d] of Object.entries(data.drafts))if(typeof d?.text!=='string'||d.text.length>2000||typeof d.date!=='string'||(code&&!known.has(code)))throw Error();
        drafts=data.drafts;outbox=data.outbox.map(j=>({entry:j.entry,error:j.error||'',inFlight:false}));
        if(['month','previous','quarter','all','custom'].includes(data.preferences?.period))preferences={...preferences,...data.preferences};
        selected=known.has(data.selected)?data.selected:'';
      }
    }catch{
      readable=storage.write(storageKey+':illisible:'+Date.now(),raw);
      if(!readable)storage.warn?.();
      warning='Un ancien brouillon du journal ne peut pas être relu. Sa copie reste conservée sur cet appareil.';
    }
    function edit(code,patch){
      if(code&&!known.has(code))throw Error('Compétence inconnue.');
      const next={...draft(code),...patch};if(typeof next.text!=='string'||next.text.length>2000||typeof next.date!=='string')throw Error('Brouillon invalide.');
      drafts[code||'']=next;selected=code||'';persist();emit();
    }
    function setPreferences(value){preferences={...preferences,...value};persist();}
    function select(code){selected=code||'';persist();}
    function get(query){
      const q=Core.query(query),key=Core.key(q);
      if(!queries.has(key)){
        queries.set(key,{query:q,ids:[],nextCursor:null,loaded:false,loading:false,error:'',generation:0});
        void read(q);
      }
      const page=queries.get(key);
      return {...page,items:page.ids.map(id=>rows.get(id)).filter(Boolean),hasMore:!!page.nextCursor};
    }
    async function read(query,{more=false}={}){
      const q=Core.query(query),key=Core.key(q);
      if((q.from&&!Core.validDate(q.from))||(q.to&&!Core.validDate(q.to))||(q.from&&q.to&&q.from>q.to))return;
      if(!queries.has(key))queries.set(key,{query:q,ids:[],nextCursor:null,loaded:false,loading:false,error:'',generation:0});
      const page=queries.get(key);
      if(page.loading||more&&!page.nextCursor)return;
      const startedEpoch=epoch,generation=++page.generation;
      page.loading=true;page.error='';emit();
      try{
        const params=new URLSearchParams({uuid:clientId,...q});if(more)params.set('cursor',page.nextCursor);
        const response=await fetcher('/api/journal?'+params,{cache:'no-store'}),data=await response.json();
        if(!response.ok)throw Error(data.erreur||'Lecture du journal impossible.');
        if(!Array.isArray(data.items)||data.items.some(e=>!entryValid(e))||(data.nextCursor!==null&&typeof data.nextCursor!=='string'))throw Error('Réponse du journal incomplète.');
        if(startedEpoch!==epoch||generation!==page.generation)return;
        data.items.forEach(e=>rows.set(e.id,e));
        page.ids=[...new Set([...(more?page.ids:[]),...data.items.map(e=>e.id)])];page.nextCursor=data.nextCursor;page.loaded=true;
      }catch(error){if(startedEpoch===epoch)page.error='Lecture impossible. '+error.message;}
      finally{
        if(generation===page.generation){page.loading=false;emit();if(startedEpoch!==epoch)void read(q);}
      }
    }
    async function send(job){
      if(!outbox.includes(job))return;
      if(job.inFlight){job.queued=true;return;}
      job.inFlight=true;job.error='';emit();
      try{
        const response=await fetcher('/api/journal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({uuid:clientId,...job.entry})});
        const data=await response.json();if(!response.ok)throw Error(data.erreur||'Ajout impossible.');
        if(!entryValid(data.entry)||data.entry.id!==job.entry.id||data.entry.text!==job.entry.text||data.entry.date!==job.entry.date||data.entry.code!==job.entry.code)throw Error('Confirmation d’ajout incomplète.');
        rows.set(data.entry.id,data.entry);outbox=outbox.filter(item=>item!==job);epoch++;
        const key=job.entry.code||'',current=draft(key),cleared=current.text.trim()===job.entry.text&&current.date===job.entry.date;
        if(cleared)delete drafts[key];persist();
        // Keep the confirmed entry visible while refreshing paginated results.
        for(const page of queries.values()){
          if(Core.matches(data.entry,page.query))page.ids=[...new Set([data.entry.id,...page.ids])].sort((a,b)=>Core.compare(rows.get(a),rows.get(b)));
          if(!page.loading)void read(page.query);
        }
        emit();added({entry:data.entry,cleared});
      }catch(error){
        job.error=`Ajout non confirmé. ${['TimeoutError','AbortError'].includes(error.name)?'Le serveur met trop de temps à répondre.':error.message} ${conservation()}`;persist();
      }finally{job.inFlight=false;emit();if(job.queued){job.queued=false;void send(job);}}
    }
    function add(code){
      const current=draft(code),text=current.text.trim();
      if(!text||!Core.validDate(current.date)||current.date>Core.today()||(code&&!known.has(code)))throw Error('Renseigne une observation et une date valide.');
      let job=outbox.find(j=>j.entry.code===(code||null)&&j.entry.text===text&&j.entry.date===current.date);
      if(!job){job={entry:{id:id(),code:code||null,date:current.date,text},inFlight:false,error:''};outbox.push(job);persist();}
      void send(job);return job.entry.id;
    }
    const flush=()=>Promise.all(outbox.map(send));
    const refresh=()=>Promise.all([...queries.values()].map(page=>read(page.query)));
    return {edit,select,setPreferences,add,get,read,refresh,flush,inspect,draft,retry:entryId=>{const job=outbox.find(j=>j.entry.id===entryId);if(job)return send(job);},pending:()=>outbox.length>0,hasDraft:()=>Object.values(drafts).some(d=>d.text.trim())};
  }
  return {create};
});
