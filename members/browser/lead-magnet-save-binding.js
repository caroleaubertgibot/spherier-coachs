  // Inserted inside the historical application closure by the package builder.
  let snapshotLeadEnAttente = null;
  let reponsesLead = null, fileReponsesLead = null;
  let etatReponsesLead = 'idle', erreurReponsesLead = '';
  let chaineSignalLead = Promise.resolve(), dernierSignalLead = null;
  function signalerProgressionLead() {
    if (reponsesLeadAEnvoyer()) return;
    const total = etat.referentiel.competencies.length;
    const evaluees = etat.referentiel.competencies.filter(c => (reference.levels[c.id] || 0) > 0).length;
    const details = {progression: total ? evaluees / total : 0, priorites: [...reference.current]};
    const cle = JSON.stringify(details);
    chaineSignalLead = chaineSignalLead.catch(() => {}).then(async () => {
      if (cle !== dernierSignalLead && await signalerProspect('progress', details)) dernierSignalLead = cle;
    });
  }
  function urlEtatLead() {
    const pending = lireBrouillon()?.pending;
    return '/api/state?uuid=' + encodeURIComponent(CLIENT_ID) + (SpherierLegacyAnswers.validPending(pending) ? '&ack=' + encodeURIComponent(pending.id) : '');
  }
  function auditReferenceLead() {
    const audit = etat.snapshot?.blob?.audit || {};
    return {passees: [...(audit.passees || [])], derniere: SpherierCore.clone(audit.derniere || null)};
  }

  function reponsesLeadModifiees() { return estModifie() || passeesDivergent(); }
  function reponsesLeadAEnvoyer() { return reponsesLeadModifiees() || !!snapshotLeadEnAttente; }
  function afficherEtatReponsesLead(phase, erreur = '') {
    etatReponsesLead = phase; erreurReponsesLead = erreur;
    actualiserEtatReponsesLead();
  }
  function actualiserEtatReponsesLead() {
    const textes = {idle: '', saving: 'Enregistrement des réponses…', saved: 'Réponses enregistrées',
      waiting: 'Enregistrement en attente', blocked: 'Enregistrement à vérifier'};
    for (const [cible, id] of [[elHeaderEtat, 'lead-answer-status'], [elPanneauTete, 'lead-answer-panel-status']]) {
      let ligne = document.getElementById(id);
      if (!ligne) {
        ligne = document.createElement('p'); ligne.id = id; ligne.className = 'lead-answer-status';
        const texte = document.createElement('span'); texte.className = 'lead-answer-message';
        texte.setAttribute('role','status'); texte.setAttribute('aria-live','polite');
        const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'lead-answer-retry'; retry.textContent = 'Réessayer';
        retry.addEventListener('click', () => { void enregistrer(); });
        ligne.append(texte, retry); cible.appendChild(ligne);
      }
      ligne.hidden = etatReponsesLead === 'idle';
      const message = textes[etatReponsesLead] + (erreurReponsesLead ? '. ' + erreurReponsesLead : '');
      if (ligne.firstChild.textContent !== message) ligne.firstChild.textContent = message;
      ligne.lastChild.hidden = !['waiting','blocked'].includes(etatReponsesLead);
    }
  }
  function rafraichirPrioritesLead() {
    const scrollTop = elPanneauCorps.scrollTop, focus = document.activeElement;
    const focusDansPanneau = elPanneauCorps.contains(focus);
    const rang = focus?.closest('[data-rang]')?.dataset.rang;
    const attributs = focusDansPanneau ? [...focus.attributes].filter(a => a.name.startsWith('data-')) : [];
    const selecteurFocus = focusDansPanneau && focus.id ? '#' + CSS.escape(focus.id)
      : attributs.length ? (rang ? `[data-rang="${CSS.escape(rang)}"] ` : '')
        + attributs.map(a => `[${CSS.escape(a.name)}="${CSS.escape(a.value)}"]`).join('') : null;
    const ouverts = new Set([...elPanneauCorps.querySelectorAll('[data-ligne-priorite] details[open]')]
      .map(d => d.closest('[data-ligne-priorite]').dataset.lignePriorite));
    const competence = competenceParCode(competenceAffichee?.code);
    const bouton = document.getElementById('btn-maintenant');
    if (competence && bouton) {
      // Reuse the existing labels and rules, while retaining the buttons' handlers
      // and the independent note field, its selection and its pending save.
      const rendu = document.createElement('template');
      rendu.innerHTML = sectionSelections(competence);
      for (const id of ['btn-maintenant', 'btn-plus-tard']) {
        const actuel = document.getElementById(id), prochain = rendu.content.querySelector('#' + id);
        if (!actuel || !prochain) continue;
        actuel.setAttribute('aria-pressed', prochain.getAttribute('aria-pressed'));
        actuel.classList.toggle('active', prochain.classList.contains('active'));
        actuel.disabled = prochain.disabled;
        actuel.innerHTML = prochain.innerHTML;
      }
      const section = bouton.closest('.panneau-section'), raison = section.querySelector('.cible-raison');
      const prochaineRaison = rendu.content.querySelector('.cible-raison');
      if (raison) { if (prochaineRaison) raison.replaceWith(prochaineRaison); else raison.remove(); }
      else if (prochaineRaison) section.insertBefore(prochaineRaison, section.querySelector('#zone-remplacement'));
      const remplacement = section.querySelector('#zone-remplacement');
      if (remplacement) remplacement.replaceChildren();
    }
    const theme = document.getElementById('priorites-theme')?.dataset.themePriorites;
    if (theme) rafraichirSectionPrioritesTheme(theme);
    if (document.getElementById('recap-classement') && !rangPorte) rafraichirClassement();
    if (document.body.dataset.panneau === 'selection-audit') ouvrirSelectionAudit();
    else if (document.body.dataset.panneau === 'mois') ouvrirMois();
    for (const detail of elPanneauCorps.querySelectorAll('[data-ligne-priorite] details')) {
      detail.open = ouverts.has(detail.closest('[data-ligne-priorite]').dataset.lignePriorite);
    }
    if (focusDansPanneau && !focus.isConnected) {
      const cible = selecteurFocus && elPanneauCorps.querySelector(selecteurFocus);
      if (cible && !cible.disabled) cible.focus({preventScroll: true});
      else {
        const titre = document.getElementById('panneau-titre');
        if (titre) { titre.setAttribute('tabindex', '-1'); titre.focus({preventScroll: true}); }
      }
    }
    elPanneauCorps.scrollTop = scrollTop;
  }
  function appliquerReponsesLead(data, intent) {
    const selectionsAvant = SpherierCore.clone({current: brouillon.current, later: brouillon.later, priorites: brouillon.priorites});
    const row = data.snapshot, sel = row?.blob?.selections || {current: [], later: []};
    const remote = {levels: {...data.computed.levels}, current: [...sel.current], later: [...sel.later],
      priorites: SpherierCore.clone(data.priorites || row?.blob?.priorites || {themes: {}, dimensions: {}, classement: []})};
    const reprise = SpherierLegacyDraftCore.recover({
      stored: {...SpherierCore.clone(brouillon), base: intent.base, baseSnapshotId: intent.baseSnapshotId, pending: intent},
      server: remote, snapshotId: row?.id || null, snapshotClientSaveId: row?.blob?.client_save_id || null,
      acknowledgedSaveId: data.acknowledged?.blob?.client_save_id || null,
      serverAudit: data.audit || row?.blob?.audit || {},
    });
    reference = remote; brouillon = reprise.state; etat.snapshot = row;
    etat.computed = {...data.computed, levels: {...brouillon.levels}, themes: calculerOuvertureLocale(brouillon.levels)};
    if (!SpherierCore.equal(selectionsAvant, {current: brouillon.current, later: brouillon.later, priorites: brouillon.priorites})) rafraichirPrioritesLead();
    // Keep the note DOM and caret intact while its independent save is running.
    const code = competenceAffichee?.code || (situer && situer.codes[situer.index]);
    if (code) for (const marche of elPanneauCorps.querySelectorAll('.marche[data-niveau]')) {
      const n = Number(marche.dataset.niveau), niveau = brouillon.levels[code] || 0;
      marche.setAttribute('aria-pressed', String(n === niveau));
      marche.classList.toggle('marche-actuelle', n === niveau);
      marche.classList.toggle('marche-atteinte', n < niveau);
      marche.querySelector('.marche-vous')?.remove();
      if (n === niveau) {
        const texte = document.createElement('span'); texte.className = 'marche-vous'; texte.textContent = 'Ton niveau';
        marche.querySelector('.marche-palier')?.appendChild(texte);
      }
    }
    majDernierPoint(); majBarre(); majAuditInitial(); majBoutonMois(); majAvancements();
    redessinerConstellations();
    if (etat.vue === 'ciel') { rendreCiel(); rendreNiveauxAccueil(); }
  }
  function gestionReponsesLead() {
    return reponsesLead ||= SpherierLegacyAnswers.create({
      clientId: CLIENT_ID, version: etat.referentiel.version,
      capture: () => {
        elaguerCiblesFermees();
        return {base: {...reference, ...auditReferenceLead()}, draft: {...brouillon, priorites: etatPriorites()}, snapshotId: etat.snapshot?.id || null};
      },
      dirty: reponsesLeadModifiees, pending: () => snapshotLeadEnAttente,
      remember: intent => { snapshotLeadEnAttente = intent; enregistrerBrouillon(); },
      apply: appliquerReponsesLead, changed: afficherEtatReponsesLead,
    });
  }
  function sauvegardeReponsesLead() {
    return fileReponsesLead ||= SpherierAnswerSave.create({
      pending: () => reponsesLeadAEnvoyer() && !gestionReponsesLead().blocked(),
      save: () => gestionReponsesLead().save(null, {automatic: true}),
    });
  }
  async function enregistrer(libelleAuto = null) {
    const libelle = elLibelle.value.trim() || (typeof libelleAuto === 'string' ? libelleAuto.trim() : '') || null;
    elBtnEnregistrer.disabled = true;
    try {
      const ok = await gestionReponsesLead().save(libelle);
      if (ok) {
        if (elLibelle.value.trim() === libelle) elLibelle.value = '';
        if (reponsesLeadAEnvoyer()) sauvegardeReponsesLead().request();
        // Keep the historical prospect notification cadence (manual/theme save),
        // rather than emitting an automation event for every answer.
        signalerProgressionLead();
      }
      return ok;
    } finally { elBtnEnregistrer.disabled = false; }
  }
  function initialiserReponsesLead(repris) {
    const p = repris?.pending;
    if (SpherierLegacyAnswers.validPending(p)) snapshotLeadEnAttente = SpherierCore.clone(p);
    const observer = new MutationObserver(actualiserEtatReponsesLead);
    observer.observe(elPanneauTete, {childList: true});
    actualiserEtatReponsesLead();
    window.addEventListener('online', () => sauvegardeReponsesLead().retry());
    window.addEventListener('focus', () => sauvegardeReponsesLead().retry());
    window.addEventListener('beforeunload', event => {
      if (!reponsesLeadAEnvoyer()) return;
      enregistrerBrouillon(); event.preventDefault(); event.returnValue = '';
    });
    if (reponsesLeadAEnvoyer()) sauvegardeReponsesLead().request();
  }
