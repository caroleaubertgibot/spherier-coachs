'use strict';
const assert = require('node:assert/strict');
const { monitor, ORIGIN } = require('../scripts/operations/monitor-members');
const build = 'e88d49b3-95f9-4cf4-9d4a-48dd72ccd633';
const reference = { club: 'coachs', version: 1, competencies: Array.from({ length: 192 }, (_, i) => ({ id: 'TEST-' + i })), themes: Array.from({ length: 33 }, () => ({})) };
const samples = {
  '/version.txt': () => new Response('members-' + build + '\n', { headers: { 'content-type': 'text/plain' } }),
  '/members-welcome.html': () => new Response('<html>Ouvre ton lien personnel</html>', { headers: { 'content-type': 'text/html' } }),
  '/api/referential': () => Response.json(reference),
  '/api/state': () => Response.json({ code: 'member_unavailable' }, { status: 403, headers: { 'cache-control': 'no-store' } }),
};
const request = (replace = {}) => async (url, options) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, ORIGIN);
  assert.equal(parsed.search, '');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, undefined);
  return (replace[parsed.pathname] || samples[parsed.pathname])();
};
(async () => {
  assert.equal((await monitor({ fetchImpl: request(), expectedBuild: build })).ok, true);
  const wrongVersion = await monitor({ fetchImpl: request(), expectedBuild: '00000000-0000-4000-8000-000000000001' });
  assert.equal(wrongVersion.checks[0].code, 'unexpected_version');
  for (const [factory, expected] of [
    [() => Response.json({ erreur: 'secret note' }, { status: 503 }), 'unexpected_http_status'],
    [() => new Response('<html>Login</html>', { headers: { 'content-type': 'text/html' } }), 'invalid_content_type'],
    [() => Response.json({ ...reference, club: 'autre' }), 'invalid_reference'],
    [() => Response.json({ ...reference, competencies: reference.competencies.slice(1) }), 'invalid_reference'],
    [() => Response.json({ ...reference, competencies: reference.competencies.map(() => ({ id: 'DUPLICATE' })) }), 'invalid_competency_codes'],
    [() => new Response('secret note', { headers: { 'content-length': '3000000' } }), 'response_too_large'],
    [() => { throw Error('https://secret.test/?c=private-link note personnelle'); }, 'request_failed'],
  ]) {
    const result = await monitor({ fetchImpl: request({ '/api/referential': factory }) });
    assert.equal(result.ok, false);
    assert.equal(result.checks[2].code, expected);
    assert(!JSON.stringify(result).includes('secret'));
    assert(!JSON.stringify(result).includes('personnelle'));
  }
  const openAccess = await monitor({ fetchImpl: request({ '/api/state': () => Response.json({ code: 'member_unavailable' }) }) });
  assert.equal(openAccess.checks[3].ok, false);
  const timedOut = await monitor({ fetchImpl: () => new Promise(() => {}), timeoutMs: 20 });
  assert(timedOut.checks.every(check => check.code === 'timeout'));
  await assert.rejects(monitor({ expectedBuild: '../private', fetchImpl: request() }), /invalid_build/);
  await assert.rejects(monitor({ timeoutMs: 0, fetchImpl: request() }), /invalid_timeout/);
  console.log('operations-monitor: assertions, accès refusé, délais et journaux sans contenu personnel OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
