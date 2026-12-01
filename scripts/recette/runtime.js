'use strict';

// This guard is copied only into the isolated staging artifact.
const PRODUCTION_SITE = '89fb619e-9099-4c66-a794-de835f23ffd7';
const DISABLED = new Set(['access', 'prospect-event', 'refresh']);
const FORBIDDEN_ENV = ['NOTION_TOKEN', 'DB_PROSPECTS', 'N8N_SPHERIER_WEBHOOK_URL', 'N8N_SPHERIER_WEBHOOK_SECRET'];

function reply(statusCode, code, erreur) {
  return { statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }, body: JSON.stringify({ code, erreur }) };
}

function validateTarget(target) {
  const cloudron = target?.hosting === 'cloudron';
  const keys = cloudron ? ['hosting', 'environment', 'projectRef', 'siteUrl'] : ['environment', 'projectRef', 'siteId', 'siteUrl'];
  const locationOK = cloudron ? target.siteUrl === 'https://spherier-recette.astraliscoaching.com' :
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(target?.siteId || '') && target.siteId !== PRODUCTION_SITE &&
    /^https:\/\/spherier-coachs-recette[-a-z0-9]*\.netlify\.app$/.test(target?.siteUrl || '');
  if (!target || Object.keys(target).some(key => !keys.includes(key)) ||
      target.environment !== 'staging' || !/^[a-z]{20}$/.test(target.projectRef || '') || !locationOK) {
    throw Error('Cible de recette absente ou invalide. Vérifier le projet Supabase et le site de test séparés.');
  }
  return target;
}

function validateEnvironment(target, env, { requireKey = true } = {}) {
  validateTarget(target);
  const locationOK = target.hosting === 'cloudron' ? env.CLOUDRON_APP_ORIGIN === target.siteUrl && !env.SITE_ID : env.SITE_ID === target.siteId;
  if (env.SPHERIER_ENVIRONMENT !== 'staging' || !locationOK ||
      env.SUPABASE_URL !== `https://${target.projectRef}.supabase.co` || (requireKey && !env.SUPABASE_SECRET_KEY) ||
      (env.URL && env.URL !== target.siteUrl) || FORBIDDEN_ENV.some(key => env[key])) {
    throw Error('Configuration de recette incohérente. Aucun appel externe autorisé.');
  }
}

function gate(name, event, config, env = process.env) {
  // These integrations remain disabled even if configuration or secrets change.
  if (DISABLED.has(name)) return reply(403, 'staging_disabled', 'Recette : emails, suivi des prospects et synchronisation Notion désactivés. Utilise ton lien de test.');
  try { validateEnvironment(config.target, env); }
  catch { return reply(503, 'staging_configuration', 'La recette attend sa configuration isolée. Aucune donnée membre ne sera lue ou enregistrée.'); }
  if (name === 'referential') return null;
  let uuid;
  if (event.httpMethod === 'GET') uuid = event.queryStringParameters?.uuid;
  else {
    if (event.isBase64Encoded || String(event.body || '').length > 2000000) return reply(400, 'staging_request', 'Requête de recette invalide.');
    try { uuid = JSON.parse(event.body || '{}')?.uuid; } catch { /* Refused below. */ }
  }
  if (typeof uuid !== 'string' || !config.members.some(member => member.id === uuid.trim().toLowerCase())) {
    return reply(403, 'staging_member', 'Ce lien ne fait pas partie des comptes autorisés pour cette recette.');
  }
  return null;
}

module.exports = { gate, validateTarget, validateEnvironment, PRODUCTION_SITE };
