/* Validated follow-up view. An optional local integration source connects existing
   notes and practice; the independent workshop keeps its original local data. */
(async function(){
  'use strict';
  const $=s=>document.querySelector(s), esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const reprise=window.SpherierReprise||null, readOnly=!!reprise?.readOnly, connected=!!reprise?.editablePractice;
  const storageKey='spherier-mois-three-proposals-v1', appearance=$('.appearance');
  const demoToday=reprise?.editableJournal?reprise.today():'2026-10-23', scrollPositions={ensemble:0,journal:0,spherier:0};
  let reference;
  try{const response=await fetch('/reference.json');if(!response.ok)throw Error();reference=await response.json();}
  catch{$('#dashboard').innerHTML='<p class="empty">Le référentiel de démonstration n’a pas pu être chargé. Rechargez cet aperçu.</p>';return;}
  const byCode=new Map(reference.competencies.map(c=>[c.id,c]));
  const themes=new Map(reference.themes.map(t=>[t.id,t]));
  const labels=reprise?{}:{'COM-02-01':'Questionner avec précision','COM-03-01':'Laisser une place au silence','FON-01-03':'Poser le cadre de l’accompagnement','FON-01-01':'Tenir la confidentialité','COM-01-01':'Reformuler pour approfondir'};
  const codes=Object.keys(labels);
  const levels=Object.fromEntries([...new Set([...codes,...reference.competencies.map(c=>c.id)])].slice(0,56).map((code,i)=>[code,i%3===0?3:2]));
  levels['COM-02-01']=2;levels['COM-03-01']=1;levels['FON-01-03']=3;
  const previousLevels=Object.fromEntries(Object.entries(levels).slice(0,42).map(([code,v],i)=>[code,i%5===0?Math.max(1,v-1):v]));
  const initial={
    priorities:{current:codes.slice(0,3),later:codes.slice(3),priorites:{mode:'manual',classement:codes.slice(0,3)}},
    levels,theme:'light',selected:codes[0],practice:{
      'COM-02-01':{action:'Poser une seule question, puis laisser le client répondre.',situation:'Lors de ma prochaine séance individuelle.',evidence:'Ma question tient en une phrase, sans justification.',note:'J’ai tendance à expliquer ma question avant de laisser le client répondre.\n\nÀ essayer : poser une seule question, puis laisser un temps de silence.'},
      'COM-03-01':{action:'Laisser un temps de silence avant de relancer.',situation:'Quand le client cherche ses mots ou prend conscience de quelque chose.',evidence:'Le client reprend la parole de lui-même.',note:'Un silence peut aussi être un temps d’intégration. Observer ce qui se passe avant de relancer.'},
      'FON-01-03':{action:'',situation:'',evidence:'',note:''}
    },
    entries:[
      {id:'e3',code:'COM-03-01',date:'2026-10-23',text:'J’y arrive aussi dans les moments difficiles. Le client a trouvé ses mots sans que je le relance.'},
      {id:'e2',code:'COM-02-01',date:'2026-10-21',text:'Sur trois questions, j’ai réussi à m’arrêter sans expliquer ce que je voulais dire.'},
      {id:'e1',code:'COM-03-01',date:'2026-10-19',text:'J’ai laissé plus de silence. J’ai encore eu envie de le remplir, mais j’ai attendu.'}
    ],
    drafts:{},draftDates:{},draftCode:'',bilanDraft:'',
    journal:{period:'month',from:'2026-10-01',to:demoToday,competence:'all'},
    bilans:[{date:'2026-09-30',levels:previousLevels,observation:'Mes relances sont parfois trop rapides. Je veux travailler la clarté de mes questions et les silences.'}]
  };
  let state=structuredClone(initial), storageAvailable=true, view='ensemble', filter='all', fieldId=0, dialogKind='', dialogCode='', returnFocus=null;
  let reserveExpanded=false, prioritySource='', reserveReturnCode='', bilanJourney=false,journalReturn=null;
  if(reprise){
    try{state=await reprise.load(reference);}
    catch(error){
      $('#dashboard').innerHTML=`<p class="empty" role="alert">Impossible de reprendre ce compte. ${esc(error.message)}</p><button id="retry-source">Réessayer</button>`;
      $('#retry-source').onclick=()=>location.reload();
      document.querySelectorAll('.sitebar button').forEach(button=>button.disabled=true);
      $('#followup-intro').hidden=true;
      return;
    }
  }else{
    try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved&&saved.priorities&&saved.practice&&Array.isArray(saved.entries)&&saved.levels&&Array.isArray(saved.bilans))state={...state,...saved};}
    catch{storageAvailable=false;}
  }
  const arrivalView=()=>SpherierArrival.resolveView({requested:new URLSearchParams(location.search).get('vue'),pathname:location.pathname,levels:state.levels,competencies:reference.competencies});
  view=arrivalView();
  state.journal={...initial.journal,...state.journal};
  filter=state.journal.competence;
  if(!state.journalExamplesAdded){
    state.entries.push({id:'demo-sept',code:'COM-03-01',date:'2026-09-28',text:'Je remarque que je relance souvent dès qu’un silence s’installe. Je vais essayer d’attendre davantage.'});
    state.entries.push({id:'demo-aug',code:'FON-01-03',date:'2026-08-25',text:'Le cadre posé en début d’accompagnement nous aide à revenir à l’objectif de la séance.'});
    state.journalExamplesAdded=true;
  }
  const active=()=>SpherierPriorities.read(state.priorities).current;
  const later=()=>SpherierPriorities.read(state.priorities).later;
  const title=code=>code?(labels[code]||byCode.get(code)?.name||state.entries.find(e=>e.code===code)?.competenceLabel||code):'Réflexion générale';
  const origin=code=>themes.get(byCode.get(code)?.theme)?.dimension||'';
  const fullDate=date=>new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  const shortDate=date=>new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'});
  const plan=code=>state.practice[code]||(state.practice[code]={action:'',situation:'',evidence:'',note:''});
  const entries=code=>state.entries.filter(e=>!code||e.code===code).sort((a,b)=>b.date.localeCompare(a.date)||state.entries.indexOf(a)-state.entries.indexOf(b));
  const stats=values=>{const evaluated=Object.entries(values).filter(([code,v])=>byCode.has(code)&&[1,2,3].includes(v)).map(([,v])=>v);const mastered=evaluated.filter(v=>v===3).length;return {rated:evaluated.length,mastered,percent:evaluated.length?Math.round(mastered/evaluated.length*100):null};};
  const button=(text,action,code='',cls='')=>`<button type="button" class="${cls}" data-open="${action}" data-code="${esc(code)}">${esc(text)}</button>`;
  function persist(){
    if(connected){reprise.journalPreferences?.(state.journal);reprise.status();return;}
    if(readOnly){$('#storage-state').textContent='Consultation seule : aucune sauvegarde n’est déclenchée.';return;}
    try{localStorage.setItem(storageKey,JSON.stringify(state));storageAvailable=true;}
    catch{storageAvailable=false;}
    const message=storageAvailable?'Vos essais restent dans ce navigateur.':'Stockage indisponible : les essais restent uniquement dans cette page.';
    $('#storage-state').textContent=message;
    document.querySelectorAll('.save-state').forEach(el=>el.textContent=storageAvailable?'Conservé dans cet essai local':'Conservé dans cette page uniquement');
  }
  const announce=text=>{$('#announcement').textContent=text;};
  const saveLabel=(code='',kind='practice')=>connected?`<div class="save-feedback" data-save-kind="${kind}" data-save-code="${esc(code)}"><p class="save-state" role="status"></p><button class="text" data-save-retry hidden>Réessayer</button></div>`:`<p class="save-state">${readOnly?'Texte repris de la sauvegarde existante':storageAvailable?'Conservé dans cet essai local':'Conservé dans cette page uniquement'}</p>`;
  function field(code,key,label,placeholder='',rows=2){const id='practice-field-'+(++fieldId);return `<div class="field"><label for="${id}"><span>${label}</span></label><textarea id="${id}" rows="${rows}" maxlength="${key==='note'?4000:2000}" ${readOnly?'readonly':''} data-code="${esc(code)}" data-field="${key}" placeholder="${esc(placeholder)}">${esc(plan(code)[key])}</textarea></div>`;}
  function notes(code){return `<aside class="note-column"><h3>Ma note de compétence</h3><p>${readOnly?'La note déjà associée à cette compétence.':'La même note que pendant l’évaluation. Tes ajouts sont conservés ici et dans la fiche.'}</p>${field(code,'note','Ma note','Ce que je veux retenir de cette compétence…',6)}${saveLabel(code,'note')}</aside>`;}
  function progressPanel(showLink=true){
    const s=stats(state.levels),{remaining,total}=SpherierArrival.coverage(state.levels,reference.competencies);
    return `<section class="side-section"><h2>Mon sphérier</h2><div class="coverage"><strong>${s.rated}</strong><span>/ ${reference.competencies.length} compétences évaluées</span></div><div class="meter" aria-hidden="true"><span style="width:${total?s.rated/total*100:0}%"></span></div>${remaining?`<p class="small">${remaining} compétences restantes à évaluer</p>`:''}<p class="small">Maîtrise déclarée : <strong>${s.percent===null?'Non évalué':s.percent+' %'}</strong><br><span class="muted">Parmi les compétences évaluées.</span></p>${showLink?button('Mettre à jour mon sphérier','spherier','','text'):''}</section>`;
  }
  function spherierShortcut(){
    const {remaining}=SpherierArrival.coverage(state.levels,reference.competencies);
    return `<section class="spherier-shortcut"><h2>Mon sphérier</h2>${remaining>0?`<p>${remaining} compétence${remaining===1?' restante':'s restantes'} à évaluer</p>`:''}<button data-view="spherier">Ouvrir mon sphérier</button></section>`;
  }
  function assessmentHome(){
    const next=reference.competencies.find(c=>![1,2,3].includes(state.levels[c.id]));
    return `<section class="assessment-resume" aria-label="Reprise du sphérier">${progressPanel(false)}<div><h2>${next?'Poursuivre mon évaluation':'Mon évaluation est complète'}</h2><p>${next?'Avance à ton rythme, prends des notes et garde de côté les compétences que tu souhaites travailler.':'Tu peux revenir sur tes réponses et choisir les compétences que tu souhaites travailler.'}</p><div class="actions">${next?button('Reprendre mon évaluation','evaluate',next.id,'primary'):''}<button data-view="ensemble">Ouvrir Mon suivi</button></div><p class="field-help">Cet aperçu illustre la règle d’arrivée. L’accueil céleste validé sera conservé lors de l’intégration.</p></div></section>`;
  }
  const bilanUI=reprise?.editableBilans?SpherierBilansUI.create({source:reprise,reference,state,open:openDialog,title,active,announce}):null;
  function bilanPanel(){return `<section class="side-section bilan-aside"><p class="eyebrow">Prendre du recul</p><h2>${bilanUI?'Mon bilan du mois':'Mon bilan d’octobre'}</h2><p>Relire ce qui a évolué, réévaluer mes compétences et choisir la suite.</p>${button('Faire mon bilan','bilan','','primary')}<div class="side-links">${button('Mes bilans datés','history','','text')}${button('Imprimer ma fiche','print','','text')}</div></section>`;}
  function reserveGroups(dashboard=false){
    const waiting=later(),themeIds=[...new Set(waiting.map(code=>byCode.get(code)?.theme))],heading=dashboard?'h3':'h4';
    return themeIds.map(theme=>`<section class="reserve-theme"><${heading}>${esc(themes.get(theme)?.name||'Autres compétences')}</${heading}><ul class="reserve-items">${waiting.filter(code=>byCode.get(code)?.theme===theme).map(code=>`<li class="dialog-row"><div><p>${esc(title(code))}</p><small>${esc(origin(code))}</small></div><button data-prio="add" data-code="${esc(code)}" aria-label="Choisir ${esc(title(code))}">Choisir</button></li>`).join('')}</ul></section>`).join('');
  }
  function dashboardReserve(){
    const count=later().length;
    return `<details id="followup-reserve" class="dashboard-reserve" ${reserveExpanded?'open':''}><summary>Pour plus tard <span>· ${count} compétence${count===1?'':'s'}</span></summary>${count?`<p class="reserve-help">Les compétences que tu as gardées de côté dans tes thématiques.</p>${reserveGroups(true)}`:`<p class="reserve-help">Les compétences que tu gardes pour plus tard apparaîtront ici.</p>${button('Choisir des compétences','priorities','','text')}`}</details>`;
  }
  function focusReserveChoice(code){
    const button=[...document.querySelectorAll('#followup-reserve [data-prio="add"], .priority-row [data-open="work"]')].find(el=>el.dataset.code===code);
    (button||$('#followup-reserve summary'))?.focus();
  }
  function overview(){return `<div class="overview"><section aria-labelledby="priorities-title"><div class="section-head"><h2 id="priorities-title">Mes priorités <span class="count">${active().length}/3</span></h2>${button('Ajuster mes priorités','priorities','','text')}</div><ol class="priority-list">${active().map((code,i)=>{const journalPage=journalState({code}),last=journalPage?journalPage.items[0]:entries(code)[0],p=plan(code);return `<li class="priority-row"><span class="rank" aria-label="Priorité ${i+1}">${i+1}</span><div><p class="origin">${esc(origin(code))}</p><h3>${esc(title(code))}</h3><p class="action-preview">${p.action?esc(p.action):'<span class="muted">Quelle action veux-tu essayer ce mois-ci ?</span>'}</p>${last?`<p class="last-return"><span>${shortDate(last.date)} · ${esc(last.text)}</span></p>`:`<p class="last-return"><span>${state.levels[code]===3?'Tu déclares maîtriser cette compétence. Tu peux la garder ou ajuster tes priorités.':p.legacyObservation?'Observation précédente : '+esc(p.legacyObservation):journalPage?.error?'Les évolutions ne peuvent pas être chargées pour le moment.':journalPage?.loading?'Chargement des évolutions…':'Aucun retour de pratique pour le moment.'}</span></p>`}<div class="actions">${button(p.action?'Travailler cette priorité':'Préciser mon action','work',code,i===0?'primary':'')}${button('Réévaluer','evaluate',code,'text')}</div></div></li>`;}).join('')||'<li class="empty">Aucune priorité active. Tu peux en choisir jusqu’à trois.</li>'}</ol>${dashboardReserve()}</section><aside>${spherierShortcut()}<section class="journal-shortcut"><h2>Mon journal</h2><p>Retrouver mes observations et noter mes évolutions.</p><button data-view="journal">Ouvrir mon journal</button></section>${bilanPanel()}</aside></div>`;}
  function practiceDetailsStatus(code){
    return ['situation','evidence'].some(key=>String(plan(code)[key]||'').trim())?'Précisions ajoutées':'Facultatif';
  }
  function legacyObservation(code){
    const text=plan(code).legacyObservation;
    return text?`<section class="legacy-observation"><h3>Observation précédente</h3><p>${esc(text)}</p><small>Texte repris de l’ancien suivi. Aucune date d’observation n’était renseignée.</small></section>`:'';
  }
  function workbench(code){
    return `<section class="workbench"><div class="workbench-top"><div><p class="origin">${esc(origin(code))}</p><h2>${esc(title(code))}</h2><p class="level">Ma réponse : ${esc(reference.scale[state.levels[code]]||'Non évalué')}</p></div><div class="workbench-links">${button('Voir la compétence','competence',code)}<button class="text note-shortcut" data-note-focus>Accéder à ma note</button></div></div><div class="work-columns"><section class="plan-fields" aria-label="Mon plan de pratique"><div class="action-entry">${field(code,'action','Ce que je veux essayer','Un geste précis à essayer en séance…',3)}${saveLabel(code)}</div><details class="practice-details"><summary>Préciser mon action <span class="practice-details-status">${practiceDetailsStatus(code)}</span></summary><div class="field-pair">${field(code,'situation','Dans quelle situation ?','Quand pourrai-je l’essayer ?',3)}${field(code,'evidence','À quoi verrai-je un progrès ?','Un signe concret à observer…',3)}</div></details>${button('Réévaluer dans mon sphérier','evaluate',code,'text')}</section>${notes(code)}</div>${legacyObservation(code)}<section class="work-observations"><div class="section-head"><h3>Mes évolutions</h3>${button('Noter une évolution','entry',code)}</div><div class="work-entries" data-code="${code}">${workEntryResults(code)}</div><button class="text" data-journal-code="${code}">Voir toutes mes évolutions dans le journal</button></section></section>`;
  }
  function composer(code){
    if(reprise&&!reprise.editableJournal)return '<p class="notice">Le journal daté sera raccordé à l’étape suivante. Les anciennes observations restent consultables dans chaque priorité.</p>';
    const id='entry-'+(++fieldId), selected=code||state.draftCode||'';
    const choices=[...new Set([...active(),...later(),...(reprise?.editableJournal?reference.competencies.map(c=>c.id):codes),...state.entries.map(e=>e.code).filter(Boolean)])];
    return `<form class="composer" id="entry-form"><h2>Noter une évolution</h2><div class="composer-context">${code?`<p class="small muted">${esc(title(code))}</p><input type="hidden" name="code" value="${code}">`:`<div><label for="${id}-code"><span>Compétence associée <span class="optional">(facultatif)</span></span></label><select id="${id}-code" name="code"><option value="">Réflexion générale</option>${choices.map(c=>`<option value="${esc(c)}" ${selected===c?'selected':''}>${esc(title(c))}</option>`).join('')}</select></div>`}<label for="${id}-date"><span>Date</span><input id="${id}-date" type="date" name="date" required max="${demoToday}" value="${esc(state.draftDates[selected]||demoToday)}"></label></div><label for="${id}-text"><span>Mon observation</span></label><textarea id="${id}-text" name="observation" rows="3" maxlength="2000" placeholder="Ce que j’ai essayé, observé ou envie d’ajuster…">${esc(state.drafts[selected]||'')}</textarea>${reprise?.editableJournal?'<p class="field-help" data-journal-draft-status role="status"></p>':''}<div class="composer-footer"><p>Un progrès, une difficulté ou une réflexion.</p><button type="submit" class="primary">Ajouter au journal</button></div></form>${reprise?.editableJournal?'<section class="journal-pending" aria-label="Ajouts en attente"></section>':''}`;
  }
  function periodBounds(){
    if(reprise?.editableJournal)return reprise.journalBounds(state.journal);
    const period=state.journal.period;
    if(period==='month')return ['2026-10-01','2026-10-31'];
    if(period==='previous')return ['2026-09-01','2026-09-30'];
    if(period==='quarter')return ['2026-07-26',demoToday];
    if(period==='custom')return [state.journal.from,state.journal.to];
    return ['',''];
  }
  const journalQuery=()=>{const [from,to]=periodBounds();return {from,to,code:filter};};
  function journalState(query){return reprise?.editableJournal?reprise.journalView(query):null;}
  function workEntryResults(code){
    const page=journalState({code});
    const items=page?page.items:entries(code);
    return `${items.map(e=>`<article class="return-compact"><time datetime="${e.date}">${fullDate(e.date)}</time><p>${esc(e.text)}</p></article>`).join('')}${page?.loading?'<p class="muted small" role="status">Chargement des évolutions…</p>':page?.error?`<p role="alert">${esc(page.error)}</p><button data-journal-read data-code="${esc(code)}">Réessayer</button>`:!items.length?'<p class="muted small">Après une séance, garde une trace de ce que tu as essayé et observé.</p>':''}`;
  }
  const feedState=query=>reprise?.timelineEnabled?reprise.timelineView(query):journalState(query);
  const readFeed=(query,options)=>reprise?.timelineEnabled?reprise.timelineRead(query,options):reprise.journalRead(query,options);
  function journalResults(){
    const [from,to]=periodBounds();
    if(from&&to&&from>to)return '<p class="empty" role="alert">La date de fin doit être après la date de début.</p>';
    const page=feedState(journalQuery());
    const filtered=page?page.items:entries(filter==='all'||filter==='general'?null:filter).filter(e=>(filter!=='general'||!e.code)&&(!from||e.date>=from)&&(!to||e.date<=to));
    return `<p class="journal-range">${from&&to?`Du ${fullDate(from)} au ${fullDate(to)}`:from?`À partir du ${fullDate(from)}`:to?`Jusqu’au ${fullDate(to)}`:'Toutes les dates'}${!page||page.loaded?` · ${filtered.length} ${reprise?.timelineEnabled?'entrée':'évolution'}${filtered.length===1?'':'s'}${page?.hasMore?' affichées':''}`:''}</p><ol class="timeline">${filtered.map(e=>`<li><time datetime="${e.date}"><strong>${Number(e.date.slice(8))}</strong>${new Date(e.date+'T12:00:00').toLocaleDateString('fr-FR',{month:'short'})}<span class="entry-year">${e.date.slice(0,4)}</span></time><article class="event ${e.type==='bilan'?'event-bilan':''}"><h3>${e.type==='bilan'?'Bilan':esc(title(e.code))}</h3><p>${esc(e.type==='bilan'?(e.text||'Aucune observation saisie pour ce bilan.'):e.text)}</p>${e.type==='bilan'?button('Lire mon bilan','bilan-entry',e.id,'text'):e.code&&byCode.has(e.code)?button('Ouvrir cette compétence','competence',e.code,'text'):''}</article></li>`).join('')||(!page||page.loaded&&!page.error&&!page.loading?`<li class="empty">${reprise?.timelineEnabled?'Aucune observation ni bilan sur cette période. Tu peux élargir les dates ou noter une observation.':'Aucune évolution sur cette période. Tu peux élargir les dates ou en noter une.'}</li>`:'')}</ol>${page?.loading?'<p class="muted" role="status">Chargement du journal…</p>':''}${page?.error?`<p role="alert">${esc(page.error)}</p><button data-journal-read>Réessayer</button>`:''}${page?.hasMore?`<button data-journal-more ${page.loading?'disabled':''}>${reprise?.timelineEnabled?'Voir les entrées précédentes':'Voir les évolutions précédentes'}</button>`:''}`;
  }
  function paintJournalPending(){
    if(!reprise?.editableJournal)return;
    const pending=reprise.journalPending();
    document.querySelectorAll('.journal-pending').forEach(host=>{
      const signature=JSON.stringify(pending);if(host.dataset.signature===signature)return;
      const focusedId=host.contains(document.activeElement)?document.activeElement.closest('details')?.dataset.id:null;
      const expanded=new Set([...host.querySelectorAll('details[open]')].map(el=>el.dataset.id));
      host.dataset.signature=signature;
      host.innerHTML=pending.map(job=>`<details data-id="${esc(job.entry.id)}" ${expanded.has(job.entry.id)?'open':''}><summary>Observation du ${fullDate(job.entry.date)} · ${job.inFlight?'ajout en cours':job.error?'ajout non confirmé':'en attente'}</summary><p>${esc(title(job.entry.code))}</p><p class="pending-text">${esc(job.entry.text)}</p>${job.error?`<p role="alert">${esc(job.error)}</p><button data-journal-retry="${esc(job.entry.id)}">Réessayer l’ajout</button>`:'<p role="status">Ajout en cours…</p>'}</details>`).join('');
      if(focusedId)host.querySelector(`[data-id="${focusedId}"] summary`)?.focus({preventScroll:true});
    });
  }
  function feed(){
    return `<section class="journal-page" aria-label="Journal de pratique">${composer()}<div class="journal-filters"><div><label for="journal-period"><span>Période</span></label><select id="journal-period">${Object.entries({month:'Ce mois-ci',previous:'Le mois précédent',quarter:'Les 90 derniers jours',all:'Toute la période',custom:'Choisir mes dates'}).map(([v,label])=>`<option value="${v}" ${state.journal.period===v?'selected':''}>${label}</option>`).join('')}</select></div><div><label for="feed-filter"><span>Compétence</span></label><select id="feed-filter"><option value="all">${reprise?.timelineEnabled?'Toutes les entrées':'Toutes les évolutions'}</option><option value="general" ${filter==='general'?'selected':''}>${reprise?.timelineEnabled?'Réflexions générales et bilans':'Réflexions générales'}</option>${[...new Set([...(reprise?.editableJournal?reference.competencies.map(c=>c.id):[]),...state.entries.map(e=>e.code).filter(Boolean),...(!['all','general'].includes(filter)?[filter]:[])])].map(code=>`<option value="${esc(code)}" ${filter===code?'selected':''}>${esc(title(code))}</option>`).join('')}</select></div></div><div class="journal-dates" ${state.journal.period==='custom'?'':'hidden'}><label for="journal-from"><span>Du</span><input id="journal-from" type="date" value="${esc(state.journal.from)}"></label><label for="journal-to"><span>Au</span><input id="journal-to" type="date" value="${esc(state.journal.to)}"></label></div><p id="journal-feedback" role="status"></p><div id="journal-results">${journalResults()}</div></section>`;
  }
  let journalReadFocus=false;
  function refreshJournal(){
    if(!$('#journal-results'))return;
    $('#journal-results').innerHTML=journalResults();
    $('.journal-dates').hidden=state.journal.period!=='custom';
    $('#journal-period').value=state.journal.period;
    $('#feed-filter').value=filter;
    $('#journal-from').value=state.journal.from;$('#journal-to').value=state.journal.to;
    if(journalReadFocus){
      const page=feedState(journalQuery());
      if(document.activeElement!==document.body&&!$('#journal-results').contains(document.activeElement))journalReadFocus=false;
      if(!page.loading&&journalReadFocus){const target=$('[data-journal-more]')||$('[data-journal-read]')||$('.journal-range');if(target.tagName!=='BUTTON')target.tabIndex=-1;target.focus({preventScroll:true});journalReadFocus=false;}
    }
    persist();
  }
  function applySourceMode(){
    if(!reprise)return;
    document.querySelectorAll('[data-prio],[data-checkpoint],[name=level],[data-open=entry],[data-open=bilan],[data-open=history],[data-open=compare],[data-open=print]').forEach(control=>{
      const enabled=reprise.editablePilotage&&(control.hasAttribute('data-prio')||control.name==='level')||reprise.editableJournal&&control.dataset.open==='entry'||reprise.editableBilans&&['bilan','history','compare','print'].includes(control.dataset.open);
      control.disabled=!enabled;control.title=enabled?'':connected?'Cette fonction sera raccordée à une prochaine étape.':'Indisponible dans cet essai de reprise en lecture seule.';
    });
    reprise.mount?.();paintJournalPending();
  }
  let renderedSnapshot='';
  const snapshotView=()=>JSON.stringify([state.levels,state.priorities]);
  function render(){
    renderedSnapshot=snapshotView();
    if($('#followup-reserve'))reserveExpanded=$('#followup-reserve').open;
    document.documentElement.dataset.theme=state.theme;
    document.querySelectorAll('[name=theme]').forEach(input=>input.checked=input.value===state.theme);
    document.querySelectorAll('.sitebar [data-view]').forEach(b=>{
      b.classList.toggle('nav-current',b.dataset.view===view);
      if(b.dataset.view===view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    });
    const pageTitle={journal:'Mon journal',spherier:'Mon sphérier',ensemble:'Mon suivi'}[view];
    $('#page-title').textContent=pageTitle;
    $('.month').hidden=view!=='ensemble';
    if(reprise?.editableBilans)$('.month strong').textContent=new Date(demoToday+'T12:00:00').toLocaleDateString('fr-FR',{month:'long',year:'numeric'});
    $('#followup-intro').hidden=view!=='ensemble';
    $('#month-summary').textContent=`${active().length} priorité${active().length===1?'':'s'}`;
    $('#dashboard').innerHTML=view==='journal'?feed():view==='spherier'?assessmentHome():overview();
    document.title=pageTitle+' · Le Sphérier';
    applySourceMode();
  }
  function navigate(next,push=true){
    scrollPositions[view]=window.scrollY;
    if($('#dialog').open)closeDialog();
    view=next;render();
    const url=new URL(location.href);url.searchParams.set('vue',view);
    if(push)window.history.pushState({},'',url);
    window.scrollTo(0,scrollPositions[view]||0);
    $('#page-title').focus({preventScroll:true});
  }
  function openDialog(kind,code,body,titleText){
    if(connected)reprise.flush();
    if(!$('#dialog').open)returnFocus=document.activeElement;
    dialogKind=kind;dialogCode=code||'';
    if(kind==='bilan')bilanJourney=true;
    if(['history','bilan-detail','compare'].includes(kind))bilanJourney=false;
    appearance.remove();appearance.open=false;
    $('#dialog').innerHTML=`<header class="dialog-header"><h2 id="dialog-title">${esc(titleText)}</h2><div class="dialog-header-actions">${bilanUI&&bilanJourney&&kind!=='bilan'?'<button class="text" data-open="bilan">Revenir à mon bilan</button>':''}<button data-close>Fermer</button></div></header><div class="dialog-body">${body}</div>`;
    if(kind==='priorities')$('.sitebar').append(appearance);
    else $('#dialog .dialog-header-actions').prepend(appearance);
    if(!$('#dialog').open)$('#dialog').showModal();
    $('#dialog-title').tabIndex=-1;$('#dialog-title').focus({preventScroll:true});
    $('#dialog').scrollTop=0;
    applySourceMode();
  }
  function closeDialog(){
    if(connected)reprise.flush();
    const reserveCode=prioritySource==='reserve'?reserveReturnCode:'';
    $('#dialog').close();bilanJourney=false;$('.sitebar').append(appearance);dialogKind='';dialogCode='';render();
    prioritySource='';reserveReturnCode='';
    if(journalReturn){
      const entry=[...document.querySelectorAll('[data-open="bilan-entry"]')].find(button=>button.dataset.code===journalReturn.id);
      entry?.focus({preventScroll:true});window.scrollTo(0,journalReturn.y);journalReturn=null;
    }
    else if(reserveCode)focusReserveChoice(reserveCode);
    else if(returnFocus?.isConnected)returnFocus.focus();
    else {$('#contenu').focus({preventScroll:true});}
  }
  function showCompetence(code,evaluate=false){
    const c=byCode.get(code);if(!c)return;
    openDialog(evaluate?'evaluate':'competence',code,`<div class="work-columns"><section><p class="origin">${esc(themes.get(c.theme)?.name)}</p><p class="full-statement">${esc(c.statement)}</p><details ${evaluate?'open':''}><summary>Les repères pour m’évaluer</summary><ul class="markers">${c.markers.split('\n').filter(Boolean).map(line=>`<li>${esc(line.replace(/^•\s*/,''))}</li>`).join('')}</ul></details><fieldset class="response-group"><legend>Ma réponse dans le sphérier</legend>${Object.entries(reference.scale).map(([value,label])=>`<label><input type="radio" name="level" value="${value}" data-code="${code}" ${state.levels[code]===Number(value)?'checked':''}> ${esc(label)}</label>`).join('')}</fieldset>${saveLabel(code,'level')}<div class="actions">${view==='spherier'?'<button class="text" data-close>Revenir au sphérier</button>':button('Revenir à mon travail','work',code,'text')}</div></section>${notes(code)}</div>`,evaluate?'Mettre à jour mon sphérier':'La compétence et ma note');
  }
  function candidateResults(query=''){
    const normalized=text=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const found=reference.competencies.filter(c=>!active().includes(c.id)&&!later().includes(c.id)&&normalized(c.name+' '+themes.get(c.theme)?.name).includes(normalized(query)));
    return `<p class="small muted">${found.length} compétence${found.length===1?'':'s'}${found.length>12?' · 12 premières affichées':''}</p>${found.slice(0,12).map(c=>`<div class="dialog-row"><div><h4>${esc(title(c.id))}</h4><small>${esc(themes.get(c.theme)?.name)}</small></div><button data-prio="add" data-code="${c.id}">Choisir</button></div>`).join('')||'<p class="empty">Aucune compétence trouvée.</p>'}`;
  }
  function priorities(mode='',incoming=''){
    let header='';
    if(mode==='removed')header=`<div class="retire-choice"><p>Une place est libre. Choisis une autre compétence ci-dessous, ou continue avec ${active().length} priorité${active().length===1?'':'s'}.</p><div class="actions"><button data-close>Continuer ainsi</button></div></div>`;
    if(mode==='replace'){
      openDialog('priorities','',`<p>Tu as déjà trois priorités. Quelle place souhaites-tu donner à « ${esc(title(incoming))} » ?</p>${active().map(c=>`<div class="dialog-row"><p>${esc(title(c))}</p><button data-prio="replace" data-code="${incoming}" data-other="${c}">Remplacer cette priorité</button></div>`).join('')}<div class="actions"><button data-prio="later" data-code="${incoming}">${prioritySource==='reserve'?'La garder pour plus tard':'Garder la nouvelle pour plus tard'}</button><button ${prioritySource==='reserve'?'data-close':'data-open="priorities"'}>Annuler</button></div>`,'Quelle priorité remplacer ?');return;
    }
    const reserve=reserveGroups();
    openDialog('priorities','',`${header}${saveLabel('','priorities')}<p class="muted">Tes choix réunis depuis toutes les thématiques.</p><h3>Mes priorités actives · ${active().length}/3</h3>${active().map((c,i)=>`<div class="dialog-row"><div><h3>${i+1}. ${esc(title(c))}</h3><small>${esc(reference.scale[state.levels[c]]||'Non évalué')}</small></div><div class="actions">${i?`<button data-prio="move" data-code="${c}" aria-label="Remonter ${esc(title(c))}">Remonter</button>`:''}<button data-prio="remove" data-code="${c}" aria-label="Retirer ${esc(title(c))}">Retirer</button></div></div>`).join('')||'<p class="empty">Aucune priorité choisie.</p>'}<details class="priority-reserve" ${mode==='removed'?'open':''}><summary>Pour plus tard <span>${later().length} compétence${later().length===1?'':'s'}</span></summary>${reserve||'<p class="empty">Aucune compétence gardée pour plus tard.</p>'}</details><details class="priority-explore"><summary>Choisir une autre compétence</summary><label for="candidate-search"><span>Rechercher dans le sphérier</span></label><input type="search" id="candidate-search" placeholder="Une compétence ou une thématique…"><div id="candidate-results">${candidateResults()}</div></details>`,'Ajuster mes priorités');
  }
  function bilan(){if(bilanUI){bilanUI.bilan();return;}openDialog('bilan','',`<p>Un point daté pour garder une trace de ce mois et préparer le suivant.</p><div class="bilan-steps"><section><h3>1. Ce que je retiens</h3><p class="muted">Relis tes retours et note ce qui a changé dans ta pratique.</p><label for="bilan-draft" style="margin-top:12px"><span>Mon observation du mois</span></label><textarea id="bilan-draft" rows="3" placeholder="Ce qui a progressé, ce qui reste difficile…">${esc(state.bilanDraft)}</textarea>${saveLabel()}</section><section><h3>2. Où j’en suis aujourd’hui</h3>${active().map(code=>`<div class="dialog-row"><div><p>${esc(title(code))}</p><small>${esc(reference.scale[state.levels[code]])}</small></div>${button('Réévaluer','evaluate',code)}</div>`).join('')}</section><section><h3>3. Ce que je veux travailler ensuite</h3><p>Conserve tes priorités ou fais de la place à une autre compétence.</p>${button('Ajuster mes priorités','priorities','','text')}</section><div><button class="primary" data-checkpoint>Créer ce bilan daté</button><p class="field-help">Dans cet essai, le bilan reste dans ce navigateur.</p></div></div>`,'Mon bilan d’octobre');}
  function history(){
    if(bilanUI){bilanUI.history();return;}
    openDialog('history','',`<p>Un bilan conserve les réponses et les observations d’une date choisie.</p>${state.bilans.map((b,i)=>`<section class="dialog-row"><div><h3>${fullDate(b.date)}</h3><small>${stats(b.levels).rated} compétences évaluées</small><p style="margin-top:8px">${esc(b.observation||'Aucune observation saisie.')}</p></div>${button('Comparer à aujourd’hui','compare',String(i))}</section>`).join('')}`,'Mes bilans datés');
  }
  function compare(index){
    const past=state.bilans[Number(index)];if(!past)return;
    const common=Object.keys(past.levels).filter(code=>[1,2,3].includes(past.levels[code])&&[1,2,3].includes(state.levels[code])&&byCode.has(code));
    const before=stats(Object.fromEntries(common.map(c=>[c,past.levels[c]]))), now=stats(Object.fromEntries(common.map(c=>[c,state.levels[c]])));
    const improved=common.filter(c=>state.levels[c]>past.levels[c]).length;
    openDialog('compare','',`<p>Du ${fullDate(past.date)} à aujourd’hui.</p><p class="notice">La comparaison porte sur les ${common.length} compétences évaluées aux deux dates. Les nouvelles réponses sont comptées à part.</p><table class="comparison"><thead><tr><th scope="col">Sur cette base commune</th><th scope="col">Au bilan</th><th scope="col">Aujourd’hui</th></tr></thead><tbody><tr><th scope="row">Maîtrise déclarée</th><td>${before.percent===null?'Non évalué':before.percent+' %'}</td><td>${now.percent===null?'Non évalué':now.percent+' %'}</td></tr></tbody></table><p>${improved} compétence${improved===1?'':'s'} avec une réponse plus élevée.</p><p class="muted small">${Object.keys(state.levels).filter(c=>!Object.hasOwn(past.levels,c)).length} compétences évaluées en plus depuis ce bilan.</p><div class="actions">${button('Retour aux bilans','history','','text')}</div>`,'Ce qui a évolué');
  }
  function spherier(){openDialog('spherier','',`${progressPanel()}<p>Depuis « Mon suivi », tu peux réévaluer directement une compétence après l’avoir travaillée.</p>${active().map(code=>`<div class="dialog-row"><div><h3>${esc(title(code))}</h3><small>${esc(reference.scale[state.levels[code]])}</small></div>${button('Réévaluer','evaluate',code)}</div>`).join('')}<p class="field-help" style="margin-top:20px">Les autres écrans du Sphérier gardent leur présentation validée. Cet atelier porte sur « Mon suivi ».</p>`,'Mon sphérier');}
  function printableProgress(code){
    const page=reprise?.editableJournal?reprise.journalView({code}):null;
    if(page){if(page.loading||!page.loaded)return 'Les évolutions sont en cours de chargement.';if(page.error)return 'Les évolutions ne sont pas disponibles pour le moment.';return page.items[0]?.text||'Aucun retour saisi.';}
    return entries(code)[0]?.text||'Aucun retour saisi.';
  }
  function print(){
    document.querySelector('.print-sheet')?.remove();const sheet=document.createElement('article');sheet.className='print-sheet';sheet.innerHTML=`<h1>Mon suivi · ${esc(fullDate(demoToday))}</h1><p>Préparer une supervision ou une rencontre du Club</p><small>Démonstration · Données fictives</small>${active().map(code=>`<section><h2>${esc(title(code))}</h2><p>${esc(byCode.get(code).statement)}</p>${['action','situation','evidence'].map((key,i)=>`<p><strong>${['Mon action','La situation','Le signe de progrès'][i]}</strong><br>${esc(plan(code)[key]||'À préciser')}</p>`).join('')}<p><strong>Dernier retour</strong><br>${esc(printableProgress(code))}</p></section>`).join('')}<section><h2>Ma question pour la rencontre</h2><p>………………………………………………………………………………………</p></section>`;document.body.append(sheet);window.print();
  }
  function show(kind,code){
    if(kind==='work'){state.selected=code;openDialog('work',code,workbench(code),'Travailler ma priorité');}
    else if(kind==='competence'||kind==='evaluate')showCompetence(code,kind==='evaluate');
    else if(kind==='entry'){state.draftCode=code;openDialog('entry',code,composer(code),'Garder une trace de ma pratique');}
    else if(kind==='priorities'){prioritySource='';reserveReturnCode='';priorities();}
    else if(kind==='bilan')bilan();
    else if(kind==='history')history();
    else if(kind==='bilan-entry'&&bilanUI){journalReturn={id:code,y:window.scrollY};void bilanUI.read(code);}
    else if(kind==='compare')compare(code);
    else if(kind==='spherier')spherier();
    else if(kind==='print')print();
  }
  document.addEventListener('spherier:state',()=>{
    if(snapshotView()===renderedSnapshot)return;
    const focused=document.activeElement;
    const selector=focused?.dataset?.prio?`[data-prio="${focused.dataset.prio}"][data-code="${focused.dataset.code}"]`:focused?.dataset?.open?`[data-open="${focused.dataset.open}"][data-code="${focused.dataset.code||''}"]`:null;
    const listOpen=$('#dialog').open&&dialogKind==='priorities'&&!!$('#candidate-results');
    const query=$('#candidate-search')?.value||'';
    const expanded=listOpen?[...$('#dialog').querySelectorAll('details')].map(d=>d.open):[];
    render();
    if(listOpen){
      priorities();$('#candidate-search').value=query;$('#candidate-results').innerHTML=candidateResults(query);
      $('#dialog').querySelectorAll('details').forEach((d,i)=>d.open=expanded[i]);applySourceMode();
      if(focused?.id==='candidate-search')$('#candidate-search').focus({preventScroll:true});
    }
    if(selector&&!focused?.isConnected)(document.querySelector(selector)||(listOpen?$('#dialog [data-close]'):$('#page-title')))?.focus({preventScroll:true});
  });
  let displayedJournal='';
  document.addEventListener('spherier:timeline',()=>refreshJournal());
  document.addEventListener('spherier:journal',()=>{
    refreshJournal();paintJournalPending();reprise.status();
    document.querySelectorAll('.work-entries').forEach(host=>host.innerHTML=workEntryResults(host.dataset.code));
    const signature=JSON.stringify([state.entries,...active().map(code=>{const page=journalState({code});return [code,page.loaded,page.loading,page.error];})]);
    if(view==='ensemble'&&displayedJournal!==signature){
      const focused=document.activeElement,action=focused?.dataset?.open,code=focused?.dataset?.code;
      displayedJournal=signature;render();
      if(action&&!focused.isConnected)document.querySelector(`[data-open="${action}"][data-code="${code||''}"]`)?.focus({preventScroll:true});
    }
  });
  document.addEventListener('spherier:journal-added',({detail:{entry,cleared}})=>{
    if($('#dialog').open&&dialogKind==='entry'&&dialogCode===(entry.code||'')&&cleared)openDialog('work',entry.code,workbench(entry.code),'Travailler ma priorité');
    announce('Évolution ajoutée au journal.');
    if(view==='journal'){
      const [from,to]=periodBounds(),code=entry.code;
      const hidden=(from&&entry.date<from)||(to&&entry.date>to)||(filter==='general'&&code)||(filter!=='all'&&filter!=='general'&&code!==filter);
      $('#journal-feedback').innerHTML=hidden?`Évolution ajoutée au ${fullDate(entry.date)}, hors des filtres affichés. <button class="text" data-show-new-entry data-date="${entry.date}" data-code="${esc(code||'')}">Voir cette évolution</button>`:'Évolution ajoutée au journal.';
      const form=$('#entry-form');
      if(cleared&&!$('#dialog').open&&form?.elements.code.value===(code||'')&&(form.contains(document.activeElement)||document.activeElement===document.body)){$('#journal-feedback').tabIndex=-1;$('#journal-feedback').focus({preventScroll:true});}
    }
  });
  document.addEventListener('click',event=>{
    const target=event.target.closest('button');if(!target)return;
    if(target.hasAttribute('data-journal-more')){journalReadFocus=true;void readFeed(journalQuery(),{more:true});return;}
    if(target.hasAttribute('data-journal-read')){journalReadFocus=!target.dataset.code;void (target.dataset.code?reprise.journalRead({code:target.dataset.code}):readFeed(journalQuery()));return;}
    if(target.dataset.journalRetry){void reprise.journalRetry(target.dataset.journalRetry);return;}
    if(target.dataset.view)navigate(target.dataset.view);
    else if(target.hasAttribute('data-note-focus')){const note=$('#dialog [data-field=note]');note?.scrollIntoView({block:'center'});note?.focus({preventScroll:true});}
    else if(target.dataset.journalCode){filter=target.dataset.journalCode;state.journal.competence=filter;state.journal.period='all';persist();navigate('journal');}
    else if(target.hasAttribute('data-show-new-entry')){
      if(reprise?.editableJournal&&target.dataset.date){filter=target.dataset.code||'general';state.journal.competence=filter;state.journal.period='custom';state.journal.from=target.dataset.date;state.journal.to=target.dataset.date;refreshJournal();$('#journal-feedback').textContent='Évolutions du '+fullDate(target.dataset.date)+'.';}
      else {filter='all';state.journal.competence='all';state.journal.period='all';refreshJournal();$('#journal-feedback').textContent='Toutes les évolutions sont affichées.';}
    }
    else if(target.hasAttribute('data-close'))closeDialog();
    else if(target.dataset.open)show(target.dataset.open,target.dataset.code);
    else if(target.dataset.prio){
      const {prio,code,other}=target.dataset;
      if(target.closest('#followup-reserve')){prioritySource='reserve';reserveReturnCode=code;}
      const fromReserve=prioritySource==='reserve';
      const changed=SpherierPriorities.change(state.priorities,prio,code,prio==='move'?-1:other);
      if(!changed){priorities('replace',code);return;}
      state.priorities=changed;if(reprise?.editablePilotage)reprise.editPriorities(changed);else persist();
      if(fromReserve){
        if($('#dialog').open)closeDialog();
        else {render();prioritySource='';reserveReturnCode='';focusReserveChoice(code);}
        announce(prio==='later'?`${title(code)} reste dans Pour plus tard.`:`${title(code)} fait maintenant partie de tes priorités actives.`);
      }else {
        render();priorities(prio==='remove'?'removed':'');
        const next=prio==='remove'?$('.retire-choice button'):$(`#dialog [data-prio=move][data-code="${code}"]`)||$(`#dialog [data-prio=remove][data-code="${code}"]`);
        (next||$('#dialog [data-close]'))?.focus({preventScroll:true});
        announce(connected?'Priorités mises à jour. Enregistrement automatique.':'Priorités mises à jour dans cet essai.');
      }
    }
    else if(target.hasAttribute('data-checkpoint')){state.bilans.unshift({date:'2026-10-23',levels:{...state.levels},observation:state.bilanDraft});state.bilanDraft='';persist();history();announce('Bilan daté créé dans cet essai.');}
  });
  document.addEventListener('input',event=>{
    const input=event.target;
    if(input.dataset.field&&!readOnly){
      plan(input.dataset.code)[input.dataset.field]=input.value;
      if(connected)reprise.edit(input.dataset.code,input.dataset.field,input.value);else persist();
      const status=input.closest('.practice-details')?.querySelector('.practice-details-status');
      if(status)status.textContent=practiceDetailsStatus(input.dataset.code);
    }
    if(input.name==='observation'){state.draftCode=input.form.elements.code.value;state.drafts[state.draftCode]=input.value;if(reprise?.editableJournal)reprise.journalEdit(state.draftCode,{text:input.value,date:input.form.elements.date.value});persist();}
    if(input.id==='candidate-search'){$('#candidate-results').innerHTML=candidateResults(input.value);applySourceMode();}
    if(input.name==='date'){state.draftDates[input.form.elements.code.value]=input.value;if(reprise?.editableJournal)reprise.journalEdit(input.form.elements.code.value,{date:input.value});persist();}
    if(input.id==='bilan-draft'&&!bilanUI){state.bilanDraft=input.value;persist();}
  });
  document.addEventListener('change',event=>{
    const input=event.target;
    if(input.name==='theme'){state.theme=input.value;document.documentElement.dataset.theme=input.value;if(connected)reprise.theme(input.value);persist();input.closest('details').open=false;}
    if(input.name==='level'){state.levels[input.dataset.code]=Number(input.value);if(reprise?.editablePilotage)reprise.editLevel(input.dataset.code,Number(input.value));else persist();render();announce(connected?'Réponse mise à jour. Enregistrement automatique.':'Réponse mise à jour dans cet essai.');}
    if(input.id==='feed-filter'){filter=input.value;state.journal.competence=filter;refreshJournal();}
    if(input.id==='journal-period'){state.journal.period=input.value;refreshJournal();}
    if(input.id==='journal-from'||input.id==='journal-to'){state.journal[input.id==='journal-from'?'from':'to']=input.value;refreshJournal();}
    if(input.name==='code'){state.draftCode=input.value;if(reprise?.editableJournal)reprise.journalSelect(input.value);input.form.elements.observation.value=state.drafts[input.value]||'';input.form.elements.date.value=state.draftDates[input.value]||demoToday;persist();}
  });
  document.addEventListener('submit',event=>{
    if(event.target.id!=='entry-form')return;event.preventDefault();
    const form=event.target,text=form.elements.observation.value.trim();
    if(!text){form.elements.observation.focus();form.elements.observation.setCustomValidity('Écris quelques mots avant d’ajouter ton observation.');form.elements.observation.reportValidity();return;}
    if(!form.reportValidity())return;
    const code=form.elements.code.value,date=form.elements.date.value;
    if(reprise?.editableJournal){try{reprise.journalEdit(code,{text:form.elements.observation.value,date});reprise.journalAdd(code);announce('Ajout au journal en cours…');}catch(error){announce(error.message);}return;}
    state.entries.unshift({id:crypto.randomUUID(),code:code||null,date,text});delete state.drafts[code];delete state.draftDates[code];persist();
    if($('#dialog').open&&code)openDialog('work',code,workbench(code),'Travailler ma priorité');
    render();announce('Évolution ajoutée au journal.');
    if(view==='journal'){
      const [from,to]=periodBounds();
      const hidden=(from&&date<from)||(to&&date>to)||(filter==='general'&&code)||(filter!=='all'&&filter!=='general'&&code!==filter);
      $('#journal-feedback').innerHTML=hidden?`Évolution ajoutée au ${fullDate(date)}, hors des filtres affichés. <button class="text" data-show-new-entry>Voir cette évolution</button>`:'Évolution ajoutée au journal.';
      $('#journal-feedback').tabIndex=-1;$('#journal-feedback').focus({preventScroll:true});
    }
  });
  document.addEventListener('input',event=>{if(event.target.name==='observation')event.target.setCustomValidity('');});
  $('#dialog').addEventListener('cancel',event=>{event.preventDefault();closeDialog();});
  $('#dialog').addEventListener('keydown',event=>{
    if(event.key!=='Tab')return;
    const controls=[...$('#dialog').querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href],summary,[tabindex]:not([tabindex="-1"])')]
      .filter(el=>el.tabIndex>=0&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden');
    if(!controls.length)return;
    const first=controls[0],last=controls.at(-1),focused=document.activeElement;
    if(event.shiftKey&&(focused===first||!controls.includes(focused))){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&focused===last){event.preventDefault();first.focus();}
  });
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&appearance.open){event.preventDefault();event.stopPropagation();appearance.open=false;appearance.querySelector('summary').focus();}},true);
  window.addEventListener('popstate',()=>navigate(arrivalView(),false));
  render();persist();
})();
