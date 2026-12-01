const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { PGlite } = require('@electric-sql/pglite');
const { gate, validateEnvironment, validateTarget, PRODUCTION_SITE } = require('../scripts/recette/runtime');
const { prepare } = require('../scripts/recette/prepare');

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-recette-'));
  const target = { environment: 'staging', projectRef: 'a'.repeat(20), siteId: randomUUID(), siteUrl: 'https://spherier-coachs-recette-tests.netlify.app' };
  const env = { SPHERIER_ENVIRONMENT: 'staging', SUPABASE_URL: `https://${target.projectRef}.supabase.co`, SUPABASE_SECRET_KEY: 'fake-test-key', SITE_ID: target.siteId, URL: target.siteUrl };
  let db, other;
  try {
    const built = prepare({ destination: path.join(scratch, 'site'), target });
    const config = JSON.parse(fs.readFileSync(path.join(built.directory, 'staging-config.json')));
    const file = name => fs.readFileSync(path.join(built.directory, name), 'utf8');
    const event = { httpMethod: 'POST', body: JSON.stringify({ uuid: config.members[0].id }) };
    assert.equal(gate('note', event, config, env), null);
    assert.equal(gate('state', { httpMethod: 'GET', queryStringParameters: { uuid: config.members[0].id.toUpperCase() } }, config, env), null);
    assert.equal(gate('referential', { httpMethod: 'GET' }, config, env), null);
    for (const name of ['state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour']) {
      assert.equal(gate(name, { ...event, body: JSON.stringify({ uuid: randomUUID() }) }, config, env).statusCode, 403);
      assert.equal(gate(name, event, config, { ...env, SUPABASE_URL: 'https://another-project.supabase.co' }).statusCode, 503);
      assert.equal(gate(name, event, { ...config, target: null }, env).statusCode, 503);
    }
    for (const [key, value] of [['SPHERIER_ENVIRONMENT', 'production'], ['SITE_ID', PRODUCTION_SITE], ['URL', 'https://spherier-coachs.netlify.app'], ['NOTION_TOKEN', 'accidental-secret'], ['N8N_SPHERIER_WEBHOOK_URL', 'https://invalid.example'], ['SUPABASE_SECRET_KEY', '']]) {
      assert.throws(() => validateEnvironment(target, { ...env, [key]: value }));
    }
    assert.throws(() => validateTarget({ ...target, siteId: PRODUCTION_SITE }));
    assert.throws(() => validateTarget({ ...target, secret: 'must-not-be-copied' }));
    for (const name of ['access', 'prospect-event', 'refresh']) {
      assert.equal(gate(name, event, config, env).statusCode, 403);
      // The deployed function contains no integration code, even if called directly.
      const handler = require(path.join(built.directory, 'netlify/functions', name + '.js')).handler;
      assert.equal((await handler(event)).statusCode, 403);
      assert(!fs.existsSync(path.join(built.directory, 'server/handlers', name + '.js')));
    }
    for (const body of ['null', '[]', '{', '{}']) assert.equal(gate('note', { ...event, body }, config, env).statusCode, 403);
    assert.equal(gate('note', { ...event, isBase64Encoded: true }, config, env).statusCode, 400);
    assert(!fs.existsSync(path.join(built.directory, 'prospects-notion.js')));
    assert(!fs.existsSync(path.join(built.directory, '.env')));
    assert.equal(Object.keys(JSON.parse(file('data/staging-reference.json'))).includes('members'), false);
    assert.equal(JSON.parse(file('data/staging-reference.json')).bookingUrl, '/reservation-recette.html');
    assert.match(file('public/suivi.html'), /recette-banner/);
    assert.match(file('netlify.toml'), /X-Robots-Tag/);
    assert.match(file('public/robots.txt'), /Disallow: \//);
    // Package the actual server code with Netlify's bundler, including JSON and
    // shared modules. No mocked persistence or remote calls are used here.
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(built.directory, 'node_modules'), 'dir');
    const { zipFunctions } = await import('@netlify/zip-it-and-ship-it');
    const packaged = await zipFunctions(path.join(built.directory, 'netlify/functions'), path.join(scratch, 'bundled'), { basePath: built.directory, archiveFormat: 'none' });
    assert.equal(packaged.length, 11);
    for (const entry of packaged) assert(entry.path && fs.existsSync(entry.path));
    // No fake key needed by the build itself; keys may remain functions-only.
    const buildEnv = { ...env, SUPABASE_SECRET_KEY: '' };
    execFileSync(process.execPath, ['verify-artifact.js'], { cwd: built.directory, env: buildEnv, stdio: 'pipe' });
    fs.appendFileSync(path.join(built.directory, 'public/suivi.html'), '<!-- unexpected change -->');
    assert.throws(() => execFileSync(process.execPath, ['verify-artifact.js'], { cwd: built.directory, env: buildEnv, stdio: 'pipe' }));
    assert.throws(() => prepare({ destination: built.directory, target }), /existe déjà/);

    db = new PGlite();
    await db.exec('create role service_role bypassrls;create role anon;create role authenticated;');
    await db.exec(file('admin/01-initialiser-base-vide.sql'));
    const before = (await db.exec(file('admin/empreintes.sql'))).find(r => r.rows?.[0]?.table_name).rows;
    assert.deepEqual((await db.query('select count(*)::int as n from snapshots')).rows, [{ n: 2 }]);
    assert.deepEqual((await db.query('select count(*)::int as n from notes')).rows, [{ n: 6 }]);
    await assert.rejects(db.exec(file('admin/01-initialiser-base-vide.sql')), /Initialisation refusée/);
    await db.exec('rollback');
    await db.exec(file('admin/02-migrer-recette.sql'));
    await db.exec(file('admin/02-migrer-recette.sql'));
    const after = (await db.exec(file('admin/empreintes.sql'))).find(r => r.rows?.[0]?.table_name).rows;
    assert.deepEqual(after, before);
    await db.exec(file('admin/controle-schema.sql'));
    // A personal account is private, empty on creation and stable across builds.
    // Technical examples must never seed, list or reset this member's work.
    const personalId = randomUUID();
    const accounts = { environmentId: config.environmentId, members: [...config.members, { id: personalId, label: 'Compte personnel privé', profile: 'personal' }] };
    const next = prepare({ destination: path.join(scratch, 'next-version'), target, accounts });
    const nextConfig = JSON.parse(fs.readFileSync(path.join(next.directory, 'staging-config.json')));
    assert.equal(next.environmentId, built.environmentId);
    assert.notEqual(next.buildId, built.buildId);
    for (const publicFile of fs.readdirSync(path.join(next.directory, 'public'))) {
      assert(!fs.readFileSync(path.join(next.directory, 'public', publicFile), 'utf8').includes(personalId), `Lien privé absent de ${publicFile}`);
    }
    assert(!fs.readFileSync(path.join(next.directory, 'admin/01-initialiser-base-vide.sql'), 'utf8').includes(personalId));
    assert.equal(gate('note', { ...event, body: JSON.stringify({ uuid: personalId }) }, nextConfig, env), null);
    const code = JSON.parse(file('data/staging-reference.json')).competencies[0].id;
    await db.query('select save_spherier_note_v2($1,$2,$3,$4)', [personalId, code, 'Travail personnel à conserver entre les versions.', null]);
    await db.query('select save_spherier_snapshot($1,$2,$3,$4)', [personalId, null, 'Mon audit', JSON.stringify({ referential_version: 1, levels: { [code]: 2 } })]);
    const personalBefore = (await db.exec(file('admin/empreintes.sql'))).find(r => r.rows?.[0]?.table_name).rows;
    await db.exec(fs.readFileSync(path.join(next.directory, 'admin/02-migrer-recette.sql'), 'utf8'));
    assert.deepEqual((await db.exec(file('admin/empreintes.sql'))).find(r => r.rows?.[0]?.table_name).rows, personalBefore);
    const third = prepare({ destination: path.join(scratch, 'third-version'), target, accounts });
    assert.deepEqual(third.members, next.members);
    assert.throws(() => prepare({ destination: path.join(scratch, 'invalid-accounts'), accounts: { ...accounts, members: [...accounts.members, accounts.members[0]] } }), /Registre de comptes invalide/);
    // Even a SQL client that continues after an error cannot migrate another DB.
    other = new PGlite();
    await other.exec('create role service_role bypassrls;create role anon;create role authenticated;');
    await other.exec('create table public.notes(id uuid primary key,client_id uuid,code text,texte text);create table public.snapshots(id uuid primary key,client_id uuid,blob jsonb,cree_le timestamptz);');
    const transactions = file('admin/02-migrer-recette.sql').split(/(?=-- 20\d{6}_)/).slice(1);
    assert.equal(transactions.length, 6);
    for (const migration of transactions) {
      await assert.rejects(other.exec(migration), /spherier_recette/);
      await other.exec('rollback');
    }
    assert.equal((await other.query("select count(*)::int n from information_schema.columns where table_name='notes' and column_name='revision'")).rows[0].n, 0);
    console.log('Recette isolée : destinations, intégrations coupées, migrations protégées, 11 fonctions empaquetées, compte personnel privé et données conservées entre versions : OK');
  } finally {
    await db?.close(); await other?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
