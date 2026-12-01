// Local presentation experiment. Existing note listeners and the demo-only API are retained.
(() => {
  let opened = false;
  let scheduled = false;

  function update() {
    scheduled = false;
    if (!opened && new URLSearchParams(location.search).get('atelier') === 'fiche' && document.querySelector('.ciel-dimension[data-ouvrir="COM"]')) {
      opened = true;
      window.allerVersCompetence('COM-02-01');
    }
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
    text.placeholder = 'Qu’as-tu observé dans ta pratique ? Que souhaites-tu essayer ?';
    const status = document.getElementById('note-etat');
    status.setAttribute('role','status');
    status.setAttribute('aria-live','polite');
    if (!status.textContent.trim()) status.textContent = 'Enregistrement automatique';
    // On narrow screens this scrolls to the already visible note, without changing views.
    const access = document.createElement('button');
    access.type = 'button';
    access.className = 'fiche-note-acces';
    access.textContent = 'Écrire ma note ↓';
    access.addEventListener('click',() => text.focus());
    header.append(access);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }
  window.addEventListener('message',event => {
    if (event.origin !== location.origin || event.source !== parent) return;
    if (opened && ['COM-02-01','COM-03-01'].includes(event.data?.previewCompetence)) {
      window.allerVersCompetence(event.data.previewCompetence);
    }
  });
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
  schedule();
})();
