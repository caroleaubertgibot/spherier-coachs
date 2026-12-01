(async function(){
 'use strict';
 const transfer=window.SpherierDraftTransfer;
 const params=new URL(location.href).searchParams,id=params.get('c'),origin=params.get('from'),nonce=location.hash.slice(1),sender=window.opener;
 const main=document.querySelector('main'),status=document.getElementById('status');
 const fail=text=>{status.textContent=text;};
 if(!sender||!transfer.UUID.test(id||'')||!transfer.UUID.test(nonce)||!window.SpherierTransferOrigins.includes(origin)){fail('Ouvre cette reprise depuis ton ancien lien personnel.');return;}
 let received=false;
 window.addEventListener('message',async event=>{
  if(received||event.origin!==origin||event.source!==sender||event.data?.nonce!==nonce||event.data?.type!=='spherier-drafts')return;
  received=true;
  try{
   const records=transfer.validate(event.data,id);
   const response=await fetch('/api/state?uuid='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('Ton espace membre doit être actif pour reprendre ces brouillons.');
   const state=await response.json();
   status.textContent='Vérifie ces brouillons avant de les reprendre. Les réponses et notes déjà enregistrées dans ton espace sont indiquées pour comparaison.';
   for(const record of records){
    const type=transfer.kind(record.key,event.data.sourceId),section=document.createElement('section'),h=document.createElement('h2');
    h.textContent=type.type==='note'?'Note · '+type.code:'Réponses et priorités';section.append(h);
    const before=document.createElement('p'),after=document.createElement('p');
    if(type.type==='note'){
     before.textContent='Dans ton espace : '+(state.notes?.[type.code]?.texte||'Aucune note enregistrée.');
     after.textContent='Brouillon sur cet appareil : '+(record.value||'(note vidée)');
    }else{
     const draft=JSON.parse(record.value),remote=state.snapshot?.blob?.levels||{};
     const rated=levels=>Object.values(levels||{}).filter(v=>[1,2,3].includes(v)).length;
     const differences=Object.keys({...remote,...draft.levels}).filter(k=>(remote[k]||0)!==(draft.levels[k]||0)).length;
     before.textContent=`Dans ton espace : ${rated(remote)} compétences évaluées.`;
     after.textContent=`Brouillon : ${rated(draft.levels)} compétences évaluées, ${differences} réponses différentes. Les priorités et le point de reprise du brouillon seront aussi repris.`;
    }
    section.append(before,after);main.append(section);
   }
   const take=document.createElement('button');take.textContent='Reprendre ces brouillons';take.onclick=()=>{
    try{
     transfer.stage(localStorage,event.data);
     sender.postMessage({type:'spherier-received',nonce},origin);
     take.disabled=true;status.textContent='Brouillons conservés sur cet appareil. Tu peux reprendre ton Sphérier ; les divergences de réponses seront vérifiées avant leur sauvegarde.';
     const go=document.createElement('a');go.href='/?c='+encodeURIComponent(id);go.textContent='Continuer dans mon espace membre';main.append(go);
     window.opener=null;
    }catch(e){fail(e.message);}
   };main.append(take);
   const keep=document.createElement('a');keep.href='/?c='+encodeURIComponent(id);keep.textContent='Garder mon espace actuel et conserver ces brouillons sur l’ancien appareil';main.append(keep);
  }catch(e){fail(e.message||'Le transfert n’a pas abouti. Les brouillons restent dans l’ancienne page.');}
 });
 sender.postMessage({type:'spherier-ready',nonce},origin);
})();
