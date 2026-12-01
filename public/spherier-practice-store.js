// One queue owns every snapshot edit: practice, answers and the priority list.
// Notes have their own API and never enter these snapshots.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./spherier-core'),require('./spherier-priorities-core'));
  else root.SpherierPracticeStore=factory(root.SpherierCore,root.SpherierPriorities);
})(typeof globalThis!=='undefined'?globalThis:this,function(Core,Priorities){
  'use strict';
  const fields=['action','situation','evidence','observation'];
  const clean=entry=>Object.fromEntries(fields.map(key=>[key,(entry?.[key]||'').trim()]));
  const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
  const equal=(a,b)=>Core.equal(stable(a),stable(b));
  const same=(a,b)=>equal(clean(a),clean(b));
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  function create({clientId,reference,data,fetcher,storage,delay=1500,conservation,changed=()=>{}}){
    let remote=Core.clone(data),patch={},levelPatch={},priorityPatch=null,sentPatch={},sentLevels={},sentPriorities=null,attempts=[];
    let conflicts=[],inFlight=false,refreshing=false,timer,queued=false,epoch=0,retries=0;
    let message='Enregistrement automatique',variant='';
    const settled=[];
    const known=new Set(reference.competencies.map(c=>c.id));
    const draftKey=storage.key(`spherier-suivi-practice-v1-${clientId}`);
    const practice=()=>remote.snapshot?.blob?.practice||{};
    const prioritiesOf=value=>({current:value.snapshot?.blob?.selections?.current||[],later:value.snapshot?.blob?.selections?.later||[],priorites:value.priorites||value.snapshot?.blob?.priorites||{}});
    const baseline=()=>({practice:practice(),levels:remote.computed.levels,priorities:prioritiesOf(remote)});
    const local=()=>({...Core.clone(practice()),...Core.clone(patch)});
    const levels=()=>({...Core.clone(remote.computed.levels),...levelPatch});
    const priorities=()=>Core.clone(priorityPatch||prioritiesOf(remote));
    const dirty=()=>Object.keys(patch).length>0||Object.keys(levelPatch).length>0||priorityPatch!==null;
    const pending=()=>inFlight||dirty();
    const inspect=()=>({data:remote,practice:local(),levels:levels(),priorities:priorities(),conflicts,patch,levelPatch,priorityPatch,pending:pending(),inFlight,message,variant});
    const emit=()=>changed(inspect());
    function persist(){
      if(dirty())storage.write(draftKey,JSON.stringify({version:2,base:baseline(),basePractice:practice(),baseSnapshotId:remote.snapshot?.id||null,patch,levelPatch,priorityPatch,sentPatch,sentLevels,sentPriorities,attempts,conflicts}));
      else storage.remove(draftKey);
    }
    const schedule=()=>{clearTimeout(timer);timer=setTimeout(()=>void save(),delay);};
    function status(idle='À jour'){
      message=conflicts.length?'Une modification a aussi été faite sur un autre appareil. Choisis la version à conserver.':dirty()?'Enregistrement automatique…':idle;
      variant=conflicts.length?'conflit':dirty()?'encours':'enregistree';
    }
    function validate(value){
      if(!value||!Object.hasOwn(value,'snapshot')||!object(value.computed?.levels))throw Error('Réponse de sauvegarde incomplète.');
      return value;
    }
    function rebase(next,before=baseline()){
      validate(next);
      const unresolved=conflicts;conflicts=[];
      const witnesses=[...attempts,{practice:sentPatch,levels:sentLevels,priorities:sentPriorities}];
      const theirs={practice:next.snapshot?.blob?.practice||{},levels:next.computed.levels,priorities:prioritiesOf(next)};
      const merge=(kind,entries,oldValues,newValues,witness,equals)=>{
        for(const [code,ours] of Object.entries(entries)){
          if(equals(ours,newValues[code])){delete entries[code];continue;}
          const ownCommit=witness.some(attempt=>Object.hasOwn(attempt,code)&&equals(newValues[code],attempt[code]));
          if((!ownCommit&&!equals(newValues[code],oldValues[code]))||unresolved.some(c=>(c.kind||'practice')===kind&&c.code===code))
            conflicts.push({kind,code,remote:Core.clone(newValues[code]??(kind==='level'?0:{}))});
        }
      };
      merge('practice',patch,before.practice||{},theirs.practice,witnesses.map(w=>w.practice||{}),same);
      merge('level',levelPatch,before.levels||{},theirs.levels,witnesses.map(w=>w.levels||{}),equal);
      if(priorityPatch){
        if(equal(priorityPatch,theirs.priorities))priorityPatch=null;
        else if((!equal(theirs.priorities,before.priorities)&&!witnesses.some(w=>equal(theirs.priorities,w.priorities)))||unresolved.some(c=>c.kind==='priorities'))
          conflicts.push({kind:'priorities',code:'',remote:Core.clone(theirs.priorities)});
      }
      remote=Core.clone(next);sentPatch={};sentLevels={};sentPriorities=null;attempts=[];epoch++;
      status();persist();emit();
    }
    const raw=storage.read(draftKey);
    if(raw!==null){
      try{
        const draft=JSON.parse(raw);
        if(!object(draft?.basePractice)||!object(draft.patch))throw Error();
        for(const [code,entry] of Object.entries(draft.patch)){
          if(!known.has(code)||!object(entry)||fields.some(k=>entry[k]!==undefined&&(typeof entry[k]!=='string'||entry[k].length>2000)))throw Error();
        }
        for(const [code,value] of Object.entries(draft.levelPatch||{}))if(!known.has(code)||![0,1,2,3].includes(value))throw Error();
        if(draft.priorityPatch)validatePriorities(draft.priorityPatch);
        patch=draft.patch;levelPatch=draft.levelPatch||{};priorityPatch=draft.priorityPatch||null;
        sentPatch=draft.sentPatch||{};sentLevels=draft.sentLevels||{};sentPriorities=draft.sentPriorities||null;
        attempts=Array.isArray(draft.attempts)?draft.attempts:[];
        conflicts=draft.conflicts||[];
        rebase(remote,draft.base||{...baseline(),practice:draft.basePractice});
        if(dirty()&&!conflicts.length)schedule();
      }catch{message='Un brouillon local n’a pas pu être relu. Il est conservé sur cet appareil.';variant='echec';}
    }
    function edited(){status();persist();emit();schedule();}
    function edit(code,key,text){
      if(!known.has(code)||!['action','situation','evidence'].includes(key)||typeof text!=='string'||text.length>2000)throw Error('Champ de pratique invalide.');
      patch[code]={...clean(practice()[code]),...(patch[code]||{}),[key]:text};
      if(!inFlight&&same(patch[code],practice()[code])){delete patch[code];conflicts=conflicts.filter(c=>c.kind!=='practice'||c.code!==code);}
      edited();
    }
    function editLevel(code,value){
      if(!known.has(code)||![0,1,2,3].includes(value))throw Error('Réponse invalide.');
      levelPatch[code]=value;
      if(!inFlight&&value===(remote.computed.levels[code]||0)){delete levelPatch[code];conflicts=conflicts.filter(c=>c.kind!=='level'||c.code!==code);}
      edited();
    }
    function validatePriorities(value){
      if(!object(value)||!Array.isArray(value.current)||!Array.isArray(value.later)||value.current.length>3||new Set([...value.current,...value.later]).size!==value.current.length+value.later.length||[...value.current,...value.later].some(code=>!known.has(code)))throw Error('Priorités invalides.');
    }
    function editPriorities(value){
      validatePriorities(value);priorityPatch=Priorities.materialize(Core.clone(value),{current:[...value.current],later:[...value.later]});
      if(!inFlight&&equal(priorityPatch,prioritiesOf(remote))){priorityPatch=null;conflicts=conflicts.filter(c=>c.kind!=='priorities');}
      edited();
    }
    async function read(){
      const response=await fetcher(`/api/state?uuid=${encodeURIComponent(clientId)}`,{cache:'no-store'});
      if(!response.ok)throw Error('Actualisation impossible.');return validate(await response.json());
    }
    async function save(){
      clearTimeout(timer);
      if(inFlight){queued=true;return;}
      if(conflicts.length)return;
      if(!dirty()){message='Enregistré';variant='enregistree';emit();return;}
      const sent={practice:Core.clone(patch),levels:Core.clone(levelPatch),priorities:Core.clone(priorityPatch)};
      const blob=remote.snapshot?.blob||{},selection=priorities(),audit=Core.clone(remote.audit||blob.audit||{});
      // Reassessment does not change where the member stopped their evaluation.
      audit.passees=(audit.passees||[]).filter(code=>!(Object.hasOwn(levelPatch,code)&&levelPatch[code]>0));
      attempts.push(Core.clone(sent));
      sentPatch=Core.clone(sent.practice);sentLevels=Core.clone(sent.levels);sentPriorities=Core.clone(sent.priorities);persist();
      inFlight=true;message='Enregistrement…';variant='encours';emit();
      try{
        const response=await fetcher('/api/snapshot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          uuid:clientId,base_snapshot_id:remote.snapshot?.id||null,kind:'autosave',referential_version:reference.version,
          levels:levels(),selections:{current:selection.current,later:selection.later},
          priorites:selection.priorites,audit,practice:local(),
        })});
        if(response.status===409){
          rebase(await read());
          if(!conflicts.length&&dirty()){
            if(++retries>2)throw Error('Ton espace change encore sur un autre appareil. Réessaie dans un instant.');
            queued=true;
          }
          return;
        }
        const saved=await response.json();
        if(!response.ok)throw Error(saved.erreur||'Enregistrement impossible.');
        validate(saved);if(!saved.snapshot?.id)throw Error('Confirmation de sauvegarde manquante.');
        // Acknowledge only the intent sent. Edits made during the POST stay queued.
        for(const [code,entry] of Object.entries(sent.practice))if(patch[code]&&same(patch[code],entry))delete patch[code];
        for(const [code,value] of Object.entries(sent.levels))if(levelPatch[code]===value)delete levelPatch[code];
        if(sent.priorities&&equal(priorityPatch,sent.priorities))priorityPatch=null;
        remote=Core.clone(saved);sentPatch={};sentLevels={};sentPriorities=null;attempts=[];epoch++;retries=0;
        status('Enregistré');persist();if(dirty())queued=true;
      }catch(error){
        const reason=['TimeoutError','AbortError'].includes(error.name)?'Le serveur met trop de temps à répondre.':error.message;
        message=`Non enregistré. ${reason} ${conservation()}`;variant='echec';retries=0;
      }finally{
        inFlight=false;emit();if(queued){queued=false;void save();}
        settled.splice(0).forEach(resolve=>resolve());
      }
    }
    async function drain(){
      await save();
      while(inFlight)await new Promise(resolve=>settled.push(resolve));
      return !pending()&&!conflicts.length;
    }
    async function refresh(){
      if(inFlight||refreshing)return;
      refreshing=true;const started=epoch;
      try{
        const next=await read();if(inFlight||started!==epoch)return;
        rebase(next);if(dirty()&&!conflicts.length)schedule();
      }catch{
        if(!pending()){message='Actualisation impossible pour le moment. Le contenu affiché peut ne pas être à jour.';variant='echec';emit();}
      }finally{refreshing=false;}
    }
    function resolve(code,choice,kind='practice'){
      if(!conflicts.some(c=>(c.kind||'practice')===kind&&c.code===code)||!['local','remote'].includes(choice))return;
      if(choice==='remote'){
        if(kind==='priorities')priorityPatch=null;else if(kind==='level')delete levelPatch[code];else delete patch[code];
      }
      conflicts=conflicts.filter(c=>(c.kind||'practice')!==kind||c.code!==code);status();persist();emit();
      if(!conflicts.length)void save();
    }
    return {edit,editLevel,editPriorities,save,drain,refresh,resolve,pending,inspect};
  }
  return {create};
});
