'use strict';

// Narrow, reviewable changes to the historical client. Notes retain their
// historical API. Answers use the dedicated atomic snapshot contract.
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const patches = [
  {
    start: '  function enregistrerBrouillon() {', end: '\n  function lireBrouillon()',
    replacement: `  let brouillonStockageSignale = false;
  function signalerBrouillonIndisponible() {
    if (brouillonStockageSignale) return;
    brouillonStockageSignale = true;
    bandeau('Le brouillon ne peut pas être conservé sur cet appareil.',
      "Garde cette page ouverte jusqu'à l'enregistrement de tes réponses.", 'echec');
  }
  function enregistrerBrouillon() {
    try {
      localStorage.setItem(cleBrouillon(), JSON.stringify(SpherierLegacyDraftCore.pack({
        draft: brouillon, base: {...reference, ...auditReferenceLead()}, snapshotId: etat.snapshot?.id || null,
        pending: snapshotLeadEnAttente,
      })));
    } catch { signalerBrouillonIndisponible(); }
  }
`,
  },
  {
    start: '  function persisterAudit() {', end: '\n  function memoriserAudit()',
    replacement: `  function persisterAudit() {
    enregistrerBrouillon();
    if (reponsesLeadAEnvoyer()) sauvegardeReponsesLead().request();
  }
`,
  },
  {
    start: "      // Reprise d'un travail interrompu : page fermée, onglet perdu, réseau tombé.",
    end: '\n      rendreDimensions();',
    replacement: `      // A navigation bookmark must never restore obsolete answers.
      const repris = lireBrouillon();
      const confirmation = SpherierLegacyAnswers.validPending(repris?.pending)
        ? SpherierLegacyAnswers.acknowledgedId(etatClient, repris.pending, CLIENT_ID, etat.referentiel.version) : null;
      const reprise = SpherierLegacyDraftCore.recover({
        stored: repris, server: reference, snapshotId: etat.snapshot?.id || null,
        snapshotClientSaveId: etat.snapshot?.blob?.client_save_id || null,
        acknowledgedSaveId: confirmation,
        serverAudit: auditServeur,
      });
      brouillon = reprise.state;
      if (estModifie()) {
        brouillonRestaure = true;
        etat.computed.levels = { ...reference.levels, ...brouillon.levels };
        etat.computed.themes = calculerOuvertureLocale(brouillon.levels);
        bandeau('Tes modifications ont été retrouvées.',
          "Elles n'avaient pas été enregistrées : elles t'attendaient sur cet appareil.",
          'succes', null, { enHaut: true });
      }
      initialiserReponsesLead(repris);
      if (repris) enregistrerBrouillon();
`,
  },
  {
    start: '  let noteMinuteur = null;', end: '\n  const cleNote =',
    replacement: `  let notesFiables = null;
  function gestionNotesFiables() {
    return notesFiables ||= SpherierLegacyNotes.create({
      clientId: CLIENT_ID, notes: () => (etat.notes ||= {}), delay: NOTE_DELAI_MS, max: NOTE_MAX,
    });
  }
`,
  },
  {
    start: '  function lireBrouillonNote(code) {', end: '\n  function ecrireBrouillonNote(',
    replacement: `  function lireBrouillonNote(code) {
    return gestionNotesFiables().draft(code);
  }
`,
  },
  {
    start: '  function brancherNote(competence) {', end: '\n  function carteRessource(',
    replacement: `  function brancherNote(competence) {
    gestionNotesFiables().bind(competence.id);
  }
`,
  },
  {
    start: '  function definirNiveau(code, niveau) {', end: '\n  // « Maintenant »',
    replacement: `  function definirNiveau(code, niveau) {
    appliquerChangement(() => {
      const actuel = brouillon.levels[code] ?? 0;
      brouillon.levels[code] = (actuel === niveau) ? 0 : niveau;
    });
    sauvegardeReponsesLead().request();
  }
`,
  },
  {
    start: '  let chaineEnregistrement = Promise.resolve();', end: "\n  elBtnEnregistrer.addEventListener('click', enregistrer);",
    replacement: fs.readFileSync(path.join(__dirname, 'browser/lead-magnet-save-binding.js'), 'utf8'),
  },
  {
    start: '  async function lireJson(url) {', end: '\n  async function signalerProspect(',
    replacement: `  async function lireJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const reponse = await fetch(url, {cache: 'no-store', signal: controller.signal});
      if (!reponse.ok) {
        const detail = await reponse.json().catch(() => ({}));
        throw new Error(detail.erreur || 'Lecture indisponible.');
      }
      return await reponse.json();
    } finally { clearTimeout(timer); }
  }
`,
  },
];
const HEAD = ['lead-magnet-core.js','lead-magnet-draft-core.js','lead-magnet-notes.js','lead-magnet-answer-queue.js','lead-magnet-answers.js'].map(file => `<script src="/${file}"></script>`).join('\n');
const wording = [
  ['Enregistré, compétence suivante.', 'Réponse choisie, compétence suivante.'],
  ["Tes réponses sont enregistrées à la fin de chaque thématique : tu peux t'arrêter et reprendre quand tu veux.", 'Chaque réponse est enregistrée automatiquement.'],
  ["Rien n'est encore enregistré.", 'Modifications en attente d’enregistrement.', 2],
  ['lireJson(`/api/state?uuid=${encodeURIComponent(CLIENT_ID)}`)', 'lireJson(urlEtatLead())'],
  ['if (!estModifie() && !passeesDivergent()) return;', 'if (!reponsesLeadAEnvoyer()) { signalerProgressionLead(); return; }'],
  ['if (estModifie() || passeesChangees) {', 'if (reponsesLeadAEnvoyer()) { // fin de thématique'],
  ['if (estModifie() || passeesDivergent()) {', 'if (reponsesLeadAEnvoyer()) { // fin de dimension'],
  ['if (auditModulaireComplet()) { ouvrirResultatAudit(true); return; }', 'signalerProgressionLead();\n    if (auditModulaireComplet()) { ouvrirResultatAudit(true); return; }', 2],
  ["await fetch('/api/prospect-event', {", "const reponse = await fetch('/api/prospect-event', {"],
  ['        ...options,\n      });\n    } catch (erreur)', '        ...options,\n      });\n      return reponse.ok;\n    } catch (erreur)'],
];
function assets() {
  return Object.fromEntries([
    ['lead-magnet-core.js', '../public/spherier-core.js'],
    ['lead-magnet-draft-core.js', 'browser/lead-magnet-draft-core.js'],
    ['lead-magnet-notes.js', 'browser/lead-magnet-notes.js'],
    ['lead-magnet-answer-queue.js', '../public/spherier-answer-save.js'],
    ['lead-magnet-answers.js', 'browser/lead-magnet-answers.js'],
  ].map(([name, file]) => [name, fs.readFileSync(path.join(__dirname, file), 'utf8')]));
}
const hash = text => createHash('sha256').update(text).digest('hex');
function section(html, patch) {
  const start = html.indexOf(patch.start), end = html.indexOf(patch.end, start);
  if (start < 0 || end < start || html.indexOf(patch.start, start + 1) !== -1) throw Error('Source historique de persistance à vérifier');
  return html.slice(start, end);
}
function applyReliability(html, baseline) {
  if (html.includes(HEAD)) throw Error('Correction de persistance déjà installée');
  for (const patch of patches) {
    const original = section(baseline, patch), current = section(html, patch);
    if (hash(current) !== hash(original)) throw Error('Fonction historique de persistance modifiée');
    html = html.replace(current, patch.replacement);
  }
  for (const [before, after, count = 1] of wording) {
    if (html.split(before).length !== count + 1) throw Error('Texte historique de sauvegarde à vérifier : ' + before);
    html = html.replaceAll(before, after);
  }
  return html.replace('</head>', HEAD + '\n</head>');
}
function restoreBaseline(html, baseline) {
  for (const [before, after] of wording) html = html.replaceAll(after, before);
  for (const patch of patches) {
    if (!html.includes(patch.replacement)) throw Error('Adaptateur de persistance absent');
    html = html.replace(patch.replacement, section(baseline, patch));
  }
  return html.replace(HEAD + '\n', '');
}
const ACCESS_ANCHOR = "  const prenom = String(corps.prenom || '').trim();";
const ACCESS_GUARD = "  if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return reponse(400, { erreur: 'Un objet JSON est attendu.' });\n\n";
function applyAccessGuard(source) {
  if (source.split(ACCESS_ANCHOR).length !== 2 || source.includes(ACCESS_GUARD)) throw Error('Traitement historique de l’accès à vérifier');
  return source.replace(ACCESS_ANCHOR, ACCESS_GUARD + ACCESS_ANCHOR);
}
function applyNoteTimestamp(source) {
  const before = ".upsert({ client_id: clientId, code, texte }, { onConflict: 'client_id,code' })";
  if (source.split(before).length !== 2) throw Error('Écriture historique des notes à vérifier');
  // Only future saves get a new modification date. IDs and creation dates stay untouched.
  return source.replace(before, ".upsert({ client_id: clientId, code, texte, maj_le: new Date().toISOString() }, { onConflict: 'client_id,code' })");
}
module.exports = {applyReliability, restoreBaseline, applyAccessGuard, applyNoteTimestamp, assets};
