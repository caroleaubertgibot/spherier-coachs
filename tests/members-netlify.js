'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { prepareMembers } = require('../members/prepare');
const { validateTarget, validateEnvironment, ORIGIN } = require('../members/runtime');

(async () => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-members-netlify-')));
  const originalEnv = { ...process.env }, originalError = console.error;
  const target = { hosting: 'netlify', environment: 'members-production', environmentId: randomUUID(), projectRef: 'b'.repeat(20), sourceProjectRefs: ['a'.repeat(20)], siteId: randomUUID(), siteUrl: 'https://spherier-coachs-membres-tests.netlify.app' };
  try {
    const env = { SPHERIER_ENVIRONMENT: 'members-production', CLUB: 'coachs', SITE_ID: target.siteId, URL: target.siteUrl, SUPABASE_URL: `https://${target.projectRef}.supabase.co`, SUPABASE_SECRET_KEY: 'private-fake-key-never-published' };
    validateEnvironment(target, env);
    for (const siteUrl of [ORIGIN, 'https://evil.example', target.siteUrl + '.evil.example', target.siteUrl + '/', target.siteUrl + ':8443']) assert.throws(() => validateTarget({ ...target, siteUrl }));
    for (const changes of [{ siteId: '' }, { hosting: 'unknown' }, { projectRef: 'a'.repeat(20) }, { projectRef: 'ihhzqxtdtnvnyejtceeo' }]) assert.throws(() => validateTarget({ ...target, ...changes }));
    for (const key of ['SITE_ID', 'URL', 'SUPABASE_URL', 'SPHERIER_ENVIRONMENT', 'CLUB']) assert.throws(() => validateEnvironment(target, { ...env, [key]: 'wrong' }));
    for (const key of ['CLOUDRON_APP_ORIGIN', 'DB_PROSPECTS', 'N8N_SPHERIER_WEBHOOK_URL']) assert.throws(() => validateEnvironment(target, { ...env, [key]: 'unexpected' }));
    for (const key of ['CLOUDRON_APP_ORIGIN', 'DB_PROSPECTS', 'N8N_SPHERIER_WEBHOOK_URL', 'N8N_SPHERIER_WEBHOOK_SECRET']) delete process.env[key];
    Object.assign(process.env, env);

    const built = prepareMembers({ target, destination: path.join(scratch, 'site') });
    const read = file => fs.readFileSync(path.join(built.directory, file), 'utf8');
    assert(!fs.existsSync(path.join(built.directory, 'CloudronManifest.json')));
    assert(!fs.existsSync(path.join(built.directory, 'Dockerfile')));
    assert.match(read('netlify.toml'), /publish = "public"/);
    assert.match(read('netlify.toml'), /Referrer-Policy = "no-referrer"/);
    assert.match(read('netlify.toml'), /command = "node verify-artifact.js"/);
    for (const page of ['spherier-v2.html', 'suivi.html']) assert.match(read('public/' + page), /location.replace\("\/members-welcome.html"\)/);
    for (const file of fs.readdirSync(path.join(built.directory, 'public'))) {
      assert(!read('public/' + file).includes(env.SUPABASE_SECRET_KEY));
      assert(!read('public/' + file).includes(target.environmentId));
      assert(!read('public/' + file).includes('/api/prospect-event'), 'Suivi prospect dans le paquet membres : ' + file);
    }
    execFileSync(process.execPath, ['verify-artifact.js'], { cwd: built.directory, stdio: 'pipe' });
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(built.directory, 'node_modules'), 'dir');
    const { zipFunctions } = await import('@netlify/zip-it-and-ship-it');
    const bundles = await zipFunctions(path.join(built.directory, 'netlify/functions'), path.join(scratch, 'bundled'), { basePath: built.directory, archiveFormat: 'none' });
    assert.equal(bundles.length, 11);
    for (const bundle of bundles) {
      for (const name of ['members-config.json', 'runtime.js', 'netlify-handler.js']) assert(bundle.inputs.some(input => input.endsWith('/' + name)));
    }

    const member = randomUUID();
    let active = true, offline = false, mismatch = false, clientCalls = 0, databaseReads = 0, businessCalls = 0, failHandler = false;
    const client = {
      rpc: async () => { databaseReads++; return { data: { environmentId: mismatch ? randomUUID() : target.environmentId, projectRef: target.projectRef }, error: offline ? 'offline' : null }; },
      from: table => { assert.equal(table, 'member_access'); return { select: () => ({ eq: (_, uuid) => ({ maybeSingle: async () => ({ data: uuid === member ? { status: active ? 'active' : 'suspended' } : null }) }) }) }; },
    };
    const clientPath = path.join(built.directory, 'supabase-client.js');
    require.cache[clientPath] = { id: clientPath, filename: clientPath, loaded: true, exports: { creerClientServeur: () => { clientCalls++; return client; } } };
    for (const name of ['referential', 'state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']) {
      const handlerPath = path.join(built.directory, 'server/handlers', name + '.js');
      require.cache[handlerPath] = { id: handlerPath, filename: handlerPath, loaded: true, exports: { handler: async () => {
        businessCalls++;
        if (failHandler) throw Error('private detail must not escape');
        return { statusCode: 200, body: '{}', headers: { 'Cache-Control': 'public' } };
      } } };
    }
    const fn = name => require(path.join(built.directory, 'netlify/functions', name + '.js')).handler;
    const get = (id = member) => ({ httpMethod: 'GET', queryStringParameters: { uuid: id }, body: '', isBase64Encoded: true });
    const post = (id = member) => ({ httpMethod: 'POST', headers: { Origin: target.siteUrl, 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: id, texte: 'Texte fictif' }) });
    const note = fn('note');
    for (const [event, expected] of [
      [get(), 405], [{ ...post(), headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' } }, 403],
      [{ ...post(), headers: { 'Content-Type': 'text/plain' } }, 415], [{ ...post(), body: 'é'.repeat(1000001) }, 413],
      ...['null', '[]', '{', '"string"', '1'].map(body => [{ ...post(), body }, 400]),
      [{ ...post(), body: {} }, 400], [{ ...post(), isBase64Encoded: true }, 400], [{ ...post(), body: '{}' }, 403],
    ]) assert.equal((await note(event)).statusCode, expected);
    for (const name of ['access', 'refresh', 'prospect-event']) assert.equal((await fn(name)(post())).statusCode, 403);
    assert.equal(clientCalls, 0); assert.equal(businessCalls, 0);
    assert.equal((await fn('state')({ ...get(), body: 'e30=' })).statusCode, 400);
    assert.equal((await fn('state')({ ...get(), body: {} })).statusCode, 400);
    assert.equal(clientCalls, 0);
    for (const name of ['state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']) {
      const event = ['note', 'snapshot'].includes(name) ? post() : get();
      let result = await fn(name)(event);
      assert.equal(result.statusCode, 200, name);
      assert.equal(result.headers['Cache-Control'], 'no-store');
      assert.equal(result.headers['Referrer-Policy'], 'no-referrer');
      const before = businessCalls;
      active = false; assert.equal((await fn(name)(event)).statusCode, 403); active = true;
      const stranger = ['note', 'snapshot'].includes(name) ? post(randomUUID()) : get(randomUUID());
      assert.equal((await fn(name)(stranger)).statusCode, 403);
      assert.equal(businessCalls, before, 'aucune donnée sans accès actif');
    }
    for (const name of ['journal', 'tour']) assert.equal((await fn(name)(post())).statusCode, 200);
    assert.equal((await fn('state')({ ...get(), body: null })).statusCode, 200);
    offline = true; assert.equal((await note(post())).statusCode, 503); offline = false;
    mismatch = true; assert.equal((await fn('referential')(get())).statusCode, 503); mismatch = false;
    failHandler = true;
    const error = await note(post()); assert.equal(error.statusCode, 503); assert(!error.body.includes('private detail'));
    failHandler = false;
    const before = databaseReads;
    process.env.SITE_ID = randomUUID(); assert.equal((await note(post())).statusCode, 503);
    assert.equal(databaseReads, before, 'mauvais site refusé avant tout accès externe');
    console.log('Membres Netlify : 11 fonctions empaquetées, site/base vérifiés, accès actifs requis, APIs publiques désactivées, requêtes et erreurs protégées : OK');
  } finally {
    console.error = originalError;
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    for (const file of Object.keys(require.cache)) if (file.startsWith(scratch + path.sep)) delete require.cache[file];
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
