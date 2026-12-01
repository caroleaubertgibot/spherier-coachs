// Dated checkpoints mounted into the validated follow-up dialogs.
(function(){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=value=>new Date(value).toLocaleString('fr-FR',{dateStyle:'long',timeStyle:'short'});
  function create({source,reference,state,open,title,active,announce,onJournal}){
    let items=[],cursor=null,legacy=false,loading=false,listError='',requestId=0,detail=null,progress=null,progressLoading=false,progressError='',progressRequest=0;
    const button=(text,action,value='')=>`<button type="button" data-bilan-action="${action}" data-id="${esc(value)}">${esc(text)}</button>`;
    const returnButton=()=>source.timelineEnabled&&onJournal?button('Retour au journal','journal'):button('Retour aux bilans','history');
    const name=(snapshot,code)=>snapshot.blob.checkpoint?.competencies?.find(c=>c.code===code)?.name||reference.competencies.find(c=>c.id===code)?.name||code;
    const rated=s=>Object.values(s.blob.levels||{}).filter(v=>[1,2,3].includes(v)).length;
    function paint(){
      const box=document.querySelector('#bilan-create');if(!box)return;
      const current=source.bilanState(),field=box.querySelector('textarea'),submit=box.querySelector('[data-bilan-action=create]');
      if(field.value!==current.draft)field.value=current.draft;
      field.readOnly=current.busy||!!current.request;
      submit.disabled=current.busy;submit.textContent=current.busy?'Enregistrement du bilan…':current.request?'Retrouver la confirmation':'Créer ce bilan daté';
      box.querySelector('[data-bilan-status]').textContent=current.error||(current.busy?'Les modifications du suivi sont enregistrées avant le bilan.':current.draft?source.bilanConservation():'');
      box.querySelector('[data-bilan-status]').setAttribute('role',current.error?'alert':'status');
    }
    function bilan(){
      open('bilan','',`<div id="bilan-create"><p>Relis tes observations, fais le point sur tes compétences et choisis la suite.</p><div class="bilan-steps"><section><h3>1. Qu’est-ce qui a évolué ?</h3><label for="bilan-draft">Ce que je retiens de ma pratique</label><textarea id="bilan-draft" rows="4" maxlength="2000" placeholder="Ce qui a progressé, ce que j’ai découvert, ce qui reste difficile.">${esc(source.bilanState().draft)}</textarea><p class="field-help">Tu peux laisser ce champ vide.</p></section><section><h3>2. Quelles compétences ont progressé ?</h3><p>Mets à jour ta réponse pour chacune des compétences que tu as travaillées.</p>${active().map(code=>`<div class="dialog-row"><div><p>${esc(title(code))}</p><small>${esc(reference.scale[state.levels[code]]||'Non évalué')}</small></div><button data-open="evaluate" data-code="${esc(code)}">Réévaluer</button></div>`).join('')||'<p>Aucune priorité active pour le moment.</p>'}</section><section><h3>3. Comment je réajuste mes priorités pour le mois prochain ?</h3><p>Garde tes priorités ou choisis la suite parmi les compétences mises de côté.</p><button data-open="priorities">Réajuster mes priorités</button></section><div class="bilan-confirm"><button class="primary" data-bilan-action="create">Créer ce bilan daté</button><p class="field-help">${source.timelineEnabled?'Tu retrouveras ce bilan à sa date dans ton journal.':'Tu retrouveras ce point daté dans « Mes bilans datés ».'}</p><p data-bilan-status role="status"></p></div></div></div>`,'Faire mon bilan');paint();
    }
    function listMarkup(){
      return `<p>Retrouve ce que tu observais et les compétences que tu travaillais à chaque étape de ton parcours.</p><label class="bilan-legacy"><input type="checkbox" id="bilan-legacy" ${legacy?'checked':''}> Afficher aussi les anciennes sauvegardes</label><div id="bilan-list-content">${items.length?`<ol class="bilan-list">${items.map(s=>`<li class="dialog-row"><div><h3>${esc(s.libelle||'Bilan')}</h3><p>${esc(date(s.cree_le))}</p><small>${s.blob.kind!=='checkpoint'?'Ancienne sauvegarde · ':''}${rated(s)} compétences évaluées</small></div>${button('Lire','read',s.id)}</li>`).join('')}</ol>`:''}${listError?`<p role="alert">${esc(listError)}</p>${button('Réessayer','reload')}`:loading?'<p role="status">Chargement des bilans…</p>':!items.length?'<p class="empty">Ton premier bilan apparaîtra ici.</p>':''}${cursor?button('Charger les bilans précédents','more'):''}</div>`;
    }
    function paintList(focus=false){
      const host=document.querySelector('#bilan-history');if(!host)return;
      const focused=host.contains(document.activeElement)?document.activeElement:null,focusId=focused?.id,focusAction=focused?.dataset.bilanAction;
      host.innerHTML=listMarkup();
      host.querySelector('[data-bilan-action=more]')?.toggleAttribute('disabled',loading);
      if(focus){const target=host.querySelector('[data-bilan-action=more],[data-bilan-action=reload]')||host;target.tabIndex=target.tagName==='BUTTON'?0:-1;target.focus({preventScroll:true});}
      else if(focusId)host.querySelector('#'+focusId)?.focus({preventScroll:true});
      else if(focusAction)host.querySelector('[data-bilan-action="'+focusAction+'"]')?.focus({preventScroll:true});
    }
    async function load(more=false){
      if(loading)return;const request=++requestId;loading=true;listError='';paintList();
      try{const page=await source.bilanRead({...(legacy?{legacy:'true'}:{}),...(more&&cursor?{cursor}:{})});if(request!==requestId)return;
        items=more?[...new Map([...items,...page.items].map(s=>[s.id,s])).values()]:page.items;cursor=page.nextCursor;
      }catch(error){if(request===requestId)listError=error.message;}
      finally{if(request===requestId){loading=false;paintList(more);}}
    }
    function history(){requestId++;loading=false;items=[];cursor=null;listError='';open('history','',`<div id="bilan-history">${listMarkup()}</div>`,'Mes bilans datés');void load();}
    const day=value=>new Date(value).toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Paris'});
    function progressMarkup(s){
      const scale=s.blob.checkpoint?.scale||(s.blob.referential_version===reference.version?reference.scale:{});
      const level=v=>scale[v]||'Niveau '+v;
      const content=progressError?`<p role="alert">${esc(progressError)}</p>${button('Réessayer les progrès','progress',s.id)}`:progressLoading||!progress?'<p role="status">Recherche des progrès enregistrés…</p>':`
        <p class="field-help">Du ${esc(day(progress.from+'T12:00:00Z'))} au ${esc(day(s.cree_le))}. Compétences réévaluées à la hausse pendant cette période.</p>
        ${progress.items.length?`<ul class="bilan-progress-list">${progress.items.map(e=>`<li><h4>${esc(name(s,e.code))}</h4><p>${esc(level(e.before))} <span aria-label="vers">→</span> ${esc(level(e.after))}</p><p class="field-help">${esc(day(e.at))} · Dernière hausse enregistrée</p>${e.current!==e.after?`<p class="field-help">Réponse au bilan : ${esc([1,2,3].includes(e.current)?level(e.current):'Non évalué')}.</p>`:''}</li>`).join('')}</ul>`:progress.compared?'<p>Aucune hausse de niveau enregistrée sur cette période.</p>':'<p>Il faut au moins deux évaluations d’une même compétence pour repérer un progrès. Une première réponse seule ne suffit pas.</p>'}`;
      return `<section id="bilan-progress"><h3>Là où j’ai progressé ces 3 derniers mois</h3>${content}</section>`;
    }
    function paintProgress(){
      const host=document.querySelector('#bilan-detail #bilan-progress');if(!host||!detail)return;
      const focused=host.contains(document.activeElement);host.outerHTML=progressMarkup(detail);
      const printButton=document.querySelector('#bilan-detail [data-bilan-action=print]');if(printButton)printButton.disabled=progressLoading||!!progressError;
      if(focused){const next=document.querySelector('#bilan-progress button')||document.querySelector('#bilan-progress h3');next.tabIndex=next.tagName==='BUTTON'?0:-1;next.focus({preventScroll:true});}
    }
    async function loadProgress(id){
      const request=++progressRequest;progressLoading=true;progressError='';paintProgress();
      try{const result=await source.bilanProgress(id);if(request!==progressRequest||detail?.id!==id)return;progress=result;}
      catch(error){if(request===progressRequest&&detail?.id===id)progressError=error.message;}
      finally{if(request===progressRequest&&detail?.id===id){progressLoading=false;paintProgress();}}
    }
    function detailMarkup(s){
      const blob=s.blob,selection=SpherierPriorities.read({...blob.selections,priorites:blob.priorites||{}}),selected=selection.current,scale=blob.checkpoint?.scale||(blob.referential_version===reference.version?reference.scale:{});
      return `<p>${esc(date(s.cree_le))}</p>${blob.kind!=='checkpoint'?'<p class="notice">Ancienne sauvegarde : elle précède les bilans explicites.</p>':''}<section class="bilan-observation"><h3>Ce que je retenais</h3><p class="preserve-lines">${esc(blob.checkpoint?.observation||'Aucune observation de bilan saisie.')}</p></section>${source.progressEnabled?progressMarkup(s):`<section><h3>Mon sphérier à cette date</h3><p>${rated(s)} compétences évaluées.</p></section>`}<section><h3>Mes priorités à cette date</h3>${selected.map(code=>`<article class="bilan-priority"><h4>${esc(name(s,code))}</h4><p>${esc(![1,2,3].includes(blob.levels?.[code])?'Non évalué':scale[blob.levels[code]]||'Réponse enregistrée : '+blob.levels[code])}</p>${['action','situation','evidence'].map((key,i)=>`<p><strong>${['Action prévue','Situation','Signe de progrès'][i]}</strong><br><span class="preserve-lines">${esc(blob.practice?.[code]?.[key]||'Non renseigné')}</span></p>`).join('')}</article>`).join('')||'<p>Aucune priorité active à cette date.</p>'}${selection.later.length?`<details><summary>Backlog de travail · ${selection.later.length} compétence${selection.later.length===1?'':'s'}</summary><ul>${selection.later.map(c=>`<li>${esc(name(s,c))}</li>`).join('')}</ul></details>`:''}</section><details><summary>Toutes mes réponses à cette date</summary><ul>${Object.entries(blob.levels||{}).filter(([,v])=>[1,2,3].includes(v)).map(([c,v])=>`<li>${esc(name(s,c))} : ${esc(scale[v]||'Réponse '+v)}</li>`).join('')||'<li>Aucune compétence évaluée.</li>'}</ul></details>`;
    }
    async function read(id){
      const request=++requestId;detail=null;progress=null;progressError='';progressLoading=!!source.progressEnabled;progressRequest++;open('bilan-detail','',`<div id="bilan-detail"><p role="status">Chargement du bilan…</p></div>`,'Mon bilan daté');
      try{const s=await source.bilanRead({id});if(request!==requestId||!document.querySelector('#bilan-detail'))return;detail=s;
        document.querySelector('#bilan-detail').innerHTML=detailMarkup(s)+`<div class="actions">${returnButton()}${button('Imprimer ce bilan','print')}</div>`;
        if(source.progressEnabled)void loadProgress(id);
      }catch(error){const host=document.querySelector('#bilan-detail');if(request===requestId&&host)host.innerHTML=`<p role="alert">${esc(error.message)}</p>${button('Réessayer','read',id)} ${returnButton()}`;}
    }
    function print(){
      if(!detail||source.progressEnabled&&(progressLoading||progressError))return;document.querySelector('.print-sheet')?.remove();const sheet=document.createElement('article');sheet.className='print-sheet';sheet.innerHTML=`<h1>Mon bilan · Le Sphérier</h1><p>Préparer une supervision ou une rencontre du Club</p>${detailMarkup(detail)}`;
      // A preparation sheet stays focused on the observation and active priorities.
      sheet.querySelectorAll('details').forEach(d=>d.remove());document.body.append(sheet);window.print();
    }
    document.addEventListener('input',event=>{if(event.target.id==='bilan-draft'){source.bilanEdit(event.target.value);paint();}});
    document.addEventListener('change',event=>{if(event.target.id==='bilan-legacy'){legacy=event.target.checked;requestId++;loading=false;items=[];cursor=null;void load();}});
    document.addEventListener('click',async event=>{
      const target=event.target.closest('[data-bilan-action]');if(!target)return;
      const action=target.dataset.bilanAction;
      if(action==='create'){const result=await source.bilanCreate();if(result){announce('Bilan enregistré.');if(document.querySelector('#bilan-create'))void read(result.id);}paint();}
      else if(action==='read')void read(target.dataset.id);
      else if(action==='progress')void loadProgress(target.dataset.id);
      else if(action==='history')history();
      else if(action==='journal')onJournal?.();
      else if(action==='more')void load(true);
      else if(action==='reload')void load(false);
      else if(action==='print')print();
    });
    document.addEventListener('spherier:bilan',paint);
    return {bilan,history,read};
  }
  window.SpherierBilansUI={create};
})();
