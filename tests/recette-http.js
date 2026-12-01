const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { prepare, createAccounts } = require('../scripts/recette/prepare');
const { validateTarget, validateEnvironment } = require('../scripts/recette/runtime');

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-cloudron-'));
  let server;
  try {
    const target = { hosting: 'cloudron', environment: 'staging', projectRef: 'a'.repeat(20), siteUrl: 'https://spherier-recette.astraliscoaching.com' };
    const env = { SPHERIER_ENVIRONMENT: 'staging', CLOUDRON_APP_ORIGIN: target.siteUrl, SUPABASE_URL: `https://${target.projectRef}.supabase.co`, SUPABASE_SECRET_KEY: 'test-only' };
    for (const url of ['https://pilotage.astraliscoaching.com', 'https://spherier-coachs.netlify.app', 'http://spherier-recette.astraliscoaching.com']) assert.throws(() => validateTarget({ ...target, siteUrl: url }));
    for (const changed of [{ CLOUDRON_APP_ORIGIN: 'https://another.example' }, { SITE_ID: randomUUID() }, { SUPABASE_URL: 'https://another.supabase.co' }, { NOTION_TOKEN: 'accidental' }]) assert.throws(() => validateEnvironment(target, { ...env, ...changed }));
    const personalId = randomUUID();
    const accounts=createAccounts({personalId});
    const handoff={kind:'staging',environmentId:accounts.environmentId,projectRef:target.projectRef};
    const built = prepare({ destination: path.join(scratch, 'app'), target, accounts, handoff });
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(built.directory, 'node_modules'), 'dir');
    const file = name => fs.readFileSync(path.join(built.directory, name), 'utf8');
    const manifest = JSON.parse(file('CloudronManifest.json'));
    assert.deepEqual(manifest.addons.proxyAuth, { path: '/', basicAuth: false, supportsBearerAuth: false });
    assert(!file('Dockerfile').includes('SUPABASE_SECRET_KEY'));
    assert(!file('public/recette.html').includes(personalId));
    assert.equal(JSON.parse(file('http-headers.json'))['X-Frame-Options'], 'DENY');
    // A handler records the translated request, so the HTTP boundary is exercised
    // without sending member information to an external database.
    fs.writeFileSync(path.join(built.directory, 'server/handlers/note.js'), `exports.handler=async event=>({statusCode:201,headers:{'Content-Type':'application/json'},body:JSON.stringify(event)});`);
    const { createServer } = require(path.join(built.directory, 'http-server'));
    let route=null;
    const handoffClient={rpc:async()=>({data:handoff}),from:()=>({select:()=>({eq:(_,id)=>({maybeSingle:async()=>({data:id===personalId?route:null})})})})};
    server = createServer({ root: built.directory, env, handoffClient });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const route of ['/', '/suivi', '/spherier-design.css', '/spherier-note-store.js', '/version.txt']) {
      const r = await fetch(origin + route); assert.equal(r.status, 200, route);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.match(r.headers.get('x-robots-tag'), /noindex/);
    }
    for (const route of ['/staging-config.json', '/manifest.json', '/http-server.js', '/.env', '/admin/01-initialiser-base-vide.sql', '/%2e%2e%2fpackage.json', '/api/not-a-function']) assert.equal((await fetch(origin + route)).status, 404, route);
    const ref = await (await fetch(origin + '/api/referential')).json();
    assert.equal(ref.competencies.length, 192);
    assert.equal((await fetch(origin + '/api/state?uuid=' + randomUUID())).status, 403);
    for (const route of ['/api/access', '/.netlify/functions/refresh', '/api/prospect-event']) assert.equal((await fetch(origin + route)).status, 403);
    const body = JSON.stringify({ uuid: personalId, texte: 'Écoute et progrès\nDeuxième ligne.', base_revision: 2 });
    const post = { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: target.siteUrl }, body };
    const saved = await fetch(origin + '/api/note?extra=bonjour', post);
    assert.equal(saved.status, 201);
    const translated = await saved.json();
    assert.equal(translated.httpMethod, 'POST'); assert.equal(translated.body, body);
    assert.equal(translated.queryStringParameters.extra, 'bonjour');
    assert.equal(translated.isBase64Encoded, false);
    assert.equal((await fetch(origin + '/api/note', { ...post, headers: { ...post.headers, Origin: 'https://another.example' } })).status, 403);
    assert.equal((await fetch(origin + '/api/note', { ...post, headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await fetch(origin + '/api/note', { ...post, body: 'x'.repeat(2000001) })).status, 413);
    assert.equal((await fetch(origin + '/suivi', { method: 'HEAD' })).headers.get('content-type'), 'text/html; charset=utf-8');
    for(const status of ['migrating','migrated']){
      route={status,target_id:personalId,destination_origin:'https://spherier.astraliscoaching.com'};
      assert.match(await(await fetch(origin+'/?c='+personalId)).text(),/member-source-entry/);
      assert.match(await(await fetch(origin+'/suivi?c='+personalId)).text(),/member-source-entry/);
      assert.equal((await fetch(origin+'/api/note',post)).status,428);
      assert.equal((await fetch(origin+'/api/state?uuid='+personalId)).status,428);
      assert.equal((await(await fetch(origin+'/api/member-route?uuid='+personalId)).json()).status,status);
      assert.equal((await fetch(origin+'/api/note',{...post,body:JSON.stringify({uuid:accounts.members[0].id,texte:'Compte fictif intact'})})).status,201);
    }
    assert.equal((await fetch(origin+'/api/member-route?uuid='+randomUUID())).status,403);
    assert.equal((await fetch(origin+'/handoff-config.json')).status,404);
    route=null;
    delete env.SUPABASE_SECRET_KEY;
    assert.equal((await fetch(origin + '/api/state?uuid=' + personalId)).status, 503);
    assert.equal((await fetch(origin + '/health')).status, 200);
    console.log('Recette Cloudron : routes réelles, fichiers privés inaccessibles, garde Supabase, SSO prévu, limites et origines vérifiées : OK');
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
