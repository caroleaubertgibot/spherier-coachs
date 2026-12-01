'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { prepare, createAccounts } = require('../scripts/recette/prepare');

(async () => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-netlify-')));
  const savedEnv = { ...process.env };
  const personalId = randomUUID(), accounts = createAccounts({ personalId });
  const target = { environment: 'staging', projectRef: 'a'.repeat(20), siteId: randomUUID(), siteUrl: 'https://spherier-coachs-recette-tests.netlify.app' };
  const handoff = { kind: 'staging', environmentId: accounts.environmentId, projectRef: target.projectRef };
  try {
    Object.assign(process.env, { SPHERIER_ENVIRONMENT: 'staging', SUPABASE_URL: `https://${target.projectRef}.supabase.co`, SUPABASE_SECRET_KEY: 'fake-test-key', SITE_ID: target.siteId, URL: target.siteUrl });
    for (const key of ['NOTION_TOKEN', 'DB_PROSPECTS', 'N8N_SPHERIER_WEBHOOK_URL', 'N8N_SPHERIER_WEBHOOK_SECRET']) delete process.env[key];
    const built = prepare({ destination: path.join(scratch, 'site'), target, accounts, handoff });
    const file = name => fs.readFileSync(path.join(built.directory, name), 'utf8');
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(built.directory, 'node_modules'), 'dir');
    const { zipFunctions } = await import('@netlify/zip-it-and-ship-it');
    const bundles = await zipFunctions(path.join(built.directory, 'netlify/functions'), path.join(scratch, 'bundled'), { basePath: built.directory, archiveFormat: 'none' });
    assert.equal(bundles.length, 12);
    for (const bundle of bundles) assert(fs.existsSync(bundle.path));
    for (const name of ['member-route', 'note', 'state']) {
      const inputs = bundles.find(bundle => bundle.name === name).inputs;
      for (const dep of ['handoff-config.json', 'members-runtime.js', 'staging-config.json', 'staging-netlify-handler.js', 'staging-runtime.js', 'supabase-client.js']) {
        assert(inputs.some(p => p.endsWith('/' + dep)), `${name}: dépendance ${dep} incluse`);
      }
    }
    assert.match(file('netlify.toml'), /from = "\/api\/member-route"/);
    for (const name of ['spherier-v2.html', 'suivi.html']) {
      assert.match(file('public/' + name), /src="\/member-source-entry.js"/);
    }
    assert.match(file('public/spherier-v2.html'), /SpherierSourceReady.then\(\(\)=>\{\s+initialiserProgression\(\);\s+demarrer\(\);/);
    assert(file('public/spherier-followup.js').startsWith('window.SpherierSourceReady.then('));
    for (const name of fs.readdirSync(path.join(built.directory, 'public'))) assert(!file('public/' + name).includes(personalId));

    let route = null, databaseDown = false, clientCreated = 0, sourceReads = 0, businessCalls = 0, race = null;
    const fakeClient = {
      rpc: async () => { sourceReads++; return { data: handoff, error: databaseDown ? 'offline' : null }; },
      from: () => ({ select: () => ({ eq: (_, id) => ({ maybeSingle: async () => ({ data: id === personalId ? route : null }) }) }) }),
    };
    const clientFile = path.join(built.directory, 'supabase-client.js');
    require.cache[clientFile] = { id: clientFile, filename: clientFile, loaded: true, exports: { creerClientServeur: () => { clientCreated++; return fakeClient; } } };
    for (const name of ['referential', 'state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']) {
      const handlerFile = path.join(built.directory, 'server/handlers', name + '.js');
      require.cache[handlerFile] = { id: handlerFile, filename: handlerFile, loaded: true, exports: {
        handler: async () => {
          businessCalls++;
          if (race) {
            route = { status: 'migrating', target_id: personalId, destination_origin: 'https://spherier.astraliscoaching.com' };
            if (race === 'throw') throw Error('SQL freeze');
            return { statusCode: 502, body: 'write refused' };
          }
          return { statusCode: 200, body: JSON.stringify({ ok: true }), headers: { 'Cache-Control': 'public' } };
        },
      } };
    }
    const fn = name => require(path.join(built.directory, 'netlify/functions', name + '.js')).handler;
    const get = (id = personalId) => ({ httpMethod: 'GET', queryStringParameters: { uuid: id }, body: '', isBase64Encoded: true });
    const post = (id = personalId) => ({ httpMethod: 'POST', body: JSON.stringify({ uuid: id, texte: 'Une note' }), headers: { Origin: target.siteUrl, 'Content-Type': 'application/json; charset=utf-8' } });

    const note = fn('note');
    for (const event of [
      { ...post(), headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' } },
      { ...post(), headers: { 'Content-Type': 'text/plain' } },
      { ...post(), body: 'é'.repeat(1000001) },
      { ...post(), isBase64Encoded: true },
      { ...post(), body: 'null' },
      post(randomUUID()), get(),
    ]) assert((await note(event)).statusCode >= 400);
    assert.equal(businessCalls, 0); assert.equal(clientCreated, 0);
    assert.equal((await note({ ...post(), headers: { 'Content-Type': 'text/plain' } })).statusCode, 415);
    assert.equal((await note({ ...post(), body: 'é'.repeat(1000001) })).statusCode, 413);
    assert.equal((await note(get())).statusCode, 405);
    for (const name of ['access', 'prospect-event', 'refresh']) assert.equal((await fn(name)(post())).statusCode, 403);
    assert.equal(clientCreated, 0);
    assert.equal((await fn('member-route')({ ...get(), body: 'e30=' })).statusCode, 400);
    assert.equal((await fn('member-route')({ ...get(), body: {} })).statusCode, 400);
    assert.equal(clientCreated, 0);

    const ok = await note(post());
    assert.equal(ok.statusCode, 200); assert.equal(businessCalls, 1);
    assert.equal(ok.headers['Cache-Control'], 'no-store');
    assert.equal(ok.headers['X-Frame-Options'], 'DENY');
    assert.match(ok.headers['X-Robots-Tag'], /noindex/);
    assert.equal(JSON.parse((await fn('member-route')(get())).body).status, 'legacy');
    assert.equal(JSON.parse((await fn('member-route')({ ...get(), body: null })).body).status, 'legacy');

    for (const status of ['migrating', 'migrated']) {
      route = { status, target_id: personalId, destination_origin: 'https://spherier.astraliscoaching.com' };
      const before = businessCalls;
      for (const name of ['state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']) {
        const result = await fn(name)(['note', 'snapshot'].includes(name) ? post() : get());
        assert.equal(result.statusCode, 428, name);
        assert.equal(JSON.parse(result.body).status, status);
        assert.equal(result.headers.Location, undefined);
      }
      assert.equal(businessCalls, before);
      assert.equal(JSON.parse((await fn('member-route')(get())).body).status, status);
      assert.equal((await note(post(accounts.members[0].id))).statusCode, 200, 'Compte fictif conservé');
    }
    for (const mode of ['return', 'throw']) {
      route = null; race = mode;
      assert.equal((await note(post())).statusCode, 428, 'Transfert engagé pendant la sauvegarde');
    }
    race = null; route = null;
    databaseDown = true;
    const before = businessCalls;
    assert.equal((await note(post())).statusCode, 503);
    assert.equal(businessCalls, before);
    databaseDown = false;
    route = { status: 'migrated', target_id: personalId, destination_origin: 'https://untrusted.example' };
    assert.equal((await fn('member-route')(get())).statusCode, 503);
    const readsBefore = sourceReads;
    process.env.SUPABASE_URL = 'https://wrong-project.supabase.co';
    assert.equal((await note(post())).statusCode, 503);
    assert.equal(sourceReads, readsBefore);
    console.log('Recette Netlify : 12 fonctions empaquetées, contrôle des requêtes, comptes transférés fermés, course de sauvegarde 428 et démarrage des pages protégé : OK');
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    for (const file of Object.keys(require.cache)) if (file.startsWith(scratch + path.sep)) delete require.cache[file];
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
