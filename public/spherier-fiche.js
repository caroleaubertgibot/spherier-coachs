// Inline note layout. The shared note store owns persistence.
(() => {
  let scheduled = false;

  function update() {
    scheduled = false;
    const panel = document.getElementById('panneau');
    const note = document.getElementById('note-bloc');
    const evaluation = panel?.classList.contains('evaluation-preview');
    panel?.classList.toggle('fiche-preview',Boolean(note) && !evaluation);
    if (evaluation) return;
    if (!note || note.dataset.ficheReady) return;
    note.dataset.ficheReady = 'true';
    const body = document.getElementById('panneau-corps');
    const header = document.getElementById('panneau-tete');
    const overview = document.createElement('div');
    overview.id = 'fiche-contenu';
    [...body.childNodes].filter(node => node !== note).forEach(node => overview.append(node));
    // Dans le parcours de correction, placer le choix avant les marqueurs, y compris au clavier.
    if (retourApresFiche?.reponses) {
      const markers = overview.querySelector('.repere-observable');
      if (markers) markers.parentElement.append(markers);
    }
    body.replaceChildren(overview,note);
    note.setAttribute('aria-labelledby','fiche-note-label');
    note.classList.add('ouverte');
    document.getElementById('note-entete').setAttribute('aria-expanded','true');

    const text = document.getElementById('note-champ');
    const description = document.createElement('div');
    description.innerHTML = '<label for="note-champ" id="fiche-note-label" class="fiche-note-label">Ma note</label><p id="fiche-note-aide" class="fiche-note-aide">Tes observations et tes pistes à essayer, à retrouver et compléter au fil du temps.</p>';
    text.before(description);
    text.removeAttribute('aria-label');
    text.setAttribute('aria-describedby','fiche-note-aide');
    // À fort zoom le panneau entier défile. Le navigateur peut se limiter à
    // afficher le curseur, en laissant le début du champ hors de la zone visible.
    function cadrerNote() {
      if (panel.scrollHeight <= panel.clientHeight || document.activeElement !== text) return;
      const rect = text.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const haut = Math.max(bounds.top, 0), bas = Math.min(bounds.bottom, innerHeight);
      if (rect.height <= bas - haut && (rect.top < haut || rect.bottom > bas)) {
        panel.scrollTop += rect.top - haut - (bas - haut - rect.height) / 2;
      }
    }
    text.addEventListener('focus', cadrerNote);
    // Le navigateur peut encore déplacer le panneau après le focus. Recentrer
    // uniquement si l'on écrit dans un champ tronqué, jamais au simple défilement.
    text.addEventListener('input', cadrerNote);
    text.placeholder = 'Qu’as-tu observé dans ta pratique ? Que souhaites-tu essayer ?';
    const status = document.getElementById('note-etat');
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    if (!status.textContent.trim()) status.textContent = 'Enregistrement automatique';
    // On narrow screens this scrolls to the already visible note, without changing views.
    const access = document.createElement('button');
    access.type = 'button';
    access.className = 'fiche-note-acces';
    access.textContent = text.value.trim() ? 'Voir ma note ↓' : 'Écrire ma note ↓';
    access.addEventListener('click',() => text.focus());
    header.append(access);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }
  const originalCard=ouvrirCompetence;
  ouvrirCompetence=(code,dimension,conserverDefilement=false)=>{
    originalCard(code,dimension,conserverDefilement);
    update();
    // Le corps et, en mode paysage, le panneau ont chacun leur défilement.
    // Une correction sur place garde la position. Une nouvelle fiche part en haut.
    if (!conserverDefilement) elPanneau.scrollTop = 0;
  };
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
  schedule();
})();

// L'index ne possède aucune copie persistante des réponses. La fiche et sa file de
// sauvegarde restent communes à la carte, à la synthèse et à ce parcours.
function ouvrirMesReponses(retour = {}) {
  retourDashboard = false;
  retourApresFiche = null;
  themeAffiche = null;
  situer = null;
  competenceAffichee = null;
  configurerPleinEcran(false);
  elPanneau.classList.remove('fiche-preview');
  elPanneau.scrollTop = 0;
  document.body.dataset.panneau = 'reponses';
  elPanneauTete.innerHTML = '<h2 class="panneau-titre" id="panneau-titre" tabindex="-1">Mes réponses</h2>';
  ecrireCorps(`
    <div class="reponses-recherche">
      <input type="search" id="reponses-query" aria-label="Rechercher une compétence ou une thématique"
        placeholder="Compétence ou thématique" autocomplete="off" enterkeyhint="search">
      <div class="reponses-options">
        <span id="reponses-total" role="status"></span>
        <label><input id="reponses-notes" type="checkbox"> Avec une note</label>
      </div>
    </div>
    <div id="reponses-liste"></div>`);
  const champ = document.getElementById('reponses-query');
  const notes = document.getElementById('reponses-notes');
  const liste = document.getElementById('reponses-liste');
  const ouverts = new Set(retour.ouverts);
  champ.value = retour.texte || '';
  notes.checked = !!retour.notes;
  const reponses = ordreDeLecture(etat.referentiel.competencies)
    .map(c => ({
      c, mots: normaliserRecherche(c.name + ' ' + origineDe(c.id) + ' ' + c.id),
      avecNote: !!(sauvegardesNotes.get(c.id)?.pendingText ?? texteNote(c.id)).trim()
    }));

  function ligne({c, avecNote}, contexte = false) {
    const niveau = estEvaluee(c.id) ? etat.referentiel.scale[brouillon.levels[c.id]]
      : (estPassee(c.id) ? 'Passée' : 'Non évaluée');
    return `<button type="button" class="reponse-fiche" data-reponse="${echapper(c.id)}">
      ${contexte ? `<span class="reponse-origine">${echapper(themeParId(c.theme)?.name || '')}</span>` : ''}
      <strong>${echapper(c.name)}</strong>
      <span class="reponse-choix">${echapper(niveau)} ${avecNote ? '<span class="marque-note">Note</span>' : ''}</span>
      <span class="reponse-modifier">${estEvaluee(c.id) ? 'Modifier' : 'Évaluer'} <span aria-hidden="true">›</span></span>
    </button>`;
  }

  function filtrer() {
    const mot = normaliserRecherche(champ.value);
    const termes = mot.split(/\s+/);
    const resultats = reponses.filter(({avecNote, mots}) => (!notes.checked || avecNote)
      && termes.every(t => mots.includes(t)));
    const nombre = resultats.filter(({c}) => estEvaluee(c.id)).length;
    document.getElementById('reponses-total').textContent = mot || notes.checked
      ? `${resultats.length} résultat${resultats.length > 1 ? 's' : ''}`
      : `${nombre} réponse${nombre > 1 ? 's' : ''}${nombre < resultats.length ? ' sur ' + resultats.length : ''}`;
    if (!resultats.length) {
      liste.innerHTML = '<p class="reponses-vide">Aucune compétence trouvée. Essaie un autre mot ou change le filtre.</p>';
    } else if (mot || notes.checked) {
      liste.innerHTML = resultats.map(item => ligne(item, true)).join('');
    } else {
      const groupes = new Map();
      for (const item of resultats) {
        const theme = item.c.theme;
        if (!groupes.has(theme)) groupes.set(theme, []);
        groupes.get(theme).push(item);
      }
      let dimension;
      liste.innerHTML = [...groupes].map(([id, items]) => {
        const theme = themeParId(id);
        const titre = theme?.dimension && dimension !== theme.dimension
          ? `<h3>${echapper(theme.dimension)}</h3>` : '';
        dimension = theme?.dimension;
        const nb = items.filter(({c}) => estEvaluee(c.id)).length;
        const total = nb === items.length ? nb : nb + '/' + items.length;
        return `${titre}<details data-groupe="${echapper(id)}" ${ouverts.has(id) ? 'open' : ''}>
          <summary>${echapper(theme?.name || id)} <span>(${total})</span></summary>
          ${items.map(item => ligne(item)).join('')}
        </details>`;
      }).join('');
    }
    elPanneauCorps.scrollTop = 0;
  }
  // Ne remplacer que la liste pour garder le clavier et le curseur pendant la saisie.
  champ.addEventListener('input', filtrer);
  champ.addEventListener('keydown', e => { if (e.key === 'Enter') champ.blur(); });
  notes.addEventListener('change', filtrer);
  liste.addEventListener('toggle', e => {
    const id = e.target.dataset.groupe;
    if (id) e.target.open ? ouverts.add(id) : ouverts.delete(id);
  }, true);
  liste.addEventListener('click', e => {
    const bouton = e.target.closest('[data-reponse]');
    if (!bouton) return;
    const code = bouton.dataset.reponse;
    retourApresFiche = {libelle: 'Mes réponses', reponses: {
      texte: champ.value, notes: notes.checked, ouverts, scroll: elPanneauCorps.scrollTop,
      panneauScroll: elPanneau.scrollTop, code
    }};
    ouvrirCompetence(code, dimensionDe(competenceParCode(code))?.id);
    document.getElementById('panneau-retour-audit').focus({preventScroll:true});
  });
  filtrer();
  afficherPanneau();
  const bouton = retour.code && [...liste.querySelectorAll('[data-reponse]')].find(b => b.dataset.reponse === retour.code);
  (bouton || document.getElementById('panneau-titre')).focus({preventScroll:true});
  elPanneauCorps.scrollTop = retour.scroll || 0;
  elPanneau.scrollTop = retour.panneauScroll || 0;
}
