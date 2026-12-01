'use strict';

// Narrow, reviewable changes to the historical client. The rest of its script
// and all API payloads remain unchanged. Refuse unfamiliar source sections.
const {createHash} = require('node:crypto');
const patches = [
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
];
const HEAD = '<script src="/lead-magnet-notes.js"></script>';
const hash = text => createHash('sha256').update(text).digest('hex');
function section(html, patch) {
  const start = html.indexOf(patch.start), end = html.indexOf(patch.end, start);
  if (start < 0 || end < start || html.indexOf(patch.start, start + 1) !== -1) throw Error('Source historique des notes à vérifier');
  return html.slice(start, end);
}
function applyReliability(html, baseline) {
  if (html.includes(HEAD)) throw Error('Correction des notes déjà installée');
  for (const patch of patches) {
    const original = section(baseline, patch), current = section(html, patch);
    if (hash(current) !== hash(original)) throw Error('Fonction historique des notes modifiée');
    html = html.replace(current, patch.replacement);
  }
  return html.replace('</head>', HEAD + '\n</head>');
}
function restoreBaseline(html, baseline) {
  for (const patch of patches) {
    if (!html.includes(patch.replacement)) throw Error('Adaptateur de notes absent');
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
module.exports = {applyReliability, restoreBaseline, applyAccessGuard};
