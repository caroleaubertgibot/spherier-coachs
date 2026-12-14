// Follow-up data adapter. Shared note queue and versioned snapshot API.
(function(){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $=selector=>document.querySelector(selector);
  const pilotage=true,journalEnabled=true,bilansEnabled=true,timelineEnabled=true,progressEnabled=true;
  let state,reference,noteData,notes,practice,journal,bilans,timeline,available=true,storage,tabId;
  const fetcher=(url,options={})=>fetch(url,{...options,signal:AbortSignal.timeout(15000)});
  function warn(){
    available=false;
    if($('#source-storage-warning'))return;
    const p=document.createElement('p');p.id='source-storage-warning';p.className='reprise-notice';p.setAttribute('role','alert');
    p.textContent='Ce navigateur ne peut pas garder de brouillon. Attends la confirmation d’enregistrement avant de fermer cette page.';
    document.body.prepend(p);
  }
  const conservation=()=>available?'Ton brouillon reste sur cet appareil.':'Garde cette page ouverte : le navigateur ne peut pas conserver de brouillon.';
  function createStorage(){
    try{tabId=sessionStorage.getItem('spherier-onglet')||crypto.randomUUID();sessionStorage.setItem('spherier-onglet',tabId);}catch{tabId=crypto.randomUUID();warn();}
    return {
      key:base=>`${base}:onglet:${tabId}`,
      read:key=>{try{return localStorage.getItem(key);}catch{warn();return null;}},
      write:(key,value)=>{try{localStorage.setItem(key,value);return true;}catch{warn();return false;}},
      remove:key=>{try{localStorage.removeItem(key);}catch{warn();}},
      keys:()=>Object.keys(localStorage),warn,
    };
  }
  function updateFields(){
    if(!state)return;
    document.querySelectorAll('[data-field]').forEach(field=>{
      const value=state.practice[field.dataset.code]?.[field.dataset.field]||'';
      if(field.value!==value)field.value=value;
    });
    document.querySelectorAll('[name=level]').forEach(input=>input.checked=state.levels[input.dataset.code]===Number(input.value));
    const answer=$('.workbench-top .level'),workCode=$('[data-field=action]')?.dataset.code;
    if(answer&&workCode)answer.textContent='Ma réponse : '+(reference.scale[state.levels[workCode]]||'Non évalué');
    const details=$('.practice-details-status');
    const code=$('[data-field=action]')?.dataset.code;
    if(details&&code)details.textContent=['situation','evidence'].some(k=>state.practice[code]?.[k]?.trim())?'Précisions ajoutées':'Facultatif';
  }
  function paint(){
    if(!notes||!practice)return;
    const current=practice.inspect();
    document.querySelectorAll('[data-save-kind]').forEach(el=>{
      const isNote=el.dataset.saveKind==='note',job=isNote?notes.jobs.get(el.dataset.saveCode):current;
      if(!job)return;
      el.querySelector('.save-state').textContent=job.message||(isNote&&job.text?'Enregistrée':'Enregistrement automatique');
      el.querySelector('.save-state').dataset.variant=job.variant;
      const retry=el.querySelector('[data-save-retry]');
      retry.hidden=job.variant!=='echec'||job.inFlight;retry.disabled=job.inFlight;
    });
    const host=$('.plan-fields');
    let conflict=host?.querySelector('.practice-conflict');
    const code=host?.querySelector('[data-field=action]')?.dataset.code,item=current.conflicts.find(c=>(c.kind||'practice')==='practice'&&c.code===code);
    if(item){
      if(!conflict){conflict=document.createElement('section');conflict.className='practice-conflict';conflict.setAttribute('role','alert');host.append(conflict);}
      const expanded=conflict.querySelector('details')?.open;
      const fields={action:'Action',situation:'Situation',evidence:'Signe de progrès',observation:'Observation précédente'};
      const format=entry=>Object.entries(fields).map(([key,label])=>`<p><strong>${label}</strong><br>${esc(entry?.[key]||'Non renseigné')}</p>`).join('');
      conflict.innerHTML=`<h3>Cette action a changé ailleurs</h3><p>Ton texte reste ici jusqu’à ton choix.</p><details ${expanded?'open':''}><summary>Comparer les textes</summary><h4>Sur cet appareil</h4>${format(current.practice[code])}<h4>Version enregistrée</h4>${format(item.remote)}</details><div class="actions"><button data-practice-choice="local" data-code="${esc(code)}">Garder mon texte</button><button data-practice-choice="remote" data-code="${esc(code)}">Utiliser le texte enregistré</button></div>`;
    }else conflict?.remove();
    paintSnapshotConflicts(current);
    paintJournal();
    const problem=current.variant==='echec'||current.conflicts.length||[...notes.jobs.values()].some(job=>job.variant==='echec');
    $('#storage-state').textContent=problem?'Une sauvegarde demande ton attention dans la fiche.':notes.pending()||practice.pending()?'Enregistrement en cours…':'Suivi enregistré.';
    if(journal?.pending()&&!problem){$('#storage-state').textContent='Une entrée du journal attend sa confirmation. ';const link=document.createElement('button');link.className='text';link.dataset.view='journal';link.textContent='Ouvrir le journal';$('#storage-state').append(link);}
    if(bilans?.pending()){const link=document.createElement('button');link.className='text';link.dataset.open='bilan';link.textContent='Un bilan attend sa confirmation';$('#storage-state').append(' ',link);}
    if(problem){
      const priorityConflict=current.conflicts.some(c=>c.kind==='priorities');
      const code=current.conflicts[0]?.code||(current.variant==='echec'?[...Object.keys(current.patch),...Object.keys(current.levelPatch)][0]:null)||[...notes.jobs].find(([,job])=>job.variant==='echec')?.[0];
      if(priorityConflict||code||current.priorityPatch){const link=document.createElement('button');link.className='text';link.dataset.open=priorityConflict||!code?'priorities':current.conflicts[0]?.kind==='level'?'evaluate':'work';link.dataset.code=code||'';link.textContent=priorityConflict||!code?'Revoir mes priorités':'Revenir à la compétence';$('#storage-state').append(' ',link);}
    }
  }
  function paintSnapshotConflicts(current){
    for(const kind of ['level','priorities']){
      const box=$(`[data-save-kind="${kind}"]`);
      if(!box)continue;
      const item=current.conflicts.find(c=>c.kind===kind&&(kind==='priorities'||c.code===box.dataset.saveCode));
      let panel=box.querySelector('.snapshot-conflict');
      if(!item){panel?.remove();continue;}
      if(!panel){panel=document.createElement('section');panel.className='snapshot-conflict practice-conflict';panel.setAttribute('role','alert');box.append(panel);}
      const level=value=>esc(reference.scale[value]||'Non évalué');
      const priorities=value=>{
        const selection=SpherierPriorities.read(value);
        const list=codes=>codes.map(code=>esc(reference.competencies.find(c=>c.id===code)?.name||code)).join(' · ')||'Aucune';
        return `<p><strong>Actives :</strong> ${list(selection.current)}</p><p><strong>Pour plus tard :</strong> ${list(selection.later)}</p>`;
      };
      const signature=JSON.stringify([item,kind==='level'?current.levels[item.code]:current.priorities]);
      if(panel.dataset.signature===signature)continue;
      panel.dataset.signature=signature;
      panel.innerHTML=`<h3>${kind==='level'?'Cette réponse a changé ailleurs':'Tes priorités ont changé ailleurs'}</h3><p>Choisis la version à conserver.</p><details><summary>Comparer les deux choix</summary><h4>Sur cet appareil</h4>${kind==='level'?`<p>${level(current.levels[item.code])}</p>`:priorities(current.priorities)}<h4>Version enregistrée</h4>${kind==='level'?`<p>${level(item.remote)}</p>`:priorities(item.remote)}</details><div class="actions"><button data-snapshot-choice="local" data-kind="${kind}" data-code="${esc(item.code)}">Garder mon choix</button><button data-snapshot-choice="remote" data-kind="${kind}" data-code="${esc(item.code)}">Utiliser le choix enregistré</button></div>`;
    }
  }
  function noteChanged(code,job){
    if(state){state.practice[code]??={};state.practice[code].note=job.pendingText;}
    updateFields();paint();
  }
  function practiceChanged(current){
    if(!state)return;
    state.levels=current.levels;
    const known=new Set(reference.competencies.map(c=>c.id)),selected=SpherierPriorities.read(current.priorities);
    state.priorities=SpherierPriorities.materialize(current.priorities,{current:selected.current.filter(c=>known.has(c)),later:selected.later.filter(c=>known.has(c))});
    for(const c of reference.competencies){
      const entry=current.practice[c.id]||{};
      state.practice[c.id]??={note:noteData[c.id]?.texte||''};
      for(const key of ['action','situation','evidence'])state.practice[c.id][key]=entry[key]||'';
      state.practice[c.id].legacyObservation=entry.observation||'';
    }
    updateFields();paint();
    if(pilotage)queueMicrotask(()=>document.dispatchEvent(new Event('spherier:state')));
  }
  function journalChanged(current){
    if(!state)return;
    state.entries=current.entries;state.drafts={};state.draftDates={};
    for(const [code,draft] of Object.entries(current.drafts)){state.drafts[code]=draft.text;state.draftDates[code]=draft.date;}
    paint();
    queueMicrotask(()=>document.dispatchEvent(new Event('spherier:journal')));
  }
  function paintJournal(){
    if(!journal)return;
    const current=journal.inspect();
    document.querySelectorAll('#entry-form').forEach(form=>{
      const code=form.elements.code.value,draft=journal.draft(code);
      if(form.elements.observation.value!==draft.text)form.elements.observation.value=draft.text;
      if(form.elements.date.value!==draft.date)form.elements.date.value=draft.date;
      const waiting=current.outbox.some(j=>j.inFlight&&j.entry.code===(code||null)),submit=form.querySelector('[type=submit]');
      submit.disabled=waiting;submit.textContent=waiting?'Ajout en cours…':'Ajouter au journal';
      const status=form.querySelector('[data-journal-draft-status]');
      if(status)status.textContent=current.warning||(!draft.text?'':available?'Brouillon conservé sur cet appareil.':'Garde cette page ouverte jusqu’à la confirmation d’ajout.');
    });
  }
  let leaving=false;
  function navigationMessage(text){
    let notice=$('#navigation-status');
    if(!notice){notice=document.createElement('p');notice.id='navigation-status';notice.className='reprise-notice';notice.setAttribute('role','status');}
    // Visible inside the modal too, including storage-unavailable warnings.
    const host=$('#dialog')?.open?$('#dialog .dialog-body'):$('#contenu');host.prepend(notice);notice.textContent=text;
  }
  const source={
    readOnly:false,editablePractice:true,editablePilotage:pilotage,editableJournal:journalEnabled,editableBilans:bilansEnabled,timelineEnabled,progressEnabled,
    async load(ref){
      reference=ref;
      const uuid=new URLSearchParams(location.search).get('c');
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid||''))throw Error('Ouvre ton lien personnel pour retrouver ton espace.');
      const response=await fetcher('/api/state?uuid='+encodeURIComponent(uuid),{cache:'no-store'});
      if(!response.ok)throw Error('Lecture de la sauvegarde impossible.');
      const data=await response.json();state=SpherierFollowupState.project(data,reference).state;noteData=data.notes;
      storage=createStorage();
      const theme=storage.read('spherier-theme');if(['light','dark'].includes(theme))state.theme=theme;
      notes=SpherierNoteStore.create({clientId:uuid,notes:()=>noteData,fetcher,storage,conservation,changed:noteChanged});
      practice=SpherierPracticeStore.create({clientId:uuid,reference,data,fetcher,storage,conservation,changed:practiceChanged});
      practiceChanged(practice.inspect());
      if(journalEnabled){
        journal=SpherierJournalStore.create({clientId:uuid,reference,fetcher,storage,conservation,changed:journalChanged,added:detail=>{void timeline?.refresh();document.dispatchEvent(new CustomEvent('spherier:journal-added',{detail}));}});
        const recovered=journal.inspect();state.journal=recovered.preferences;state.draftCode=recovered.selected;journalChanged(recovered);
        void journal.read({});void journal.flush();
      }
      if(timelineEnabled)timeline=SpherierTimelineStore.create({clientId:uuid,fetcher,changed:()=>queueMicrotask(()=>document.dispatchEvent(new Event('spherier:timeline')))});
      if(bilansEnabled)bilans=SpherierBilanStore.create({clientId:uuid,reference,practice,fetcher,storage,conservation,created:()=>void timeline?.refresh(),
        changed:()=>{paint();document.dispatchEvent(new Event('spherier:bilan'));}});
      return state;
    },
    mount(){
      const code=$('[data-field=note]')?.dataset.code;
      if(code){notes.open(code);void notes.refresh(code);}
      updateFields();paint();
    },
    edit(code,key,text){if(key==='note')notes.edit(code,text);else practice.edit(code,key,text);},
    editLevel(code,value){if(pilotage)practice.editLevel(code,value);},
    editPriorities(value){if(pilotage)practice.editPriorities(value);},
    today:()=>journalEnabled?SpherierJournalCore.today():null,
    journalBounds:(value)=>SpherierJournalCore.bounds(value.period,value.from,value.to),
    journalView:query=>journal.get(query),
    journalRead:(query,options)=>journal.read(query,options),
    timelineView:query=>timeline.get(query),timelineRead:(query,options)=>timeline.read(query,options),
    journalPending:()=>journal.inspect().outbox,
    journalEdit:(code,patch)=>journal.edit(code,patch),
    journalSelect:code=>journal.select(code),
    journalAdd:code=>journal.add(code),
    journalPreferences:value=>journal?.setPreferences(value),
    journalRetry:id=>journal.retry(id),
    bilanProgress:id=>bilans.read({id,progress:'quarter'}),bilanState:()=>bilans.inspect(),bilanRead:query=>bilans.read(query),bilanCreate:()=>bilans.create(),bilanEdit:value=>bilans.edit(value),bilanConservation:conservation,
    theme(value){if(['light','dark'].includes(value))storage.write('spherier-theme',value);},
    flush(){void notes?.flush();void practice?.save();},
    async leave({startAudit=false,answers=false,tourStep=null,tourReveal=false}={}){
      if(leaving)return;
      leaving=true;
      navigationMessage('Enregistrement avant de changer d’écran…');
      try{
        const saved=await Promise.all([notes.drain(),practice.drain()]);
        await journal.flush();
        if(saved.includes(false)||notes.pending()||practice.pending()||journal.pending()||bilans.pending()||(!available&&(journal.hasDraft()||bilans.hasDraft()))){
          navigationMessage('Le changement d’écran attend la sauvegarde de ton travail. Vérifie les messages dans ta note, ton action, ton journal ou ton bilan, puis réessaie.');
          return;
        }
        const url=new URL('/',location.origin);url.searchParams.set('c',new URLSearchParams(location.search).get('c'));url.searchParams.set('vue','spherier');
        if(tourStep!==null&&!window.SpherierTour?.active)return false;
        if(startAudit)url.searchParams.set('action','audit');
        else if(answers)url.searchParams.set('action','reponses');
        if(Number.isInteger(tourStep)&&tourStep>=1&&tourStep<=14)url.searchParams.set('visite',String(tourStep));
        else if(tourStep==='terminee')url.searchParams.set('visite','terminee');
        if(tourReveal&&Number.isInteger(tourStep))url.searchParams.set('visiteVue','contenu');
        location.assign(url.href);
        return true;
      }catch{navigationMessage('Le changement d’écran est en attente. La sauvegarde n’a pas pu être confirmée. Réessaie.');}
      finally{leaving=false;}
    },
    status:paint,
  };
  document.addEventListener('focusout',event=>{
    const {field,code}=event.target.dataset||{};
    if(field==='note')void notes?.save(code);else if(field)void practice?.save();
  });
  document.addEventListener('click',event=>{
    const target=event.target.closest('button');if(!target)return;
    if(target.hasAttribute('data-save-retry')){
      const box=target.closest('[data-save-kind]');
      if(box.dataset.saveKind==='note'){
        const job=notes.open(box.dataset.saveCode);
        if(job.pendingText.trim()!==job.text.trim())void notes.save(box.dataset.saveCode);else void notes.refresh(box.dataset.saveCode);
      }else if(practice.pending())void practice.save();else void practice.refresh();
    }
    if(target.dataset.practiceChoice)practice.resolve(target.dataset.code,target.dataset.practiceChoice);
    if(target.dataset.snapshotChoice)practice.resolve(target.dataset.code,target.dataset.snapshotChoice,target.dataset.kind);
  });
  function refresh(){
    const code=$('[data-field=note]')?.dataset.code;
    if(code)void notes?.refresh(code);void practice?.refresh();void journal?.refresh();void timeline?.refresh();
  }
  window.addEventListener('focus',refresh);
  window.addEventListener('online',()=>{source.flush();void journal?.flush();refresh();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
  window.addEventListener('beforeunload',event=>{if(notes?.pending()||practice?.pending()||journal?.pending()||bilans?.pending()||!available&&(journal?.hasDraft()||bilans?.hasDraft())){event.preventDefault();event.returnValue='';}});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  window.SpherierReprise=Object.freeze(source);
})();
