const assert = require('node:assert/strict');
const { markersFirstPerson } = require('../markers-first-person');
const reference = require('../design/2026-10-23-couleurs/reference.json');
const edits = require('../data/markers-first-person.json');
const quotes = text => text.match(/«[^»]*»/g) || [];
const outsideQuotes = text => text.replace(/«[^»]*»/g,'');
for (const c of reference.competencies) {
  const text = markersFirstPerson(c.id,c.markers);
  assert.deepEqual(quotes(text),quotes(c.markers),`${c.id} : paroles citées inchangées`);
  assert.equal(text.split('\n').length,c.markers.split('\n').length);
  assert.equal((text.match(/\*/g)||[]).length,(c.markers.match(/\*/g)||[]).length);
  assert.doesNotMatch(outsideQuotes(text),/(?<!\p{L})(tu|te|toi|tes|ta|tien|tienne|tiennes)(?!\p{L})|(?<!\p{L})t[’']/iu, c.id);
  assert.doesNotMatch(outsideQuotes(text),/\bje [aeiouyéèê]|\b[mn][’']suis|moi regardez/i, c.id);
  assert.equal(markersFirstPerson(c.id,text),text,'La lecture est idempotente');
  assert.equal(markersFirstPerson(c.id,'Texte révisé dans Notion.'),'Texte révisé dans Notion.');
}
assert.equal(markersFirstPerson('CODE-NOUVEAU','Tu observes.'),'Tu observes.');
assert.match(edits['COM-03-02'].text,/posture, ton, regard/);
assert.match(edits['ETR-02-11'].text,/mon rythme, mon ton/);
assert.match(edits['TRA-02-07'].text,/le client et moi regardons/);
assert.match(edits['ACT-01-06'].text,/j’y ai appris/);
assert.equal(Object.keys(edits).length,191); // La 192e compétence est déjà neutre.
console.log('Marqueurs : 556 lignes, première personne, citations, lexique et futurs textes préservés : OK');
