'use strict';

const { gate } = require('./staging-runtime');
const PERSONAL = new Set(['state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']);
const METHODS = {
  referential: ['GET'], state: ['GET'], history: ['GET'], timeline: ['GET'],
  note: ['POST'], snapshot: ['POST'], journal: ['GET', 'POST'], tour: ['GET', 'POST'],
  'member-route': ['GET'],
};
const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};
const reply = (statusCode, code, erreur) => ({ statusCode, body: JSON.stringify({ code, erreur }) });

// Cloudron's proxy is not part of a Netlify deployment. Keep the request and
// per-account migration boundaries around every generated Netlify function.
function createHandler({ name, config, handler, getSourceGate, env = process.env }) {
  let sourceGate;
  async function handle(event, context) {
    if (['access', 'prospect-event', 'refresh'].includes(name)) return gate(name, event, config, env);
    if (!METHODS[name] || (name === 'member-route' && !getSourceGate)) return reply(404, 'not_found', 'Introuvable.');
    if (!METHODS[name].includes(event.httpMethod)) return reply(405, 'staging_method', 'Méthode non autorisée.');
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    if (event.httpMethod === 'POST') {
      if (headers.origin && headers.origin !== config.target?.siteUrl) return reply(403, 'staging_origin', 'Origine non autorisée.');
      if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) return reply(415, 'staging_content_type', 'JSON requis.');
    }
    // Netlify can mark an empty GET payload as base64. There is nothing to
    // decode; keep rejecting encoded bodies and malformed payload types.
    const emptyGet = event.httpMethod === 'GET' && (event.body == null || event.body === '');
    if ((event.isBase64Encoded && !emptyGet) || (event.body != null && typeof event.body !== 'string')) return reply(400, 'staging_request', 'Requête de recette invalide.');
    if (Buffer.byteLength(event.body || '', 'utf8') > 2000000) return reply(413, 'staging_body_size', 'Requête trop volumineuse.');
    const refusal = gate(name === 'member-route' ? 'state' : name, event, config, env);
    if (refusal) return refusal;
    // Create a privileged client only after validating the destination and link.
    if (getSourceGate) sourceGate ||= getSourceGate();
    if (name === 'member-route') return sourceGate(event);
    const personal = sourceGate && PERSONAL.has(name);
    if (personal) {
      const moved = await sourceGate(event, { write: true });
      if (moved) return moved;
    }
    let result;
    try { result = await handler(event, context); }
    catch (error) {
      // A migration may have acquired its SQL lock while this request was in
      // flight. Report 428 rather than a generic failure on the old page.
      if (personal) {
        const moved = await sourceGate(event, { write: true });
        if (moved) return moved;
      }
      throw error;
    }
    if (personal && result.statusCode >= 400) return await sourceGate(event, { write: true }) || result;
    return result;
  }
  return async (event, context) => {
    let result;
    try { result = await handle(event, context); }
    catch { result = reply(503, 'staging_unavailable', 'La recette est momentanément indisponible. Réessaie sans fermer la page.'); }
    return { ...result, headers: { ...result.headers, ...HEADERS } };
  };
}

module.exports = { createHandler };
