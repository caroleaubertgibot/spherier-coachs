// Shared controller for priorities chosen from any screen. No member data is seeded here.
const PrioritesUI = (() => {
  let view = 'priorites', pending = null, afterRemoval = false, undo = null, query = '';
  let origin = null, savedScroll = 0, revision = 0, saveTimer = null, saving = false, saveText = '';
  const isOpen = code => estOuverte(competenceParCode(code)?.theme);
  const state = () => SpherierPriorities.read(brouillon,MAX_MAINTENANT,isOpen);
  const change = (action,code,other) => SpherierPriorities.change(brouillon,action,code,other,MAX_MAINTENANT,isOpen);
  const name = code => competenceParCode(code)?.name || code;
  const escape = echapper;
  const button = (action,code,text,extra='') => `<button type="button" data-prio-action="${action}" data-code="${escape(code)}" ${extra}>${text}</button>`;
  const browser=SpherierPriorityBrowser.create({reference:()=>etat.referentiel,selection:state,levels:()=>brouillon.levels,row:(code,index,kind)=>row(code,index,kind==='backlog'?'later':kind==='other'?'catalog':'active'),bindActions:bind,prefix:'assessment-priority'});
  const snapshot = () => SpherierCore.clone({current:brouillon.current,later:brouillon.later,priorites:brouillon.priorites});

  function updateStatus() {
    document.querySelectorAll('[data-priorites-etat]').forEach(node => {
      node.textContent = saveText;
      if (saveText === 'Enregistrement à reprendre.') {
        const retry = document.createElement('button');
        retry.type='button'; retry.textContent='Réessayer'; retry.onclick=save;
        node.append(' ',retry);
      }
    });
  }
  async function save() {
    clearTimeout(saveTimer); saveTimer = null;
    if (saving) return;
    saving = true; saveText='Enregistrement…'; updateStatus();
    let ok = false;
    try {
      let sent;
      do {
        sent = revision;
        ok = await enregistrer(null,'autosave',{silent:true});
      } while (ok && revision !== sent);
      saveText = ok ? 'Priorités enregistrées.' : 'Enregistrement à reprendre.';
    } finally { saving=false; updateStatus(); }
  }
  function apply(next,{removal=false}={}) {
    if (!next) return false;
    if (conflitSnapshot) { ouvrirConflit(); return false; }
    const before = snapshot();
    appliquerChangement(() => Object.assign(brouillon,next));
    undo = removal ? {before,after:snapshot()} : null;
    afterRemoval = removal;
    revision++; saveText='Enregistrement…'; updateStatus();
    clearTimeout(saveTimer); saveTimer=setTimeout(save,500);
    return true;
  }
  function captureReturn() {
    const scroll = elPanneauCorps.scrollTop;
    if (competenceAffichee) {
      const card = {...competenceAffichee}, back = retourApresFiche, dashboard = retourDashboard, theme = themeAffiche;
      return {label:'La compétence',run:()=>{
        retourApresFiche=back; retourDashboard=dashboard;
        ouvrirCompetence(card.code,card.dimension); themeAffiche=theme; elPanneauCorps.scrollTop=scroll;
      }};
    }
    if (document.body.dataset.panneau === 'mois') return {label:'Mon mois',run:()=>afficherDashboard({scroll})};
    if (document.body.dataset.panneau === 'resultat-audit') return {label:'Mon bilan',run:()=>{ouvrirResultatAudit();elPanneauCorps.scrollTop=scroll;}};
    return {label:'Ma synthèse',run:()=>{ouvrirSynthese(false);elPanneauCorps.scrollTop=scroll;}};
  }
  function open(returnTo = captureReturn()) {
    origin=returnTo; view='priorites'; browser.select('active'); pending=null; afterRemoval=false; undo=null; render();
  }
  function enter(action,code,returnTo=captureReturn()) {
    origin=returnTo; view='priorites'; pending=null;
    return act(action,code,true);
  }
  function row(code,index,kind) {
    const s=state(), current=s.current.includes(code), later=s.later.includes(code);
    const mastered=brouillon.levels[code]===3;
    const available=estOuverte(competenceParCode(code)?.theme);
    const controls=kind==='active'
      ? `${button('up',code,'↑',`aria-label="Monter ${escape(name(code))}" ${index===0?'disabled':''}`)}${button('down',code,'↓',`aria-label="Descendre ${escape(name(code))}" ${index===s.current.length-1?'disabled':''}`)}${button('later',code,'Remettre dans le backlog')}${button('remove',code,'Retirer')}`
      : kind==='later' ? `${button('add',code,'Activer comme priorité',available?'':'disabled')}${button('remove',code,'Retirer')}`
      : kind==='theme' ? (current ? `<span class="priorite-repere">Priorité active</span>${button('remove',code,'Retirer des priorités')}`
        : later ? `<span class="priorite-repere">Dans mon backlog de travail</span>${button('remove',code,'Retirer du backlog')}${button('add',code,'Activer comme priorité',available?'':'disabled')}`
        : `${button('later',code,'Ajouter au backlog de travail')}${button('add',code,'Activer comme priorité',available?'':'disabled')}`)
      : current ? button('remove',code,'Retirer des priorités')
      : `${button('add',code,'Activer comme priorité',available?'':'disabled')}${later?'<span class="priorite-repere">Dans mon backlog de travail</span>':button('later',code,'Ajouter au backlog de travail')}`;
    const heading=lierLexique(typoFr(escape(name(code))));
    const detail=ficheRepliee(code).replace('</details>',`${button('fiche',code,'Ouvrir la compétence et ma note')}</details>`);
    return `<li class="priorite-ligne" data-prio-code="${escape(code)}"><div class="priorite-description">${kind==='active'?`<span class="priorite-rang">${index+1}</span>`:''}<div>
      <h4>${heading}</h4><p class="priorite-origine">${escape(origineDe(code))}</p>
      <p class="priorite-niveau">${escape(etat.referentiel.scale[brouillon.levels[code]] || 'Non évaluée')}${current?' · Priorité active':''}</p>
      ${mastered&&current?'<p class="priorite-maitrisee">Tu la déclares maîtrisée. Tu peux la retirer ou continuer à la travailler.</p>':''}
      ${!available?'<p class="priorite-niveau">Thématique encore fermée. Tu peux ajouter cette compétence au backlog de travail.</p>':''}
      </div></div><div class="priorite-actions">${controls}</div>${detail}</li>`;
  }
  function replacement() {
    return `<section class="priorites-choix" aria-labelledby="remplacement-titre"><h3 id="remplacement-titre" tabindex="-1">Quelle priorité remplacer ?</h3>
      <p>Tu as déjà trois priorités actives. La compétence remplacée rejoindra ton backlog de travail.</p><p class="priorite-entrante">Nouvelle priorité : ${escape(name(pending))}</p>
      <div class="priorites-remplacements">${state().current.map(code=>button('replace',code,escape(name(code)))).join('')}</div>
      <div class="priorite-actions">${button('defer-new',pending,'Ajouter au backlog de travail')}${button('cancel','','Annuler')}</div></section>`;
  }
  function removalChoice() {
    const count=state().current.length;
    return `<section class="priorites-choix" aria-labelledby="retrait-titre"><h3 id="retrait-titre" tabindex="-1">Une place est disponible</h3>
      <p>Tu peux choisir une autre compétence ou poursuivre avec ${count?'tes priorités restantes':'aucune priorité pour le moment'}.</p>
      <div class="priorite-actions">${button('choose','','Choisir une autre compétence')}${button('keep','',count?'Continuer avec mes priorités restantes':'Continuer sans priorité')}${undo?button('undo','','Annuler le retrait'):''}</div></section>`;
  }
  function content() {
    return `${pending?replacement():afterRemoval?removalChoice():''}${browser.html()}`;
  }
  function render({focus=true,scroll=0}={}) {
    if (undo&&!SpherierCore.equal(undo.after,snapshot())) {undo=null;afterRemoval=false;}
    preparerEcranAudit(undefined,{plein:true});
    reinitialiserLexiqueRendu();
    elPanneauTete.innerHTML=`<button type="button" class="panneau-retour" data-prio-action="back">← ${escape(view==='catalog'?'Mes priorités':origin?.label || 'Ma synthèse')}</button><h2 id="panneau-titre" class="panneau-titre">Organiser mes priorités</h2><p id="priorites-etat" data-priorites-etat role="status"></p>`;
    ecrireCorps(content()); elPanneau.classList.add('priorites-preview');
    afficherPanneau();document.body.dataset.panneau='priorites';bind(elPanneau);updateStatus();elPanneauCorps.scrollTop=scroll;
    if (focus) {
      const target=document.getElementById(pending?'remplacement-titre':afterRemoval?'retrait-titre':'panneau-titre');
      target.tabIndex=-1;target.focus({preventScroll:true});
    }
    browser.bind(elPanneau);
  }
  function act(action,code,fromOutside=false) {
    if (conflitSnapshot) {ouvrirConflit();return;}
    if (['add','replace'].includes(action) && !estOuverte(competenceParCode(action==='replace'?pending:code)?.theme)) return;
    if (['add','later','remove','up','down','fiche'].includes(action) && !competenceParCode(code)) return;
    let next, removal=false;
    if (action==='add') {
      if (state().current.length>=MAX_MAINTENANT&&!state().current.includes(code)) {pending=code;afterRemoval=false;render();return;}
      next=change('add',code);
    } else if (action==='replace'||action==='defer-new') {
      if (!pending) return;
      next=change(action==='replace'?'replace':'later',pending,code);pending=null;
    } else if (action==='remove'||action==='later') {
      removal=state().current.includes(code);next=change(action,code);
    } else if (action==='up'||action==='down') {
      const scroll=elPanneauCorps.scrollTop;
      if (!apply(change('move',code,action==='up'?-1:1))) return;
      render({focus:false,scroll});
      const moved=elPanneau.querySelector(`[data-prio-action="${action}"][data-code="${CSS.escape(code)}"]`);
      (moved?.disabled?elPanneau.querySelector(`[data-prio-code="${CSS.escape(code)}"] button:not(:disabled)`):moved)?.focus({preventScroll:true});return;
    } else if (action==='undo') {
      if (undo&&SpherierCore.equal(undo.after,snapshot())) next=undo.before;
    } else if (action==='choose') {browser.select('other');afterRemoval=false;pending=null;render();return;
    } else if (action==='back'&&view==='catalog') {view='priorites';render();return;
    } else if (['keep','cancel','back'].includes(action)) {
      pending=null;afterRemoval=false;undo=null;origin?.run();return;
    } else if (action==='fiche') {
      savedScroll=elPanneauCorps.scrollTop;
      retourApresFiche={priorites:true,libelle:'Mes priorités'};
      const c=competenceParCode(code);ouvrirCompetence(code,dimensionDe(c).id);return;
    }
    if (next&&!apply(next,{removal})) return;
    if (fromOutside&&!removal) {origin?.run();return;}
    view='priorites';render();
  }
  function bind(container,returnTo=null) {
    container.querySelectorAll('[data-prio-action]').forEach(btn=>btn.onclick=()=>{
      if (returnTo) enter(btn.dataset.prioAction,btn.dataset.code,returnTo);
      else act(btn.dataset.prioAction,btn.dataset.code);
    });
    container.querySelectorAll('[data-ouvrir-priorites]').forEach(btn=>btn.onclick=()=>open(returnTo || captureReturn()));
  }
  function section(codes,id='priorites-theme') {
    const s=state();
    const candidates=codes.filter(code=>brouillon.levels[code]>0&&(brouillon.levels[code]<3||s.current.includes(code)||s.later.includes(code)))
      .sort((a,b)=>brouillon.levels[a]-brouillon.levels[b]);
    return `<section class="priorites-theme" id="${escape(id)}" aria-labelledby="${escape(id)}-titre"><div class="priorites-section-tete"><h3 id="${escape(id)}-titre" tabindex="-1">Choisis les compétences que tu veux prioriser dans ta pratique</h3><button type="button" data-ouvrir-priorites>Mes priorités · ${s.current.length}/${MAX_MAINTENANT}</button></div><p class="priorites-aide">Ajoute à ton backlog de travail les compétences qui comptent pour toi. Tu les retrouveras dans « Mon suivi » pour choisir jusqu’à trois priorités actives, toutes thématiques confondues.</p>${candidates.length?`<ul class="priorites-liste">${candidates.map((c,i)=>row(c,i,'theme')).join('')}</ul>`:'<p class="priorites-vide">Aucune compétence à travailler parmi tes réponses actuelles. Tu peux poursuivre ton évaluation.</p>'}<p data-priorites-etat role="status"></p></section>`;
  }
  return {open,enter,section,bind,save,updateStatus,state,resume:()=>render({scroll:savedScroll})};
})();
