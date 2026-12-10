'use strict';
// Exact replacements of the two historical persistence functions. The old
// pedagogical validation and public reference contract remain in place.
const replacements = [
  {start: 'async function lireDernierSnapshotV2(clientId) {', end: '\n// Contexte de reprise vide', text:
`async function lireDernierSnapshotV2(clientId) {
  return require('./members/legacy-snapshot-store').createStore({
    getClient: creerClientServeur, version: VERSION_REFERENTIEL,
  }).read(clientId);
}
`},
  {start: 'async function ecrireSnapshotV2({ clientId, libelle, blob }) {', end: '\nmodule.exports =', text:
`async function ecrireSnapshotV2({ clientId, libelle, blob, baseSnapshotId }) {
  return require('./members/legacy-snapshot-store').createStore({
    getClient: creerClientServeur, version: VERSION_REFERENTIEL,
  }).write({clientId, libelle, blob, baseSnapshotId});
}
`},
];
function applySnapshotStore(source, baseline) {
  for (const patch of replacements) {
    const section = text => {
      const from = text.indexOf(patch.start), to = text.indexOf(patch.end, from);
      if (from < 0 || to < from || text.indexOf(patch.start, from + 1) >= 0) throw Error('Source historique des snapshots à vérifier');
      return text.slice(from, to);
    };
    const before = section(source);
    if (before !== section(baseline)) throw Error('Écriture historique des snapshots modifiée');
    source = source.replace(before, patch.text);
  }
  return source;
}
const handlerSource = `require('dotenv').config({quiet:true});
const {creerLimiteur,ipClient}=require('../../limiteur');
exports.handler=require('../../members/legacy-snapshot-handler').createHandler({
  getReferential:require('../../referentiel-v2').getReferentielV2,
  model:require('../../snapshot-v2'),limiter:creerLimiteur({max:600}),clientIp:ipClient,
});
`;
const stateHandlerSource = `require('dotenv').config({quiet:true});
const model=require('../../snapshot-v2');
exports.handler=require('../../members/legacy-state-handler').createHandler({
  getReferential:require('../../referentiel-v2').getReferentielV2,
  model,readNotes:require('../../notes-v3').lireNotes,
  store:require('../../members/legacy-snapshot-store').createStore({
    getClient:require('../../supabase-client').creerClientServeur,version:model.VERSION_REFERENTIEL,
  }),
});
`;
module.exports = {applySnapshotStore, handlerSource, stateHandlerSource};
