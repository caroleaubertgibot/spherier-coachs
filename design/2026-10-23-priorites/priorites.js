// Isolated interaction proposal. Only the local demo server receives writes.
(() => {
  const originalResult = ouvrirResultatTheme;
  const originalBody = ecrireCorps;
  const originalBanner = bandeau;
  let ready = false, view = 'priorites', themeOptions;
  let pending = null, afterRemoval = false, undo = null, query = '';
  let saving = false, saveAgain = false, saveText = '', saveTimer;
  const state = () => PrioritesPreview.read(brouillon);
  const name = code => competenceParCode(code)?.name || code;
  const escape = echapper;
  const attribute = code => escape(code);
  const button = (action, code, text, extra='') => `<button type="button" data-prio-action="${action}" data-code="${attribute(code)}" ${extra}>${text}</button>`;

  ecrireCorps = html => { elPanneau.classList.remove('priorites-preview'); originalBody(html); };
  bandeau = (...args) => { if (!saving) originalBanner(...args); };

  function apply(next, {removal=false}={}) {
    if (!next) return;
    const before = state();
    Object.assign(brouillon, next);
    // The existing API can store the active ranking and a separate waiting list.
    brouillon.priorites = {themes:{}, dimensions:{}, classement:[...next.current], initialized:true};
    undo = removal ? before : null;
    afterRemoval = removal;
    appliquerChangement(() => {});
    saveText = 'Enregistrement…';
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 350);
  }
  async function save() {
    if (saving) { saveAgain = true; return; }
    saving = true; updateStatus();
    const ok = await enregistrer();
    saving = false;
    if (saveAgain) { saveAgain = false; return save(); }
    saveText = ok ? 'Priorités enregistrées dans cet essai.' : 'Enregistrement à reprendre.';
    updateStatus();
  }
  function updateStatus() {
    const node = document.getElementById('priorites-etat');
    if (node) {
      node.textContent = saveText;
      if (saveText === 'Enregistrement à reprendre.') {
        const retry = document.createElement('button');
        retry.type = 'button'; retry.textContent = 'Réessayer'; retry.onclick = save;
        node.append(' ',retry);
      }
    }
  }
  // Every selection gesture in the old UI uses the same choices during this trial.
  deriverSelectionsLocales = () => {};
  recomposerClassement = () => {};
  basculerMaintenant = code => { if (state().current.includes(code)) act('remove',code); else act('add',code); };
  basculerPlusTard = code => act(state().later.includes(code) ? 'remove' : 'later',code);
  retirerDuClassement = code => act('remove',code);
  remplacerMaintenant = (oldCode,newCode) => { apply(PrioritesPreview.change(state(),'replace',newCode,oldCode)); render(); };
  ouvrirRecapDimension = () => open();
  // The existing month view is deferred. Its priority entry leads to this trial.
  document.getElementById('btn-mois').addEventListener('click',event => {
    event.stopImmediatePropagation(); open();
  },true);

  function row(code, index, kind) {
    const current = state().current.includes(code), later = state().later.includes(code);
    const mastered = brouillon.levels[code] === 3;
    const controls = kind === 'active'
      ? `${button('up',code,'↑',`aria-label="Monter ${escape(name(code))}" ${index === 0 ? 'disabled' : ''}`)}${button('down',code,'↓',`aria-label="Descendre ${escape(name(code))}" ${index === state().current.length - 1 ? 'disabled' : ''}`)}${button('later',code,'Pour plus tard')}${button('remove',code,'Retirer')}`
      : kind === 'later' ? `${button('add',code,'Activer cette priorité')}${button('remove',code,'Retirer')}`
      : current ? `${button('remove',code,'Retirer des priorités')}`
      : `${button('add',code,'Choisir comme priorité')}${later ? '<span class="priorite-repere">Gardée pour plus tard</span>' : button('later',code,'Garder pour plus tard')}`;
    return `<li class="priorite-ligne" data-prio-code="${attribute(code)}">
      <div class="priorite-description">${kind === 'active' ? `<span class="priorite-rang">${index + 1}</span>` : ''}<div>
        <h4>${escape(name(code))}</h4><p class="priorite-origine">${escape(origineDe(code))}</p>
        <p class="priorite-niveau">${escape(etat.referentiel.scale[brouillon.levels[code]] || 'Non évaluée')}${current ? ' · Priorité active' : ''}</p>
        ${mastered && current ? '<p class="priorite-maitrisee">Tu la déclares maîtrisée. Tu peux la retirer ou continuer à la travailler.</p>' : ''}
      </div></div>
      <div class="priorite-actions">${controls}</div>
      ${ficheRepliee(code)}
    </li>`;
  }

  function replacement() {
    return `<section class="priorites-choix" aria-labelledby="remplacement-titre">
      <h3 id="remplacement-titre" tabindex="-1">Quelle priorité remplacer ?</h3>
      <p>Tu as déjà trois priorités actives. La compétence remplacée sera gardée pour plus tard.</p>
      <p class="priorite-entrante">Nouvelle priorité : ${escape(name(pending))}</p>
      <div class="priorites-remplacements">${state().current.map(code => button('replace',code,escape(name(code)))).join('')}</div>
      <div class="priorite-actions">${button('defer-new',pending,'Garder la nouvelle pour plus tard')}${button('cancel','','Annuler')}</div>
    </section>`;
  }
  function removalChoice() {
    const count = state().current.length;
    return `<section class="priorites-choix" aria-labelledby="retrait-titre">
      <h3 id="retrait-titre" tabindex="-1">Une place est disponible</h3>
      <p>Tu peux choisir une autre compétence ou poursuivre avec ${count ? 'tes priorités restantes' : 'aucune priorité pour le moment'}.</p>
      <div class="priorite-actions">${button('choose','','Choisir une autre compétence')}${button('keep','',count ? 'Continuer avec mes priorités restantes' : 'Continuer sans priorité')}${undo ? button('undo','','Annuler le retrait') : ''}</div>
    </section>`;
  }
  function catalog() {
    const needle = query.toLocaleLowerCase('fr').normalize('NFD').replace(/\p{Diacritic}/gu,'');
    const choices = etat.referentiel.competencies.filter(c => !state().current.includes(c.id) && (c.name+' '+origineDe(c.id)).toLocaleLowerCase('fr').normalize('NFD').replace(/\p{Diacritic}/gu,'').includes(needle));
    choices.sort((a,b) => Number(state().later.includes(b.id)) - Number(state().later.includes(a.id)) || Number(brouillon.levels[b.id] > 0 && brouillon.levels[b.id] < 3) - Number(brouillon.levels[a.id] > 0 && brouillon.levels[a.id] < 3));
    return `<p class="priorites-aide">Tes compétences gardées pour plus tard apparaissent d’abord, puis celles que tu as évaluées comme étant à travailler.</p>
      <label class="priorites-recherche">Rechercher une compétence<input id="priorites-recherche" type="search" placeholder="Un mot ou une thématique…" value="${escape(query)}"></label>
      <p id="priorites-resultats" role="status">${choices.length} compétences disponibles</p>
      <ul class="priorites-liste">${choices.map((c,i)=>row(c.id,i,'catalog')).join('')}</ul>`;
  }
  function content() {
    const s = state();
    return `${pending ? replacement() : afterRemoval ? removalChoice() : ''}
      ${view === 'catalog' ? catalog() : `<section aria-labelledby="priorites-actives"><div class="priorites-section-tete"><h3 id="priorites-actives">Mes priorités actives <span>${s.current.length} / 3</span></h3>${button('choose','','Choisir une compétence')}</div>
        <p class="priorites-aide">Ce sont les compétences que tu choisis de travailler maintenant. Tu peux en garder moins de trois.</p>
        ${s.current.length ? `<ol class="priorites-liste">${s.current.map((code,i)=>row(code,i,'active')).join('')}</ol>` : '<p class="priorites-vide">Aucune priorité active pour le moment.</p>'}</section>
        <section class="priorites-attente" aria-labelledby="priorites-attente"><h3 id="priorites-attente">Pour plus tard <span>${s.later.length}</span></h3>
          <p class="priorites-aide">Ces compétences restent disponibles. Tu choisis quand les activer.</p>
          ${s.later.length ? `<ul class="priorites-liste">${s.later.map((code,i)=>row(code,i,'later')).join('')}</ul>` : '<p class="priorites-vide">Aucune compétence gardée pour plus tard.</p>'}</section>`}
      `;
  }
  function render(focus, scroll) {
    if (view === 'theme') { renderTheme(); return; }
    preparerEcranAudit('#2d3a2e',{plein:true});
    elPanneauTete.innerHTML = `<button type="button" class="panneau-retour" data-prio-action="back">← ${view === 'catalog' ? 'Mes priorités' : 'Bilan de la thématique'}</button><h2 id="panneau-titre" class="panneau-titre">${view === 'catalog' ? 'Choisir une compétence' : 'Mes priorités'}</h2><p id="priorites-etat" role="status">${saveText}</p>`;
    ecrireCorps(content());
    elPanneau.classList.add('priorites-preview');
    document.body.dataset.panneau = 'priorites';
    if (elVoile.hidden) afficherPanneau();
    bind(); updateStatus();
    elPanneauCorps.scrollTop = scroll ?? 0;
    const target = document.getElementById(pending ? 'remplacement-titre' : afterRemoval ? 'retrait-titre' : focus || 'panneau-titre');
    if (target && focus !== false) {
      if (target.tagName !== 'INPUT') target.tabIndex = -1;
      requestAnimationFrame(() => target.focus({preventScroll:true}));
    }
  }
  function open() { view = 'priorites'; pending = null; render(); }
  function act(action,code) {
    const scroll = elPanneauCorps.scrollTop;
    if (action === 'add') {
      if (state().current.length === 3) { pending = code; afterRemoval = false; if (view === 'theme') view = 'priorites'; render(); return; }
      apply(PrioritesPreview.change(state(),'add',code));
      if (view === 'catalog') view = 'priorites';
    } else if (action === 'replace') {
      apply(PrioritesPreview.change(state(),'replace',pending,code)); pending = null; view = 'priorites';
    } else if (action === 'defer-new') {
      apply(PrioritesPreview.change(state(),'later',pending)); pending = null; view = 'priorites';
    } else if (action === 'remove' || action === 'later') {
      const wasActive = state().current.includes(code);
      apply(PrioritesPreview.change(state(),action,code),{removal:wasActive});
      if (wasActive) view = 'priorites';
    } else if (action === 'up' || action === 'down') {
      apply(PrioritesPreview.change(state(),'move',code,action === 'up' ? -1 : 1));
      render(false,scroll);
      const buttons = elPanneau.querySelectorAll(`[data-prio-code="${CSS.escape(code)}"] button:not(:disabled)`);
      const moved = elPanneau.querySelector(`[data-prio-action="${action}"][data-code="${CSS.escape(code)}"]`);
      (moved?.disabled ? buttons[0] : moved)?.focus({preventScroll:true}); return;
    } else if (action === 'undo') {
      if (undo) apply(undo); afterRemoval = false;
    } else if (action === 'choose') {
      view = 'catalog'; afterRemoval = false; pending = null; query = '';
    } else if (action === 'keep' || action === 'cancel') {
      pending = null; afterRemoval = false;
    } else if (action === 'back') {
      if (view === 'catalog') { view = 'priorites'; afterRemoval = false; }
      else { view = 'theme'; renderTheme(); return; }
    }
    render();
  }
  function bind() {
    elPanneau.querySelectorAll('[data-prio-action]').forEach(btn=>btn.onclick=()=>act(btn.dataset.prioAction,btn.dataset.code));
    document.getElementById('priorites-recherche')?.addEventListener('input',event=>{
      query = event.target.value; render('priorites-recherche');
    });
  }
  function themeSection() {
    const codes = codesDeTheme(themeOptions.themeId).filter(code => brouillon.levels[code] > 0 && (brouillon.levels[code] < 3 || state().current.includes(code)));
    return `<section class="priorites-theme" id="priorites-theme"><div class="priorites-section-tete"><h3>Choisir ce que je travaille</h3><button type="button" id="priorites-toutes">Mes priorités · ${state().current.length}/3</button></div>
      <p class="priorites-aide">Ces choix rejoignent directement tes priorités actives, toutes thématiques confondues.</p>
      ${codes.length ? `<ul class="priorites-liste">${codes.map((code,i)=>row(code,i,'catalog')).join('')}</ul>` : '<p>Aucune compétence à travailler dans cette thématique pour le moment.</p>'}
      <p id="priorites-etat" role="status">${saveText}</p></section>`;
  }
  function renderTheme() {
    if (!themeOptions) {
      const c = competenceParCode('FON-01-01');
      themeOptions = {dimensionId:dimensionDe(c).id,themeId:c.theme};
    }
    view = 'theme'; originalResult(themeOptions);
    const old = document.getElementById('priorites-theme');
    elPanneauCorps.querySelectorAll('.audit-bilan-section').forEach(section=>{
      if (section.querySelector('.audit-bilan-label')?.textContent.trim() === 'À travailler') section.remove();
    });
    old.outerHTML = themeSection();
    elPanneau.classList.add('priorites-preview');
    bind(); document.getElementById('priorites-toutes').onclick = open;
  }
  ouvrirResultatTheme = options => { themeOptions=options; renderTheme(); };
  window.addEventListener('message',event=>{
    if (event.source !== parent || event.origin !== location.origin || !ready) return;
    const sample=event.data?.previewPriorites;
    if (sample === 'bilan') { renderTheme(); return; }
    if (!['vide','une','trois'].includes(sample)) return;
    const all = ['COM-02-01','COM-03-01','FON-01-03'];
    apply({current:sample === 'trois' ? all : sample === 'une' ? all.slice(0,1) : [],later:['COM-01-01','FON-02-01']});
    open();
  });
  const observer = new MutationObserver(()=>{
    if (ready || !etat.referentiel || !document.querySelector('.ciel-dimension[data-ouvrir="COM"]')) return;
    ready = true; observer.disconnect();
    if (etat.snapshot?.libelle === 'Point d’essai') {
      Object.assign(brouillon.levels,{'FON-01-01':2,'FON-01-02':2,'FON-01-03':3,'FON-01-04':1,'COM-01-01':2,'FON-02-01':1});
      brouillon.later = ['COM-01-01','FON-02-01'];
    }
    open();
  });
  observer.observe(document.body,{childList:true,subtree:true});
})();
