'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { monitor, ORIGIN } = require('../scripts/operations/monitor-lead');

const reference = { club: 'coachs', version: 1, competencies: Array.from({ length: 192 }, (_, i) => ({ id: 'TEST-' + i })), themes: Array.from({ length: 33 }, () => ({})) };
const samples = {
  '/': () => new Response('<title>Le Sphérier · Les Sommets</title><form id="form-acces"><input id="acces-email"></form>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
  '/api/referential': () => Response.json(reference),
  '/api/state': () => Response.json({ erreur: 'Identifiant invalide.' }, { status: 400, headers: { 'cache-control': 'no-store' } }),
};
function request(replace = {}) {
  return async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, ORIGIN);
    assert.equal(parsed.search, '');
    assert.equal(parsed.username, '');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(Object.keys(options.headers), ['Accept']);
    assert.equal(options.body, undefined);
    assert(options.signal instanceof AbortSignal);
    assert(samples[parsed.pathname] || (parsed.pathname === '/api/member-route' && replace[parsed.pathname]), 'Unexpected public path');
    return (replace[parsed.pathname] || samples[parsed.pathname])();
  };
}
(async () => {
  const good = await monitor({ fetchImpl: request() });
  assert.equal(good.ok, true);
  assert.equal(good.scope, 'public-read-only');
  assert.equal(good.checks.length, 3);
  const routedPage = () => new Response('<title>Le Sphérier · Les Sommets</title><script src="/member-source-entry.js"></script><form id="form-acces"><input id="acces-email"></form>', { headers: { 'content-type': 'text/html' } });
  const guarded = (extra = {}, cache = 'no-store') => () => Response.json(
    { code: 'invalid_link', erreur: 'Lien personnel invalide.', ...extra }, { status: 400, headers: { 'cache-control': cache } });
  const routed = { '/': routedPage, '/api/state': guarded(), '/api/member-route': guarded() };
  for (const requireRouting of [false, true]) {
    const updated = await monitor({ fetchImpl: request(routed), requireRouting });
    assert.equal(updated.ok, true, 'An anonymous check should recognise the routed package');
    assert.equal(updated.checks.length, 4);
  }
  const premature = await monitor({ fetchImpl: request(), requireRouting: true });
  assert.equal(premature.ok, false, 'The previous version cannot confirm a successful cutover');
  for (const replacement of [
    { '/api/state': samples['/api/state'] },
    { '/api/state': guarded({ code: 'unexpected' }) },
    { '/api/member-route': guarded({ destination: 'https://secret.test' }) },
    { '/api/member-route': guarded({ code: 'member_migrated' }) },
    { '/api/member-route': guarded({}, 'public') },
    { '/api/member-route': () => Response.json({status:'legacy'}) },
    { '/api/member-route': () => new Response(null,{status:404}) },
    { '/api/member-route': () => { throw Error('private'); } },
  ]) {
    const checked = await monitor({ fetchImpl: request({...routed, ...replacement}) });
    assert.equal(checked.ok, false);
    assert(!/secret|private|personnelle/.test(JSON.stringify(checked)));
  }
  const cases = [
    ['/', () => new Response('<html>Netlify Login</html>', { headers: { 'content-type': 'text/html' } }), 'invalid_application'],
    ['/', () => new Response('', { status: 302, headers: { location: 'https://secret.test/private' } }), 'unexpected_http_status'],
    ['/api/referential', () => Response.json({ erreur: 'secret' }, { status: 503 }), 'unexpected_http_status'],
    ['/api/referential', () => new Response('<html>Login</html>', { headers: { 'content-type': 'text/html' } }), 'invalid_content_type'],
    ['/api/referential', () => new Response('private', { headers: { 'content-type': 'application/json' } }), 'invalid_json'],
    ['/api/referential', () => Response.json(null), 'invalid_reference'],
    ['/api/referential', () => Response.json({ ...reference, club: 'autre' }), 'invalid_reference'],
    ['/api/referential', () => Response.json({ ...reference, competencies: reference.competencies.slice(1) }), 'invalid_reference'],
    ['/api/referential', () => Response.json({ ...reference, themes: [] }), 'invalid_reference'],
    ['/api/referential', () => Response.json({ ...reference, competencies: reference.competencies.map(() => ({ id: 'DUPLICATE' })) }), 'invalid_competency_codes'],
    ['/api/referential', () => new Response('secret', { headers: { 'content-length': '3000000' } }), 'response_too_large'],
    ['/api/referential', () => new Response('x'.repeat(2 * 1024 * 1024 + 1)), 'response_too_large'],
    ['/api/referential', () => { throw Error('https://secret.test/?c=private note personnelle'); }, 'request_failed'],
    ['/api/state', () => Response.json({ erreur: 'Identifiant invalide.' }), 'unexpected_http_status'],
    ['/api/state', guarded(), 'invalid_access_guard'],
    ['/api/state', () => Response.json({ erreur: 'Identifiant invalide.' }, { status: 400 }), 'invalid_access_guard'],
    ['/api/state', () => Response.json({ erreur: 'secret', snapshot: { note: 'private' } }, { status: 400, headers: { 'cache-control': 'no-store' } }), 'invalid_access_guard'],
  ];
  for (const [pathname, factory, code] of cases) {
    const result = await monitor({ fetchImpl: request({ [pathname]: factory }) });
    assert.equal(result.ok, false);
    assert.equal(result.checks.find(item => !item.ok).code, code);
    assert(!/secret|private|personnelle/.test(JSON.stringify(result)));
  }
  const timeout = await monitor({ fetchImpl: () => new Promise(() => {}), timeoutMs: 20 });
  assert(timeout.checks.every(check => check.code === 'timeout'));
  let cancelled = false;
  const slowBody = await monitor({ fetchImpl: request({ '/': () => new Response(new ReadableStream({ cancel() { cancelled = true; } })) }), timeoutMs: 20 });
  assert.equal(slowBody.checks[0].code, 'timeout');
  // A body that stalls must also release its stream, not just return a timeout.
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(cancelled, true);
  await assert.rejects(monitor({ timeoutMs: 0, fetchImpl: request() }), /invalid_timeout/);
  await assert.rejects(monitor({ expectedThemes: 0, fetchImpl: request() }), /invalid_counts/);
  const invalidCLI = spawnSync(process.execPath, ['scripts/operations/monitor-lead.js', '--url', 'https://secret.test'], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(invalidCLI.status, 2);
  assert.equal(invalidCLI.stdout, '');
  assert(!invalidCLI.stderr.includes('secret'));
  console.log('operations-monitor-lead: lectures publiques, erreurs, délais et absence de données personnelles OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
