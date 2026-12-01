'use strict';

const { createGate, validateEnvironment, uuidFrom, PERSONAL, reply } = require('./runtime');
const METHODS = {
  referential: ['GET'], state: ['GET'], history: ['GET'], timeline: ['GET'],
  note: ['POST'], snapshot: ['POST'], journal: ['GET', 'POST'], tour: ['GET', 'POST'],
};
const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

// Each function is bound to a single site and database. Construct the privileged
// client only after rejecting malformed requests and the wrong deployment.
function createHandler({ name, config, getClient, handler, env = process.env }) {
  let gate;
  async function handle(event, context) {
    if (['access', 'prospect-event', 'refresh'].includes(name)) {
      return reply(403, 'members_only', 'Utilise le lien personnel transmis par le club.');
    }
    if (!METHODS[name]) return reply(404, 'not_found', 'Introuvable.');
    if (!METHODS[name].includes(event.httpMethod)) return reply(405, 'method', 'Méthode non autorisée.');
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    if (event.httpMethod === 'POST') {
      if (headers.origin && headers.origin !== config.siteUrl) return reply(403, 'origin', 'Origine non autorisée.');
      if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) return reply(415, 'content_type', 'JSON requis.');
    }
    // Netlify can mark bodyless GET requests as base64; no payload needs decoding.
    const emptyGet = event.httpMethod === 'GET' && (event.body == null || event.body === '');
    if ((event.isBase64Encoded && !emptyGet) || (event.body != null && typeof event.body !== 'string')) return reply(400, 'invalid_body', 'Corps JSON invalide.');
    if (Buffer.byteLength(event.body || '', 'utf8') > 2000000) return reply(413, 'body_size', 'Requête trop volumineuse.');
    if (event.httpMethod === 'POST') {
      let body;
      try { body = JSON.parse(event.body || ''); } catch { /* Refuse below. */ }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, 'invalid_body', 'Un objet JSON est requis.');
    }
    validateEnvironment(config, env);
    if (config.hosting !== 'netlify') throw Error('Hébergement incorrect');
    if (PERSONAL.has(name) && !uuidFrom(event)) return reply(403, 'member_unavailable', 'Ce lien ne donne pas accès à un espace membre actif.');
    gate ||= createGate({ config, env, client: getClient() });
    return await gate(name, event) || await handler(event, context);
  }
  return async (event, context) => {
    let result;
    try { result = await handle(event, context); }
    catch { result = reply(503, 'members_unavailable', 'Ton espace est temporairement indisponible. Tes données sont conservées. Réessaie sans fermer la page.'); }
    return { ...result, headers: { ...result.headers, ...HEADERS } };
  };
}

module.exports = { createHandler };
