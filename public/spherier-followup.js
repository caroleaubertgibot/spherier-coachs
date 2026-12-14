/* Follow-up UI using the member APIs and shared persistence stores. */
(async function(){
  'use strict';
  const $=s=>document.querySelector(s), esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const reprise=window.SpherierReprise, readOnly=false, connected=true;
  const appearance=$('.appearance');
  const today=reprise.today(), scrollPositions={ensemble:0,journal:0,spherier:0};
  let reference;
  try{const response=await fetch('/api/referential',{signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error();reference=await response.json();if(!Array.isArray(reference.competencies)||!Array.isArray(reference.themes)||!reference.scale)throw Error();}
  catch{$('#dashboard').innerHTML='<p class="empty">Le référentiel n’a pas pu être chargé. Recharge cette page.</p>';return;}
  const lexiconButton=$('[data-open-lexique]');
  lexiconButton.disabled=false;
  lexiconButton.onclick=()=>{appearance.open=false;SpherierLexique.open(reference.lexique,lexiconButton);};
  const byCode=new Map(reference.competencies.map(c=>[c.id,c]));
  const themes=new Map(reference.themes.map(t=>[t.id,t]));
  const labels={},codes=[];
  const initial={journal:{period:'all',from:'',to:'',competence:'all'}};
  let state, view='ensemble', filter='all', fieldId=0, dialogKind='', dialogCode='', returnFocus=null;
  let reserveExpanded=false, prioritySource='', reserveReturnCode='', bilanJourney=false,journalReturn=null,priorityReturn=null;
  let priorityTourTab=null,tourRenderPending=false;
  if(reprise){
    try{state=await reprise.load(reference);}
    catch(error){
      $('#dashboard').innerHTML=`<p class="empty" role="alert">Impossible de reprendre ce compte. ${esc(error.message)}</p><button id="retry-source">Réessayer</button>`;
      $('#retry-source').onclick=()=>location.reload();
      document.querySelectorAll('.sitebar button').forEach(button=>button.disabled=true);
      $('#followup-intro').hidden=true;
      return;
    }
  }
  const arrivalView=()=>['journal','fil'].includes(new URLSearchParams(location.search).get('vue'))?'journal':'ensemble';
  view=arrivalView();
  state.journal={...initial.journal,...state.journal};
  filter=state.journal.competence;
  const active=()=>SpherierPriorities.read(state.priorities).current;
  const later=()=>SpherierPriorities.read(state.priorities).later;
  const priorityBrowser=SpherierPriorityBrowser.create({reference,selection:()=>SpherierPriorities.read(state.priorities),levels:()=>state.levels,row:priorityRow,bindActions:()=>applySourceMode(),prefix:'followup-priority'});
  const title=code=>code?(labels[code]||byCode.get(code)?.name||state.entries.find(e=>e.code===code)?.competenceLabel||code):'Réflexion générale';
  const origin=code=>themes.get(byCode.get(code)?.theme)?.dimension||'';
  const fullDate=date=>new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  const shortDate=date=>new Date(date+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'});
  const plan=code=>state.practice[code]||(state.practice[code]={action:'',situation:'',evidence:'',note:''});
  const entries=code=>state.entries.filter(e=>!code||e.code===code).sort((a,b)=>b.date.localeCompare(a.date)||state.entries.indexOf(a)-state.entries.indexOf(b));
  const stats=values=>{const evaluated=Object.entries(values).filter(([code,v])=>byCode.has(code)&&[1,2,3].includes(v)).map(([,v])=>v);const mastered=evaluated.filter(v=>v===3).length;return {rated:evaluated.length,mastered,percent:evaluated.length?Math.round(mastered/evaluated.length*100):null};};
  const button=(text,action,code='',cls='')=>`<button type="button" class="${cls}" data-open="${action}" data-code="${esc(code)}">${esc(text)}</button>`;
  function persist(){reprise.journalPreferences(state.journal);reprise.status();}
  const announce=text=>{$('#announcement').textContent=text;};
  const saveLabel=(code='',kind='practice')=>`<div class="save-feedback" data-save-kind="${kind}" data-save-code="${esc(code)}"><p class="save-state" role="status"></p><button class="text" data-save-retry hidden>Réessayer</button></div>`;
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
  const bilanUI=reprise?.editableBilans?SpherierBilansUI.create({source:reprise,reference,state,open:openDialog,title,active,announce,onJournal(){closeDialog();if(view!=='journal')navigate('journal');}}):null;
  function bilanPanel(){return `<section class="side-section bilan-aside"><p class="eyebrow">Prendre du recul</p><h2>${bilanUI?'Mon bilan du mois':'Mon bilan d’octobre'}</h2><p>Relire ce qui a évolué, réévaluer mes compétences et choisir la suite.</p>${button('Faire mon bilan','bilan','','primary')}<div class="side-links">${reprise?.timelineEnabled?'':button('Mes bilans datés','history','','text')}${button('Imprimer ma fiche','print','','text')}</div></section>`;}
  function reserveGroups(dashboard=false){
    const waiting=later(),themeIds=[...new Set(waiting.map(code=>byCode.get(code)?.theme))],heading=dashboard?'h3':'h4';
    return themeIds.map(theme=>`<section class="reserve-theme"><${heading}>${esc(themes.get(theme)?.name||'Autres compétences')}</${heading}><ul class="reserve-items">${waiting.filter(code=>byCode.get(code)?.theme===theme).map(code=>`<li class="dialog-row"><div><p>${esc(title(code))}</p><small>${esc(origin(code))}</small></div><button data-prio="add" data-code="${esc(code)}" aria-label="Choisir ${esc(title(code))}">Choisir</button></li>`).join('')}</ul></section>`).join('');
  }
  function dashboardReserve(){
    const count=later().length;
    return `<details id="followup-reserve" class="dashboard-reserve" ${reserveExpanded?'open':''}><summary>Backlog de travail <span>· ${count} compétence${count===1?'':'s'}</span></summary>${count?`<p class="reserve-help">Les compétences que tu souhaites travailler, sans les avoir encore choisies comme priorités actives.</p>${reserveGroups(true)}`:`<p class="reserve-help">Les compétences ajoutées au backlog apparaîtront ici.</p>${button('Choisir des compétences','priorities','','text')}`}</details>`;
  }
  function focusReserveChoice(code){
    const button=[...document.querySelectorAll('#followup-reserve [data-prio="add"], .priority-row [data-open="work"]')].find(el=>el.dataset.code===code);
    (button||$('#followup-reserve summary'))?.focus();
  }
  function startingAudit(){return !active().length&&!later().length&&stats(state.levels).rated===0;}
  function emptyPriorities(){
    if(later().length)return `<div class="priority-empty"><h3>Choisis tes priorités dans ton backlog</h3><p>Tu as déjà repéré des compétences à travailler. Choisis celles sur lesquelles te concentrer maintenant.</p>${button('Organiser mes priorités','reserve','','primary')}</div>`;
    if(startingAudit())return `<div class="priority-empty"><h3>Commence par ton audit</h3><p>Évalue une première thématique et repère les compétences que tu souhaites travailler. Tu retrouveras ici tes priorités pour noter tes progrès et ajuster la suite.</p>${button('Commencer mon audit','start-audit','','primary')}</div>`;
    return `<div class="priority-empty"><h3>Quelles compétences souhaites-tu travailler en premier ?</h3>${button('Choisir mes priorités','first-priorities','','primary')}</div>`;
  }
  function overview(){return `<div class="overview"><section aria-labelledby="priorities-title"><div class="section-head"><h2 id="priorities-title">Mes priorités${startingAudit()?'':` <span class="count">${active().length}/3</span>`}</h2>${active().length?button('Organiser mes priorités','priorities','','text'):''}</div>${active().length?'<ol class="priority-list">':''}${active().map((code,i)=>{const journalPage=journalState({code}),last=journalPage?journalPage.items[0]:entries(code)[0],p=plan(code);return `<li class="priority-row"><span class="rank" aria-label="Priorité ${i+1}">${i+1}</span><div><p class="origin">${esc(origin(code))}</p><h3>${esc(title(code))}</h3><p class="action-preview">${p.action?esc(p.action):'<span class="muted">Quelle action veux-tu essayer ce mois-ci ?</span>'}</p>${last?`<p class="last-return"><span>${shortDate(last.date)} · ${esc(last.text)}</span></p>`:`<p class="last-return"><span>${state.levels[code]===3?'Tu déclares maîtriser cette compétence. Tu peux la garder ou ajuster tes priorités.':p.legacyObservation?'Observation précédente : '+esc(p.legacyObservation):journalPage?.error?'Les évolutions ne peuvent pas être chargées pour le moment.':journalPage?.loading?'Chargement des évolutions…':'Aucun retour de pratique pour le moment.'}</span></p>`}<div class="actions">${button(p.action?'Travailler cette priorité':'Préciser mon action','work',code,i===0?'primary':'')}${button('Réévaluer','evaluate',code,'text')}</div></div></li>`;}).join('')||emptyPriorities()}${active().length?'</ol>':''}${active().length||later().length?dashboardReserve():''}</section><aside>${spherierShortcut()}<section class="journal-shortcut"><h2>Mon journal</h2><p>Retrouver mes observations et noter mes évolutions.</p><button data-view="journal">Ouvrir mon journal</button></section>${bilanPanel()}</aside></div>`;}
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
    return `<form class="composer" id="entry-form"><h2>Noter une évolution</h2><div class="composer-context">${code?`<p class="small muted">${esc(title(code))}</p><input type="hidden" name="code" value="${code}">`:`<div><label for="${id}-code"><span>Compétence associée <span class="optional">(facultatif)</span></span></label><select id="${id}-code" name="code"><option value="">Réflexion générale</option>${choices.map(c=>`<option value="${esc(c)}" ${selected===c?'selected':''}>${esc(title(c))}</option>`).join('')}</select></div>`}<label for="${id}-date"><span>Date</span><input id="${id}-date" type="date" name="date" required max="${today}" value="${esc(state.draftDates[selected]||today)}"></label></div><label for="${id}-text"><span>Mon observation</span></label><textarea id="${id}-text" name="observation" rows="3" maxlength="2000" placeholder="Ce que j’ai essayé, observé ou envie d’ajuster…">${esc(state.drafts[selected]||'')}</textarea>${reprise?.editableJournal?'<p class="field-help" data-journal-draft-status role="status"></p>':''}<div class="composer-footer"><p>Un progrès, une difficulté ou une réflexion.</p><button type="submit" class="primary">Ajouter au journal</button></div></form>${reprise?.editableJournal?'<section class="journal-pending" aria-label="Ajouts en attente"></section>':''}`;
  }
  function periodBounds(){return reprise.journalBounds(state.journal);}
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
    document.querySelectorAll('[data-prio],[data-checkpoint],[name=level],[data-open=entry],[data-open=bilan],[data-open=history],[data-open=print]').forEach(control=>{
      const enabled=reprise.editablePilotage&&(control.hasAttribute('data-prio')||control.name==='level')||reprise.editableJournal&&control.dataset.open==='entry'||reprise.editableBilans&&['bilan','history','print'].includes(control.dataset.open);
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
    if(reprise?.editableBilans)$('.month strong').textContent=new Date(today+'T12:00:00').toLocaleDateString('fr-FR',{month:'long',year:'numeric'});
    const coverage=SpherierArrival.coverage(state.levels,reference.competencies);
    $('#followup-intro').hidden=view!=='ensemble'||coverage.remaining===0;
    $('#followup-answers').hidden=view!=='ensemble'||!coverage.rated;
    $('#month-summary').textContent=active().length?`${active().length} priorité${active().length===1?'':'s'}`:'';
    $('#dashboard').innerHTML=view==='journal'?feed():overview();
    document.title=pageTitle+' · Le Sphérier';
    applySourceMode();
  }
  function navigate(next,push=true){
    if(next==='spherier'){void reprise.leave();return;}
    scrollPositions[view]=window.scrollY;
    if($('#dialog').open)closeDialog();
    view=next;render();
    const url=new URL(location.href);url.searchParams.set('vue',view);
    if(push)window.history.pushState({},'',url);
    window.scrollTo(0,scrollPositions[view]||0);
    $('#page-title').focus({preventScroll:true});
  }
  function openDialog(kind,code,body,titleText){
    const tourLaunch=document.querySelector('.tour-launch');
    if(connected)reprise.flush();
    if(!$('#dialog').open)returnFocus=document.activeElement;
    dialogKind=kind;dialogCode=code||'';
    if(kind==='bilan')bilanJourney=true;
    if(['history','bilan-detail'].includes(kind))bilanJourney=false;
    appearance.remove();appearance.open=false;
    $('#dialog').innerHTML=`<header class="dialog-header"><h2 id="dialog-title">${esc(titleText)}</h2><div class="dialog-header-actions">${priorityReturn&&kind!=='priorities'?'<button class="text" data-open="priority-return">Revenir à mes priorités</button>':''}${bilanUI&&bilanJourney&&kind!=='bilan'?'<button class="text" data-open="bilan">Revenir à mon bilan</button>':''}<button data-close>Fermer</button></div></header><div class="dialog-body">${body}</div>`;
    if(tourLaunch)$('#dialog .dialog-header-actions').append(tourLaunch);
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
    $('#dialog').close();bilanJourney=false;priorityReturn=null;$('.sitebar').append(appearance);dialogKind='';dialogCode='';render();
    const tourLaunch=document.querySelector('.tour-launch');if(tourLaunch)$('.sitebar').append(tourLaunch);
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
  function priorityRow(code,index,kind){
    const action=(name,label,extra='')=>`<button type="button" data-prio="${name}" data-code="${esc(code)}" ${extra}>${label}</button>`;
    const current=kind==='active',waiting=kind==='backlog';
    const controls=current?`${index?action('move','Remonter',`aria-label="Remonter ${esc(title(code))}"`):''}${action('later','Remettre dans le backlog')}${action('remove','Retirer',`aria-label="Retirer ${esc(title(code))}"`)}`
      : `${!waiting?action('later','Ajouter au backlog de travail'):''}${action('add','Activer comme priorité')}${waiting?action('remove','Retirer du backlog'):''}`;
    return `<li class="dialog-row" data-priority-code="${esc(code)}"><div><h4>${current?`${index+1}. `:''}${esc(title(code))}</h4><small>${esc(reference.scale[state.levels[code]]||'Non évaluée')}</small>${state.levels[code]===3?'<p class="small">Tu déclares maîtriser cette compétence. Tu peux la conserver ou la retirer.</p>':''}</div><div class="actions">${current?button('Travailler cette priorité','priority-work',code):''}${controls}${action('fiche','Voir la compétence et ma note')}</div></li>`;
  }
  function priorities(mode='',incoming=''){
    let header='';
    if(mode==='choose')priorityBrowser.select('other');
    if(mode==='backlog')priorityBrowser.select('backlog');
    if(mode==='removed')header=`<div class="retire-choice"><p>Une place est libre. Choisis une autre compétence dans ton backlog ou dans « Autres compétences à travailler », ou continue avec ${active().length} priorité${active().length===1?'':'s'}.</p><div class="actions"><button data-close>Continuer ainsi</button></div></div>`;
    if(mode==='replace'){
      openDialog('priorities','',`<p>Tu as déjà trois priorités. Quelle place souhaites-tu donner à « ${esc(title(incoming))} » ?</p><p>La priorité remplacée rejoindra ton backlog de travail.</p>${active().map(c=>`<div class="dialog-row"><p>${esc(title(c))}</p><button data-prio="replace" data-code="${incoming}" data-other="${c}">Remplacer cette priorité</button></div>`).join('')}<div class="actions"><button data-prio="later" data-code="${incoming}">${later().includes(incoming)?'La laisser dans le backlog':'Ajouter au backlog de travail'}</button><button ${prioritySource==='reserve'?'data-close':'data-open="priority-return"'}>Annuler</button></div>`,'Quelle priorité remplacer ?');return;
    }
    openDialog('priorities','',`${header}${saveLabel('','priorities')}${priorityBrowser.html()}`,'Organiser mes priorités');
    priorityBrowser.bind($('#dialog'));
  }
  function bilan(){bilanUI.bilan();}
  function history(){bilanUI.history();}
  function spherier(){void reprise.leave();}
  function printableProgress(code){
    const page=reprise?.editableJournal?reprise.journalView({code}):null;
    if(page){if(page.loading||!page.loaded)return 'Les évolutions sont en cours de chargement.';if(page.error)return 'Les évolutions ne sont pas disponibles pour le moment.';return page.items[0]?.text||'Aucun retour saisi.';}
    return entries(code)[0]?.text||'Aucun retour saisi.';
  }
  function print(){
    document.querySelector('.print-sheet')?.remove();const sheet=document.createElement('article');sheet.className='print-sheet';sheet.innerHTML=`<h1>Mon suivi · ${esc(fullDate(today))}</h1><p>Préparer une supervision ou une rencontre du Club</p>${active().map(code=>`<section><h2>${esc(title(code))}</h2><p>${esc(byCode.get(code).statement)}</p>${['action','situation','evidence'].map((key,i)=>`<p><strong>${['Mon action','La situation','Le signe de progrès'][i]}</strong><br>${esc(plan(code)[key]||'À préciser')}</p>`).join('')}<p><strong>Dernier retour</strong><br>${esc(printableProgress(code))}</p></section>`).join('')}<section><h2>Ma question pour la rencontre</h2><p>………………………………………………………………………………………</p></section>`;document.body.append(sheet);window.print();
  }
  function show(kind,code){
    if(kind==='work'){state.selected=code;openDialog('work',code,workbench(code),'Travailler ma priorité');}
    else if(kind==='competence'||kind==='evaluate')showCompetence(code,kind==='evaluate');
    else if(kind==='entry'){state.draftCode=code;openDialog('entry',code,composer(code),'Garder une trace de ma pratique');}
    else if(kind==='priorities'||kind==='first-priorities'){prioritySource='';reserveReturnCode='';priorityReturn=null;priorityBrowser.select('active');priorities(kind==='first-priorities'?'choose':'');}
    else if(kind==='priority-return'){priorities();if(priorityReturn)$('#dialog').scrollTop=priorityReturn.scroll;priorityReturn=null;}
    else if(kind==='priority-work'){priorityReturn={scroll:$('#dialog').scrollTop};show('work',code);}
    else if(kind==='start-audit'){void reprise.leave({startAudit:true});}
    else if(kind==='answers'){void reprise.leave({answers:true});}
    else if(kind==='reserve'){prioritySource='';reserveReturnCode='';priorityReturn=null;priorities('backlog');}
    else if(kind==='bilan')bilan();
    else if(kind==='history')history();
    else if(kind==='bilan-entry'&&bilanUI){journalReturn={id:code,y:window.scrollY};void bilanUI.read(code);}
    else if(kind==='spherier')spherier();
    else if(kind==='print')print();
  }
  document.addEventListener('spherier:state',()=>{
    if(snapshotView()===renderedSnapshot)return;
    if(window.SpherierTour?.active){tourRenderPending=true;return;}
    const focused=document.activeElement;
    const selector=focused?.dataset?.prio?`[data-prio="${focused.dataset.prio}"][data-code="${focused.dataset.code}"]`:focused?.dataset?.open?`[data-open="${focused.dataset.open}"][data-code="${focused.dataset.code||''}"]`:null;
    const listOpen=$('#dialog').open&&dialogKind==='priorities'&&!!$('[data-priority-browser]');
    const focusId=focused?.id,scroll=$('#dialog').scrollTop;
    render();
    if(listOpen){priorities();$('#dialog').scrollTop=scroll;if(focusId)document.getElementById(focusId)?.focus({preventScroll:true});}
    if(selector&&!focused?.isConnected)(document.querySelector(selector)||(listOpen?$('#dialog [data-close]'):$('#page-title')))?.focus({preventScroll:true});
  });
  let displayedJournal='';
  document.addEventListener('spherier:timeline',()=>refreshJournal());
  document.addEventListener('spherier:journal',()=>{
    refreshJournal();paintJournalPending();reprise.status();
    document.querySelectorAll('.work-entries').forEach(host=>host.innerHTML=workEntryResults(host.dataset.code));
    const signature=JSON.stringify([state.entries,...active().map(code=>{const page=journalState({code});return [code,page.loaded,page.loading,page.error];})]);
    if(view==='ensemble'&&displayedJournal!==signature){
      // Keep the highlighted button connected while late journal reads complete.
      if(window.SpherierTour?.active){tourRenderPending=true;return;}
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
      if(prio==='fiche'){priorityReturn={scroll:$('#dialog').scrollTop};showCompetence(code);return;}
      const removedActive=['remove','later'].includes(prio)&&active().includes(code);
      if(target.closest('#followup-reserve')){prioritySource='reserve';reserveReturnCode=code;}
      const fromReserve=prioritySource==='reserve';
      const changed=SpherierPriorities.change(state.priorities,prio,code,prio==='move'?-1:other);
      if(!changed){priorities('replace',code);return;}
      state.priorities=changed;if(reprise?.editablePilotage)reprise.editPriorities(changed);else persist();
      if(fromReserve){
        if($('#dialog').open)closeDialog();
        else {render();prioritySource='';reserveReturnCode='';focusReserveChoice(code);}
        announce(prio==='later'?`${title(code)} reste dans ton backlog de travail.`:`${title(code)} fait maintenant partie de tes priorités actives.`);
      }else {
        render();priorities(removedActive?'removed':'');
        const next=removedActive?$('.retire-choice button'):$(`#dialog [data-prio=move][data-code="${code}"]`)||$(`#dialog [data-prio=remove][data-code="${code}"]`);
        (next||$('#dialog [data-close]'))?.focus({preventScroll:true});
        announce(connected?'Priorités mises à jour. Enregistrement automatique.':'Priorités mises à jour dans cet essai.');
      }
    }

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
    if(input.name==='date'){state.draftDates[input.form.elements.code.value]=input.value;if(reprise?.editableJournal)reprise.journalEdit(input.form.elements.code.value,{date:input.value});persist();}
  });
  document.addEventListener('change',event=>{
    const input=event.target;
    if(input.name==='theme'){state.theme=input.value;document.documentElement.dataset.theme=input.value;if(connected)reprise.theme(input.value);persist();input.closest('details').open=false;}
    if(input.name==='level'){state.levels[input.dataset.code]=Number(input.value);if(reprise?.editablePilotage)reprise.editLevel(input.dataset.code,Number(input.value));else persist();render();announce(connected?'Réponse mise à jour. Enregistrement automatique.':'Réponse mise à jour dans cet essai.');}
    if(input.id==='feed-filter'){filter=input.value;state.journal.competence=filter;refreshJournal();}
    if(input.id==='journal-period'){state.journal.period=input.value;refreshJournal();}
    if(input.id==='journal-from'||input.id==='journal-to'){state.journal[input.id==='journal-from'?'from':'to']=input.value;refreshJournal();}
    if(input.name==='code'){state.draftCode=input.value;if(reprise?.editableJournal)reprise.journalSelect(input.value);input.form.elements.observation.value=state.drafts[input.value]||'';input.form.elements.date.value=state.draftDates[input.value]||today;persist();}
  });
  document.addEventListener('submit',event=>{
    if(event.target.id!=='entry-form')return;event.preventDefault();
    const form=event.target,text=form.elements.observation.value.trim();
    if(!text){form.elements.observation.focus();form.elements.observation.setCustomValidity('Écris quelques mots avant d’ajouter ton observation.');form.elements.observation.reportValidity();return;}
    if(!form.reportValidity())return;
    const code=form.elements.code.value,date=form.elements.date.value;
    try{reprise.journalEdit(code,{text:form.elements.observation.value,date});reprise.journalAdd(code);announce('Ajout au journal en cours…');}catch(error){announce(error.message);}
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
  render();persist();document.body.dataset.pret="oui";
  if(new URLSearchParams(location.search).get('action')==='priorites'){
    const url=new URL(location.href);url.searchParams.delete('action');window.history.replaceState(window.history.state,'',url.href);show('priorities');
  }
  window.SpherierTour?.register({
    page:'followup',menu:()=>$('.sitebar'),canInvite:()=>!$('#dialog').open,
    travel:(tourStep,tourReveal)=>reprise.leave({tourStep,tourReveal}),
    finish(){
      if(tourRenderPending){render();tourRenderPending=false;}
      if(priorityTourTab&&$('#dialog').open&&dialogKind==='priorities'){priorityBrowser.select(priorityTourTab);priorities();}
      priorityTourTab=null;
    },
    show(id){
      if($('#dialog').open)closeDialog();
      priorityTourTab=null;
      view=['journal','chronologie'].includes(id)?'journal':'ensemble';render();
      const url=new URL(location.href);url.searchParams.set('vue',view);window.history.replaceState(window.history.state,'',url.href);
      if(id==='suivi')return $('.overview');
      if(id==='priorités-accès')return $('[data-open="priorities"], [data-open="first-priorities"], [data-open="reserve"]');
      if(['priorités-actives','priorités-backlog','priorités-catalogue','priorités'].includes(id)){
        // The guide uses the member's real lists, with separate display preferences.
        // Opening the example must not change saved choices, filters or notes.
        const guide=SpherierPriorityBrowser.create({reference,selection:()=>SpherierPriorities.read(state.priorities),levels:()=>state.levels,row:priorityRow,bindActions:()=>applySourceMode(),prefix:'tour-priority'});
        priorityTourTab=id==='priorités-actives'?'active':id==='priorités-backlog'?'backlog':'other';guide.select(priorityTourTab);
        openDialog('priorities','',guide.html(),'Organiser mes priorités');guide.bind($('#dialog'));
        if(id==='priorités-actives')return $('#dialog [data-priority-tab=backlog]');
        if(id==='priorités-backlog')return $('#dialog [data-priority-tab=other]');
        const category=$('#dialog .priority-group-1');
        if(id==='priorités-catalogue'){
          const summary=category?.querySelector(':scope > summary');
          if(summary)summary.dataset.tourLabel=summary.firstChild.textContent.trim();
          return summary;
        }
        const dimension=category?.querySelector('.priority-group-2'),theme=dimension?.querySelector('.priority-group-3');
        for(const group of [category,dimension,theme])if(group)group.open=true;
        const panel=$('#dialog [role=tabpanel]');panel.dataset.tourEmpty=String(!category);
        return theme?.querySelector('[data-priority-code]')||category||panel;
      }
      if(id==='pratique-accès')return $('.priority-row [data-open="work"]');
      if(id==='pratique'){
        const code=active()[0]||later()[0]||reference.competencies[0]?.id;
        if(!code)return $('.priority-empty');
        const example=!active().includes(code);
        openDialog('work',code,(example?'<p class="tour-example">Exemple de fiche : cette compétence n’est pas ajoutée à tes priorités.</p>':'')+workbench(code),example?'Découvrir l’espace de travail':'Travailler ma priorité');return $('.work-columns');
      }
      if(id==='journal')return $('#entry-form');
      if(['journal-accès','chronologie-accès'].includes(id))return $('.sitebar [data-view="journal"]');
      if(id==='bilan-accès')return $('[data-open="bilan"]');
      if(id==='bilan'){bilan();return $('#bilan-create');}
      if(id==='chronologie')return $('#journal-results');
    },
  });
})();
