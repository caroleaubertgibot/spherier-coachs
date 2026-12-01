let ongletSpherier;
try {
  ongletSpherier = sessionStorage.getItem('spherier-onglet') || crypto.randomUUID();
  sessionStorage.setItem('spherier-onglet', ongletSpherier);
} catch { ongletSpherier = crypto.randomUUID(); }
function cleParOnglet(base) { return `${base}:onglet:${ongletSpherier}`; }
function lireCopieOnglet(base) {
  const propre = memoLire(cleParOnglet(base));
  if (propre !== null) return propre;
  const ancien = memoLire(base);
  if (ancien !== null) return ancien;
  try {
    const keys = Object.keys(localStorage).filter(key => key.startsWith(base + ':onglet:') && !key.endsWith('-base'));
    return keys.length ? memoLire(keys.at(-1)) : null;
  } catch { signalerStockageIndisponible(); return null; }
}
function effacerBrouillon() {
  const propre = memoLire(cleParOnglet(cleBrouillon()));
  memoRetirer(cleParOnglet(cleBrouillon()));
  if (memoLire(cleBrouillon()) === propre) memoRetirer(cleBrouillon());
}
let stockageDisponible = true;
let conflitSnapshot = null;

function signalerStockageIndisponible() {
  stockageDisponible = false;
  if (document.getElementById('stockage-alerte')) return;
  const message = document.createElement('p');
  message.id = 'stockage-alerte';
  message.className = 'stockage-alerte';
  message.setAttribute('role', 'alert');
  message.textContent = 'Ce navigateur ne peut pas conserver de brouillon. Garde cette page ouverte jusqu’à la confirmation de l’enregistrement.';
  document.body.prepend(message);
}
function memoLire(key) { try { return localStorage.getItem(key); } catch { signalerStockageIndisponible(); return null; } }
function memoEcrire(key, value) { try { localStorage.setItem(key, value); return true; } catch { signalerStockageIndisponible(); return false; } }
function memoRetirer(key) { try { localStorage.removeItem(key); } catch { signalerStockageIndisponible(); } }
function apiFetch(url, options = {}) {
  return fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(15000) });
}
function messageConservation() {
  return stockageDisponible ? 'Ton brouillon reste sur cet appareil.' : 'Garde cette page ouverte : le navigateur ne peut pas conserver de brouillon.';
}

function referenceDepuisEtat(data) {
  const blob = data.snapshot?.blob || {};
  const selection = blob.selections || { current: [], later: [] };
  return {
    levels: { ...data.computed.levels }, current: [...selection.current], later: [...selection.later],
    priorites: SpherierCore.clone(data.priorites || blob.priorites || { themes: {}, dimensions: {}, classement: [] }),
    practice: SpherierCore.clone(blob.practice || {}),
  };
}

// A pending write stays in the local draft until its acknowledgement is checked.
let snapshotEnAttente = null;
let fileReponses = null;
function sauvegardeReponses() {
  return fileReponses ||= SpherierAnswerSave.create({
    pending: () => !!CLIENT_ID && !!etat.referentiel && (estModifie() || !!snapshotEnAttente || passeesDivergent()),
    save: () => enregistrer(null, 'autosave', {silent: true, automatic: true}),
    changed: () => { afficherEtatSauvegardeReponses(); majBarre(); },
  });
}
function afficherEtatSauvegardeReponses() {
  if (!fileReponses || fileReponses.phase() === 'idle') return;
  const phase = fileReponses.phase();
  const text = phase === 'saved' ? 'Réponses enregistrées'
    : phase === 'saving' ? 'Enregistrement des réponses…'
    : 'Réponses en attente. Nouvelle tentative automatique.';
  const hint = document.getElementById('situer-astuce');
  if (hint && elPanneau.classList.contains('evaluation-preview')) {
    hint.textContent = text;
    hint.dataset.saveStatus = phase;
    hint.setAttribute('role', 'status');
  } else {
    let status = document.getElementById('reponses-etat');
    if (!status) { status = document.createElement('p'); status.id = 'reponses-etat'; status.setAttribute('role', 'status'); }
    status.className = 'reponses-etat'; status.dataset.saveStatus = phase;
    if (status.textContent !== text) status.textContent = text;
    const host = !elVoile.hidden ? elPanneauTete : document.getElementById('audit-depart');
    if (status.parentNode !== host) host.append(status);
  }
}
function reprendreBaseEnvoi(local, base, snapshot) {
  // Only our exact request identifier proves that a lost response committed.
  const pending = local?.pendingSnapshot;
  const confirmed = pending && [pending, ...(pending.previous || [])]
    .find(attempt => attempt.id === snapshot?.blob?.client_save_id && attempt.state?.levels);
  return confirmed ? confirmed.state : base;
}
function restaurerTravailLocal(repris, serveur) {
  if (!repris?.levels || typeof repris.levels !== 'object' || Array.isArray(repris.levels)) return;
  // An old unversioned draft cannot override the saved version.
  if (!repris.base?.levels) {
    memoEcrire(`spherier-recuperation-${CLIENT_ID}`, JSON.stringify({local:repris, remote:serveur}));
    effacerBrouillon(); return;
  }
  const base = reprendreBaseEnvoi(repris, repris.base, etat.snapshot);
  // A POST from the previous page can still be running. Keep its identity until
  // the base version changes; the next CAS write fences off that older request.
  if (repris.pendingSnapshot?.id && repris.baseSnapshotId === (etat.snapshot?.id || null)) {
    snapshotEnAttente = repris.pendingSnapshot;
  }
  const fusion = SpherierAnswerSave.mergeSaved(base, repris, serveur);
  if (fusion.conflicts.length) memoEcrire(`spherier-recuperation-${CLIENT_ID}`, JSON.stringify({local:repris,remote:serveur}));
  brouillon = {...brouillon, ...fusion.state};
  if (repris.baseAudit || base !== repris.base) {
    Object.assign(brouillon,SpherierAnswerSave.mergeAudit(base !== repris.base ? base : repris.baseAudit,
      repris,etat.snapshot?.blob?.audit || {},brouillon.levels));
  } else if (repris.baseSnapshotId === (etat.snapshot?.id || null)) {
    brouillon.passees = (repris.passees || brouillon.passees).filter(code => !brouillon.levels[code]);
    brouillon.derniere = repris.derniere || brouillon.derniere;
  }
  brouillonRestaure = estModifie();
  enregistrerBrouillon();
}
function validerEtatSauvegarde(data) {
  if (!data || !Object.hasOwn(data, 'snapshot') || !data.computed?.levels ||
      (data.snapshot && (!data.snapshot.id || !data.snapshot.blob?.levels || !data.snapshot.blob.selections))) {
    throw Error('Lecture de la sauvegarde invalide.');
  }
}
function actualiserMarchesReponse(container, current) {
  container.querySelectorAll('[data-niveau]').forEach(button => {
    const level = Number(button.dataset.niveau), selected = level === current;
    button.setAttribute('aria-pressed', String(selected));
    button.classList.toggle('marche-actuelle', selected);
    button.classList.toggle('marche-atteinte', level < current);
    button.querySelectorAll('.marche-vous').forEach(label => label.remove());
    if (selected) {
      const label = document.createElement('span');
      label.className = 'marche-vous';
      label.textContent = 'Ton niveau';
      button.querySelector('.marche-palier')?.append(label);
    }
  });
}
async function traiterConflitSnapshot() {
  const data = await lireJson(`/api/state?uuid=${encodeURIComponent(CLIENT_ID)}`);
  validerEtatSauvegarde(data);
  const remote = referenceDepuisEtat(data);
  // Read the live draft after the request: answers entered during GET also matter.
  const local = {...SpherierCore.clone(brouillon), pendingSnapshot: snapshotEnAttente};
  const base = reprendreBaseEnvoi(local, reference, data.snapshot);
  const merged = SpherierAnswerSave.mergeSaved(base, local, remote);
  const audit = SpherierAnswerSave.mergeAudit(base !== reference ? base : etat.snapshot?.blob?.audit || {},
    local,data.snapshot?.blob?.audit || {},merged.state.levels);
  if (merged.conflicts.length) memoEcrire(`spherier-recuperation-${CLIENT_ID}`, JSON.stringify({local,remote}));
  const baseUnchanged = (data.snapshot?.id || null) === (etat.snapshot?.id || null);
  etat.snapshot = data.snapshot;
  etat.computed = data.computed;
  reference = remote;
  brouillon = {...brouillon, ...merged.state, ...audit};
  if (!baseUnchanged) snapshotEnAttente = null;
  etat.computed.levels = {...brouillon.levels};
  etat.computed.themes = calculerOuvertureLocale(brouillon.levels);
  enregistrerBrouillon();
  persisterAudit();
  majBarre(); majAuditInitial(); majBoutonMois(); majAvancements(); redessinerConstellations();
  if (etat.vue === 'ciel') { rendreCiel(); rendreNiveauxAccueil(); }
  const code = elPanneau.classList.contains('evaluation-preview') ? situer?.codes[situer.index] : competenceAffichee?.code;
  if (code) actualiserMarchesReponse(elPanneau, brouillon.levels[code] || 0);
  const next = document.getElementById('situer-passer');
  if (next && code) next.textContent = brouillon.levels[code] ? 'Suivante →' : 'Passer pour l’instant →';
  if (document.body.dataset.panneau === 'priorites') PrioritesUI.resume();
  return true;
}
// Kept as a navigation hook for callers from the earlier client.
function ouvrirConflit() { sauvegardeReponses().retry(); }
