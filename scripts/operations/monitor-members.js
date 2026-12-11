'use strict';

const ORIGIN = 'https://spherier-coachs-membres-pyxis.netlify.app';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const { failure, bodyWithinLimit, check, requireStatus, jsonResponse } = require('./monitor-http');

async function monitor({ fetchImpl = globalThis.fetch, timeoutMs = 10000, expectedBuild, expectedCompetencies = 192, expectedThemes = 33 } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 30000) throw failure('invalid_timeout');
  if (expectedBuild && !UUID.test(expectedBuild)) throw failure('invalid_build');
  if (![expectedCompetencies, expectedThemes].every(n => Number.isInteger(n) && n > 0)) throw failure('invalid_counts');
  const definitions = [
    { name: 'application_version', pathname: '/version.txt', validate(response, text) {
      requireStatus(response, 200);
      const build = text.trim().replace(/^members-/, '');
      if (!text.trim().startsWith('members-') || !UUID.test(build)) throw failure('invalid_version');
      if (expectedBuild && build !== expectedBuild) throw failure('unexpected_version');
    } },
    { name: 'welcome_page', pathname: '/members-welcome.html', validate(response, text) {
      requireStatus(response, 200);
      if (!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') || '') || !text.includes('lien personnel')) throw failure('invalid_welcome');
    } },
    { name: 'reference_and_database', pathname: '/api/referential', validate(response, text) {
      requireStatus(response, 200);
      const data = jsonResponse(response, text);
      if (data?.club !== 'coachs' || !Number.isInteger(data.version) || data.version < 1 ||
        !Array.isArray(data.competencies) || data.competencies.length !== expectedCompetencies ||
        !Array.isArray(data.themes) || data.themes.length !== expectedThemes) throw failure('invalid_reference');
      const codes = data.competencies.map(item => item?.id);
      if (codes.some(code => typeof code !== 'string' || !code) || new Set(codes).size !== codes.length) throw failure('invalid_competency_codes');
    } },
    { name: 'personal_access_denied', pathname: '/api/state', validate(response, text) {
      requireStatus(response, 403);
      const data = jsonResponse(response, text);
      if (data?.code !== 'member_unavailable' || !/\bno-store\b/i.test(response.headers.get('cache-control') || '')) throw failure('invalid_access_guard');
    } },
  ];
  const checks = await Promise.all(definitions.map(definition => check(definition, { fetchImpl, timeoutMs, origin: ORIGIN })));
  return { checkedAt: new Date().toISOString(), site: 'members-pyxis', ok: checks.every(item => item.ok), checks };
}

async function main(args = process.argv.slice(2)) {
  let expectedBuild;
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--expected-build' || !UUID.test(args[1])) throw failure('invalid_arguments');
    expectedBuild = args[1];
  }
  const result = await monitor({ expectedBuild });
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.ok ? 0 : 1;
}
if (require.main === module) main().catch(() => {
  process.stderr.write(JSON.stringify({ ok: false, code: 'invalid_monitor_configuration' }) + '\n');
  process.exitCode = 2;
});

module.exports = { ORIGIN, monitor, bodyWithinLimit };
