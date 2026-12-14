'use strict';

const { failure, check, requireStatus, jsonResponse } = require('./monitor-http');
const ORIGIN = 'https://spherier-coachs.netlify.app';

function anonymousGuard(name, pathname, routed) {
  return { name, pathname, validate(response, text) {
    requireStatus(response, 400);
    const data = jsonResponse(response, text);
    const shape = routed ? 'code,erreur' : 'erreur';
    if (!data || typeof data.erreur !== 'string' || !data.erreur.trim() ||
      Object.keys(data).sort().join(',') !== shape || (routed && data.code !== 'invalid_link') ||
      !/\bno-store\b/i.test(response.headers.get('cache-control') || '')) throw failure('invalid_access_guard');
  } };
}

async function monitor({ fetchImpl = globalThis.fetch, timeoutMs = 10000, expectedCompetencies = 192, expectedThemes = 33, requireRouting = false } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 30000) throw failure('invalid_timeout');
  if (![expectedCompetencies, expectedThemes].every(n => Number.isInteger(n) && n > 0)) throw failure('invalid_counts');
  // Match the access guard to the deployed page. A partial rollout must fail.
  let routed = false;
  const definitions = [
    { name: 'public_application', pathname: '/', validate(response, text) {
      requireStatus(response, 200);
      if (!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') || '') ||
        !/<title>Le Sphérier\b/i.test(text) || !/<form\b[^>]*\bid="form-acces"/.test(text) ||
        !/<input\b[^>]*\bid="acces-email"/.test(text)) throw failure('invalid_application');
      routed = /<script\b[^>]*\bsrc="\/member-source-entry\.js"/.test(text);
      if (requireRouting && !routed) throw failure('routing_missing');
    } },
    { name: 'public_reference', pathname: '/api/referential', validate(response, text) {
      requireStatus(response, 200);
      const data = jsonResponse(response, text);
      if (data?.club !== 'coachs' || !Number.isInteger(data.version) || data.version < 1 ||
        !Array.isArray(data.competencies) || data.competencies.length !== expectedCompetencies ||
        !Array.isArray(data.themes) || data.themes.length !== expectedThemes) throw failure('invalid_reference');
      const codes = data.competencies.map(item => item?.id);
      if (codes.some(code => typeof code !== 'string' || !code) || new Set(codes).size !== codes.length) throw failure('invalid_competency_codes');
    } },
  ];
  const run = definition => check(definition, { fetchImpl, timeoutMs, origin: ORIGIN });
  const checks = await Promise.all(definitions.map(run));
  const guards = [anonymousGuard('missing_personal_link_rejected', '/api/state', routed)];
  if (routed) guards.push(anonymousGuard('missing_route_link_rejected', '/api/member-route', true));
  checks.push(...await Promise.all(guards.map(run)));
  return { checkedAt: new Date().toISOString(), site: 'lead-magnet', scope: 'public-read-only', ok: checks.every(item => item.ok), checks };
}

async function main(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 1 || args[0] !== '--routed')) throw failure('invalid_arguments');
  const result = await monitor({requireRouting: args[0] === '--routed'});
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.ok ? 0 : 1;
}
if (require.main === module) main().catch(() => {
  process.stderr.write(JSON.stringify({ ok: false, code: 'invalid_monitor_configuration' }) + '\n');
  process.exitCode = 2;
});

module.exports = { ORIGIN, monitor };
