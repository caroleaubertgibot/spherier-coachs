'use strict';

// Textes relus à la première personne. Les citations du dialogue avec le client
// sont conservées. Aucun identifiant ni critère de compétence n'est modifié.
const edits = require('./data/markers-first-person.json');

function markersFirstPerson(code, source) {
  const edit = edits[code];
  // Une correction ultérieure dans Notion prime sur cette révision éditoriale.
  // Ne jamais conjuguer automatiquement un texte inconnu au moment de la lecture.
  return edit && edit.source === source ? edit.text : source;
}

module.exports = { markersFirstPerson };
