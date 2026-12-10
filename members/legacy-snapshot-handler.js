'use strict';

// Assemble against the historical validator, not the members feature set.
function createHandler({getReferential, model, limiter, clientIp}) {
  const reply = (statusCode, body) => ({statusCode, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  }, body: JSON.stringify(body)});
  return async event => {
    if (event.httpMethod !== 'POST') return reply(405, {erreur: 'Utilise POST.'});
    if (String(event.body || '').length > 64000) return reply(413, {erreur: 'Données trop volumineuses.'});
    if (limiter.depasse(clientIp(event))) return reply(429, {erreur: 'Trop de demandes. Réessaie dans quelques minutes.'});
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return reply(400, {erreur: 'Corps JSON invalide.'}); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, {erreur: 'Un objet JSON est attendu.'});
    if (!Object.hasOwn(body, 'base_snapshot_id')) return reply(428, {
      code: 'legacy_snapshot_update_required', erreur: 'Recharge cette page pour utiliser la sauvegarde à jour.',
    });
    if ((body.base_snapshot_id !== null && !model.estUuidV4(body.base_snapshot_id)) || !model.estUuidV4(body.client_save_id)) {
      return reply(400, {erreur: 'Version de départ ou identifiant de sauvegarde invalide.'});
    }
    try {
      const referentiel = await getReferential();
      const {erreurs, clientId, libelle, blob} = model.validerEtNormaliser({referentiel, corps: body});
      if (erreurs.length) return reply(400, {erreur: erreurs.join(' ')});
      blob.client_save_id = body.client_save_id.trim().toLowerCase();
      const snapshot = await model.ecrireSnapshotV2({clientId, libelle, blob,
        baseSnapshotId: body.base_snapshot_id?.trim().toLowerCase() ?? null});
      return reply(201, model.composerEtat({referentiel, snapshot}));
    } catch (error) {
      if (error.status === 409) return reply(409, {code: 'snapshot_conflict', erreur: 'Ton Sphérier a changé sur un autre appareil.'});
      if (error.code === 'legacy_snapshot_clock_invalid') return reply(503, {
        code: error.code, erreur: 'L’enregistrement est suspendu pour vérification. Garde cette page ouverte et contacte l’équipe.',
      });
      // Do not log request content, personal links or database diagnostics.
      return reply(502, {erreur: 'Enregistrement indisponible. Réessaie dans un instant.'});
    }
  };
}
module.exports = {createHandler};
