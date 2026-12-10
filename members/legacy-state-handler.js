'use strict';
function createHandler({getReferential, model, readNotes, store}) {
  const reply = (statusCode, body) => ({statusCode, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}, body: JSON.stringify(body)});
  return async event => {
    if (event.httpMethod !== 'GET') return reply(405, {erreur: 'Utilise GET.'});
    const {uuid, ack} = event.queryStringParameters || {};
    if (!model.estUuidV4(uuid) || (ack !== undefined && !model.estUuidV4(ack))) return reply(400, {erreur: 'Identifiant invalide.'});
    const clientId = uuid.trim().toLowerCase(), saveId = ack?.trim().toLowerCase() || null;
    try {
      const [referentiel, state, notes] = await Promise.all([
        getReferential(), store.readWithAck(clientId, saveId), readNotes(clientId),
      ]);
      return reply(200, {...model.composerEtat({referentiel, snapshot: state.snapshot}), notes, acknowledged: state.acknowledged});
    } catch { return reply(502, {erreur: 'Lecture de l’état impossible.'}); }
  };
}
module.exports = {createHandler};
