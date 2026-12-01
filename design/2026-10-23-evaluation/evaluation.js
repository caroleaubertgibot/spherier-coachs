// Local, reviewable layer over the existing evaluation. No production writes.
(() => {
  const renderOriginal = rendreMeSituer;
  const writeOriginal = ecrireCorps;
  let currentCode = null;
  let opened = false;
  const manualNext = true; // Tom chose an explicit Next action after selecting a response.

  ecrireCorps = function(html) {
    currentCode = null;
    elPanneau.classList.remove('evaluation-preview');
    writeOriginal(html);
  };

  function noteFor(competence) {
    const host = document.createElement('aside');
    host.className = 'evaluation-note';
    host.innerHTML = blocNote(competence);
    const note = host.querySelector('#note-bloc');
    note.classList.add('ouverte');
    note.dataset.ficheReady = 'true';
    note.setAttribute('aria-labelledby','fiche-note-label');
    note.querySelector('#note-entete').setAttribute('aria-expanded','true');
    const text = note.querySelector('#note-champ');
    const intro = document.createElement('div');
    intro.innerHTML = '<label for="note-champ" id="fiche-note-label" class="fiche-note-label">Ma note</label><p id="fiche-note-aide" class="fiche-note-aide">Tes observations et tes pistes à essayer. Tu retrouveras cette note dans la fiche de la compétence.</p>';
    text.before(intro);
    text.removeAttribute('aria-label');
    text.setAttribute('aria-describedby','fiche-note-aide');
    text.placeholder = 'Une situation vécue, un progrès, une piste à essayer…';
    const status = note.querySelector('#note-etat');
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    note.querySelector('#note-btn').hidden = true;
    return host;
  }

  rendreMeSituer = function() {
    renderOriginal();
    if (!situer || situer.index >= situer.codes.length || !elPanneauCorps.querySelector('.situer-nom')) return;
    const code = situer.codes[situer.index];
    const competence = competenceParCode(code);
    if (!competence) return;
    currentCode = code;
    elPanneau.classList.remove('fiche-preview');
    elPanneau.classList.add('evaluation-preview');
    const originalLayout = elPanneauCorps.querySelector('.situer-layout');
    const content = originalLayout.querySelector('.situer');
    content.className = 'evaluation-content';
    originalLayout.className = 'evaluation-layout';
    const map = originalLayout.querySelector('aside');
    const mapDetails = document.createElement('details');
    mapDetails.className = 'evaluation-map';
    mapDetails.innerHTML = '<summary>Voir mon avancement dans le Sphérier</summary>';
    const miniature = map.querySelector('.audit-mini-carte');
    miniature.querySelector('#audit-mini-ouvrir')?.remove();
    mapDetails.append(miniature);
    map.replaceWith(noteFor(competence));
    elPanneauCorps.querySelector('#audit-carte-overlay')?.remove();
    content.append(mapDetails);

    const difficulty = document.createElement('p');
    difficulty.className = 'evaluation-difficulte';
    difficulty.innerHTML = pastilleDifficulte(competence);
    content.prepend(difficulty);
    content.querySelector('.situer-chapitre')?.remove();
    const counter = elPanneauTete.querySelector('.situer-compte');
    if (counter) counter.textContent = `Compétence ${situer.index + 1} sur ${situer.codes.length}`;
    elPanneauTete.querySelector('.tinder-reste')?.remove();
    const title = content.querySelector('#panneau-titre');
    title.tabIndex = -1;
    const noteLink = document.createElement('button');
    noteLink.type = 'button'; noteLink.className = 'evaluation-note-link';
    noteLink.textContent = 'Écrire ma note ↓';
    noteLink.onclick = () => document.getElementById('note-champ').focus();
    difficulty.append(' ',noteLink);
    const markers = content.querySelector('.marche-enonce');
    if (markers) {
      const existingBlock = markers.closest('.repere-observable');
      const markerLabel = existingBlock || markers.previousElementSibling;
      const details = document.createElement('details');
      details.className = 'evaluation-markers';
      details.open = matchMedia('(min-width:901px)').matches;
      const summary = document.createElement('summary');
      summary.textContent = 'Les marqueurs observables';
      const firstMarker = markers.querySelector('li,p')?.textContent || markers.textContent;
      const excerpt = document.createElement('p');
      excerpt.className = 'evaluation-marker-preview';
      const sample = firstMarker.trim();
      excerpt.textContent = sample.length > 200 ? sample.slice(0,200).replace(/\s+\S*$/, '') + '…' : sample;
      markerLabel.replaceWith(details);
      details.append(summary,markers);
      details.after(excerpt);
    }
    const answers = content.querySelector('.escalier') || elPanneau.querySelector('#situer-reponses');
    answers.id = 'situer-reponses';
    answers.setAttribute('role','group');
    answers.setAttribute('aria-labelledby','evaluation-answer-label');
    // Existing button listeners stay attached when the group moves into the fixed footer.
    elPanneauPied.prepend(answers);
    const answerLabel = document.createElement('p');
    answerLabel.className = 'evaluation-answer-label'; answerLabel.id = 'evaluation-answer-label';
    answerLabel.textContent = 'Où tu en es';
    elPanneauPied.prepend(answerLabel);
    content.querySelector('.panneau-label')?.remove();
    content.querySelector('.escalier-note')?.remove();
    content.querySelector('#situer-passer-lien')?.remove();
    const navigation = document.getElementById('situer-passer');
    navigation.textContent = (brouillon.levels[code] || 0) > 0 ? 'Suivante →' : 'Passer pour l’instant →';
    const hint = document.getElementById('situer-astuce');
    hint.setAttribute('role','status');
    hint.textContent = (brouillon.levels[code] || 0) > 0 ? 'Tu peux ajuster ta réponse.' : 'Choisis la réponse qui décrit ta pratique.';
    if (manualNext) wireManualAnswers(answers, code);
    brancherNoteFiable(competence);
    // Newly displayed question has a focus target; notes are never focused automatically.
    requestAnimationFrame(() => { if (currentCode === code) title.focus({preventScroll:true}); });
  };

  function wireManualAnswers(answers, code) {
    [...answers.querySelectorAll('[data-niveau]')].forEach(old => {
      const button = old.cloneNode(true);
      old.replaceWith(button);
      button.addEventListener('click', () => {
        if (situer.enAttente || currentCode !== code) return;
        const n = Number(button.dataset.niveau);
        definirNiveau(code, n);
        if ((brouillon.levels[code] || 0) > 0) retirerDesPassees(code);
        const level = brouillon.levels[code] || 0;
        answers.querySelectorAll('[data-niveau]').forEach(item => {
          const selected = Number(item.dataset.niveau) === level;
          item.setAttribute('aria-pressed',String(selected));
          item.classList.toggle('marche-actuelle',selected);
          item.classList.toggle('marche-atteinte',Number(item.dataset.niveau) < level);
        });
        document.getElementById('situer-passer').textContent = level ? 'Suivante →' : 'Passer pour l’instant →';
        document.getElementById('situer-astuce').textContent = level ? 'Réponse retenue. Tu peux compléter ta note.' : 'Réponse retirée. Tu peux choisir à nouveau.';
      });
    });
  }

  // The original shortcuts looked only inside the scrolling body.
  document.addEventListener('keydown', event => {
    if (!elPanneau.classList.contains('evaluation-preview') || document.getElementById('theme-menu-button')?.getAttribute('aria-expanded') === 'true') return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    if (['1','2','3'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      document.querySelector(`#situer-reponses [data-niveau="${event.key}"]`)?.click();
    }
  },true);

  function start(example='COM-02-01') {
    const first = example === 'longue'
      ? [...etat.referentiel.competencies].sort((a,b)=>(b.markers || '').length-(a.markers || '').length)[0]
      : competenceParCode('COM-02-01');
    const dimension = dimensionDe(first);
    evaluerTheme(dimension.id,first.theme,'theme',{depart:codesDeTheme(first.theme).indexOf(first.id)});
  }
  window.addEventListener('message',event=>{
    if (event.source !== parent || event.origin !== location.origin || !opened) return;
    if (['COM-02-01','longue'].includes(event.data?.previewEvaluation)) start(event.data.previewEvaluation);
  });
  const observer = new MutationObserver(()=>{
    if (opened || !etat.referentiel || !document.querySelector('.ciel-dimension[data-ouvrir="COM"]')) return;
    opened=true; observer.disconnect(); start();
  });
  if (new URLSearchParams(location.search).get('atelier') === 'evaluation') {
    observer.observe(document.body,{childList:true,subtree:true});
  }
})();
