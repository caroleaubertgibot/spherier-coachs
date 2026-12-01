// Shared note queue. A response confirms only the text that request sent.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SpherierNoteStore=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function create({clientId,notes,fetcher,storage,delay=1500,conservation,changed=()=>{},jobs=new Map()}){
    const settled=[];
    const key=code=>storage.key(`spherier-v2-note-${clientId}-${code}`);
    const dirty=job=>job.pendingText.trim()!==job.text.trim();
    const emit=(code,job)=>{changed(code,job);job.render?.();};
    const status=(code,job,message,variant)=>{job.message=message;job.variant=variant;emit(code,job);};
    const schedule=(code,job)=>{clearTimeout(job.timer);job.timer=setTimeout(()=>void save(code),delay);};
    function open(code){
      if(jobs.has(code))return jobs.get(code);
      const oldKey=`spherier-v2-note-${clientId}-${code}`,draftKey=key(code),baseKey=draftKey+'-base';
      let importedText=null,importedBase=null;
      if(storage.read(draftKey)===null){
        try{
          const source=storage.read(oldKey)!==null?oldKey:storage.keys().find(k=>k.startsWith(oldKey+':onglet:')&&!k.endsWith('-base'));
          if(source){
            importedText=storage.read(source);importedBase=storage.read(source+'-base');
            const textSaved=importedText!==null&&storage.write(draftKey,importedText);
            const baseSaved=importedBase===null||storage.write(baseKey,importedBase);
            if(source===oldKey&&textSaved&&baseSaved&&storage.read(source)===importedText){storage.remove(source);storage.remove(source+'-base');}
          }
        }catch{storage.warn();}
      }
      const remote=notes()[code]||{texte:'',revision:null};
      const draft=storage.read(draftKey)??importedText,rawBase=storage.read(baseKey)??importedBase;
      let base;try{base=rawBase===null?{}:JSON.parse(rawBase)||{};}catch{base={};}
      const job={revision:remote.revision??null,text:remote.texte||'',pendingText:draft??remote.texte??'',inFlight:false,queued:false,message:'',variant:'',refreshing:false};
      if(draft!==null){
        if(!dirty(job)){storage.remove(draftKey);storage.remove(baseKey);}
        else{
          if(base.sentText!==job.text)job.revision=Number.isSafeInteger(base.revision)&&base.revision>0?base.revision:null;
          storage.write(baseKey,JSON.stringify({revision:job.revision}));
        }
      }
      jobs.set(code,job);
      if(dirty(job)){job.message='Enregistrement automatique…';job.variant='encours';schedule(code,job);}
      emit(code,job);return job;
    }
    function edit(code,text){
      const job=open(code),baseKey=key(code)+'-base';
      if(storage.read(baseKey)===null)storage.write(baseKey,JSON.stringify({revision:job.revision}));
      job.pendingText=text;storage.write(key(code),text);
      status(code,job,'Enregistrement automatique…','encours');schedule(code,job);
    }
    async function save(code){
      const job=jobs.get(code);if(!job)return;
      clearTimeout(job.timer);
      if(job.inFlight){job.queued=true;return;}
      const text=job.pendingText,draftKey=key(code),baseKey=draftKey+'-base';
      if(!dirty(job)){
        if(storage.read(draftKey)===text){storage.remove(draftKey);storage.remove(baseKey);}
        status(code,job,'Enregistrée','enregistree');return;
      }
      job.inFlight=true;status(code,job,'Enregistrement…','encours');
      try{
        storage.write(baseKey,JSON.stringify({revision:job.revision,sentText:text.trim()}));
        const response=await fetcher('/api/note',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({uuid:clientId,code,texte:text,base_revision:job.revision})});
        const data=await response.json();
        if(!response.ok)throw Error(data.erreur||'Enregistrement impossible.');
        if(!data.note||typeof data.note.texte!=='string'||!Number.isSafeInteger(data.note.revision)||data.note.revision<1)throw Error('Réponse de sauvegarde incomplète. Réessaie.');
        job.revision=data.note.revision;job.text=data.note.texte;notes()[code]=data.note;
        if(storage.read(draftKey)===text&&text.trim()===job.text.trim()){storage.remove(draftKey);storage.remove(baseKey);}
        else if(storage.read(draftKey)!==null)storage.write(baseKey,JSON.stringify({revision:job.revision}));
        const newer=dirty(job);
        status(code,job,newer?'Derniers mots en attente d’enregistrement':'Enregistrée',newer?'':'enregistree');
        if(newer)job.queued=true;
      }catch(error){
        const message=['TimeoutError','AbortError'].includes(error.name)?'Le serveur met trop de temps à répondre. Tu peux réessayer.':error.message;
        // A new save requested during this failed request (for example on reconnect)
        // still owns one retry. With no new request, the queue stops here.
        status(code,job,`Non enregistrée. ${message} ${conservation()}`,'echec');
      }finally{
        job.inFlight=false;emit(code,job);
        if(job.queued){job.queued=false;void save(code);}
        settled.splice(0).forEach(resolve=>resolve());
      }
    }
    async function refresh(code){
      const job=jobs.get(code);if(!job)return;
      if(job.refreshing){job.refreshAgain=true;return;}
      job.refreshing=true;
      try{
        const response=await fetcher(`/api/state?uuid=${encodeURIComponent(clientId)}`,{cache:'no-store'});
        if(!response.ok)throw Error('Lecture indisponible');
        const data=await response.json();
        if(!data.notes||typeof data.notes!=='object'||Array.isArray(data.notes))throw Error('Lecture incomplète');
        const remote=data.notes[code]||{texte:'',revision:null};
        if(typeof remote.texte!=='string'||(remote.revision!==null&&(!Number.isSafeInteger(remote.revision)||remote.revision<1)))throw Error('Version de note invalide');
        if((remote.revision??0)<(job.revision??0)||job.inFlight||dirty(job))return;
        const updated=remote.texte!==job.text;
        job.revision=remote.revision;job.text=remote.texte;job.pendingText=remote.texte;notes()[code]=remote;
        if(updated||job.variant==='echec'){job.message='Note actualisée depuis ton espace';job.variant='enregistree';}
        emit(code,job);
      }catch{
        if(!job.inFlight&&!dirty(job))status(code,job,'Actualisation impossible pour le moment. La note affichée peut ne pas être à jour.','echec');
      }finally{
        job.refreshing=false;
        if(job.refreshAgain){job.refreshAgain=false;void refresh(code);}
      }
    }
    const pending=()=>[...jobs.values()].some(job=>job.inFlight||dirty(job));
    const flush=()=>Promise.all([...jobs].filter(([,job])=>dirty(job)||job.inFlight).map(([code])=>save(code)));
    async function drain(){
      await flush();
      // The queued request may contain words typed while the first request ran.
      // A failed save stays dirty and returns false, without an endless retry loop.
      while([...jobs.values()].some(job=>job.inFlight))await new Promise(resolve=>settled.push(resolve));
      return !pending();
    }
    return {jobs,open,edit,save,refresh,pending,flush,drain};
  }
  return {create};
});
