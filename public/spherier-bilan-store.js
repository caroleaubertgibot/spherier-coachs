// Explicit dated checkpoints. A submitted request is immutable and safe to retry.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.SpherierBilanStore=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const clone=value=>JSON.parse(JSON.stringify(value));
  function create({clientId,reference,practice,fetcher,storage,conservation,changed=()=>{},created=()=>{},id=()=>crypto.randomUUID()}){
    const key=storage.key(`spherier-bilan-v1-${clientId}`);
    let draft='',request=null,busy=false,error='',last=null,blocked=false;
    const inspect=()=>({draft,request:clone(request),busy,error,last});
    const emit=()=>changed(inspect());
    const persist=()=>{if(blocked)return;if(draft||request)storage.write(key,JSON.stringify({version:1,draft,request}));else storage.remove(key);};
    const raw=storage.read(key);
    if(raw!==null)try{
      const value=JSON.parse(raw);
      if(value.version!==1||typeof value.draft!=='string'||value.draft.length>2000||value.request&&(value.request.uuid!==clientId||!value.request.checkpoint?.id||typeof value.request.checkpoint.observation!=='string'))throw Error();
      draft=value.draft;request=value.request||null;
      if(request)error='La confirmation du dernier bilan manque. Réessaie pour la retrouver.';
    }catch{
      // Never replace an unreadable draft unless a copy can first be kept.
      blocked=!storage.write(key+':illisible:'+Date.now(),raw);
      error='Le brouillon précédent ne peut pas être relu. Une copie est conservée si le stockage le permet.';
    }
    function edit(value){
      if(typeof value!=='string'||value.length>2000)throw Error('Observation limitée à 2000 caractères.');
      if(request||busy)return;draft=value;error='';persist();emit();
    }
    async function createCheckpoint(){
      if(busy)return null;
      busy=true;error='';emit();
      try{
        if(!request){
          if(!await practice.drain())throw Error('Une modification du suivi reste à enregistrer ou à vérifier. Termine sa sauvegarde avant de créer le bilan.');
          const saved=practice.inspect().data,blob=saved.snapshot?.blob||{};
          request={uuid:clientId,base_snapshot_id:saved.snapshot?.id||null,kind:'checkpoint',referential_version:reference.version,
            label:'Bilan du '+new Date().toLocaleDateString('fr-FR'),checkpoint:{id:id(),observation:draft.trim()},
            levels:clone(saved.computed.levels),selections:clone(blob.selections||{current:[],later:[]}),
            priorites:clone(saved.priorites||blob.priorites||{}),practice:clone(blob.practice||{}),audit:clone(saved.audit||blob.audit||{}),
          };
          persist();
        }
        const response=await fetcher('/api/snapshot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
        const data=await response.json();
        if(response.status===409&&!data.code){
          request=null;persist();await practice.refresh();
          throw Error('Le suivi a changé pendant la préparation du bilan. Relis tes réponses et tes priorités, puis crée le bilan.');
        }
        if(!response.ok)throw Error(data.erreur||'La confirmation du bilan n’est pas disponible.');
        const snapshot=data.snapshot;
        if(!snapshot?.id||snapshot.blob?.checkpoint?.id!==request.checkpoint.id)throw Error('Confirmation du bilan incomplète.');
        last=clone(snapshot);request=null;draft='';persist();
        // A replay can return an old checkpoint. Refresh the current state instead of installing it.
        await practice.refresh();created(last);return last;
      }catch(err){error=`${err.message} ${conservation()}`;return null;}
      finally{busy=false;emit();}
    }
    async function read(query={}){
      const params=new URLSearchParams({uuid:clientId,...query});
      const response=await fetcher('/api/history?'+params,{cache:'no-store'}),data=await response.json();
      if(!response.ok)throw Error(data.erreur||'Lecture des bilans impossible.');
      if(query.progress){if(!data.progress||!Array.isArray(data.progress.items))throw Error('Liste des progrès incomplète.');return data.progress;}
      if(query.id){if(!data.snapshot?.id)throw Error('Bilan introuvable.');return data.snapshot;}
      if(!Array.isArray(data.items))throw Error('Liste des bilans incomplète.');return data;
    }
    return {edit,create:createCheckpoint,inspect,read,pending:()=>busy||!!request,hasDraft:()=>!!draft};
  }
  function compare(before,after,reference){
    if(before.id===after.id)throw Error('Choisis deux bilans différents.');
    if(before.cree_le>after.cree_le)throw Error('Le bilan de départ doit précéder le bilan d’arrivée.');
    if(before.blob.referential_version!==after.blob.referential_version)throw Error('Ces bilans utilisent des versions différentes du référentiel. Tu peux les lire séparément.');
    const a=before.blob.levels||{},b=after.blob.levels||{};
    // Names stored with the checkpoint define its codes. Old snapshots fall back to current codes.
    const codes=s=>new Set(s.blob.checkpoint?.competencies?.map(c=>c.code)||reference.competencies.map(c=>c.id));
    const ca=codes(before),cb=codes(after),rated=v=>[1,2,3].includes(v);
    const common=[...ca].filter(c=>cb.has(c)&&rated(a[c])&&rated(b[c]));
    const percent=values=>common.length?Math.round(common.filter(c=>values[c]===3).length/common.length*100):null;
    return {common:common.length,before:percent(a),after:percent(b),
      changes:common.filter(c=>a[c]!==b[c]).map(code=>({code,before:a[code],after:b[code]})),
      added:[...cb].filter(c=>rated(b[c])&&(!ca.has(c)||!rated(a[c]))).length,
      removed:[...ca].filter(c=>rated(a[c])&&(!cb.has(c)||!rated(b[c]))).length};
  }
  return {create,compare};
});
