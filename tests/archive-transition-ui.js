'use strict';
// Exercise the assembled archive transition, including its generated functions,
// with fictional accounts. Only the local in-memory fixture receives requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID, createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { chromium, webkit } = require('playwright');
const { startPreview } = require('../design/serve-lead-magnet');
const { prepareLegacy } = require('../members/prepare');
const { mappingHash } = require('../members/archive-routing');
const { verifyPackage } = require('../scripts/netlify/verify-package');

const destination = 'https://spherier-coachs-membres-pyxis.netlify.app';
const sourceId = randomUUID(), targetId = randomUUID();
const source = {
  kind: 'legacy', environmentId: randomUUID(), projectRef: 'a'.repeat(20),
  siteUrl: 'https://spherier-coachs.netlify.app', destinationOrigins: [destination],
  archiveRouting: {
    mode: 'verified-export', destinationOrigin: destination, draftPolicy: 'server',
    mappings: [{ sourceId, targetId }],
    verification: {
      kind: 'archive-import-active', batchId: randomUUID(),
      checkedAt: '2026-12-01T13:00:00Z', exportedAt: '2026-11-30T18:48:31.686Z',
      exportSha256: 'a'.repeat(64),
    },
  },
};
source.archiveRouting.verification.mappingSha256 = mappingHash(source.archiveRouting.mappings);
const pass = Symbol('local fixture');

function assembledHandler(directory, name) {
  const file = path.join(directory, 'netlify/functions', name + '.js');
  const localRequire = createRequire(file), exports = {};
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    exports,
    require: dependency => {
      if (dependency === '../../supabase-client') return {
        creerClientServeur: () => new Proxy({}, { get() { throw Error('A source database was contacted'); } }),
      };
      if (dependency.startsWith('../../server/handlers/')) return { handler: async () => ({ statusCode: 200, body: pass }) };
      return localRequire(dependency);
    },
  }, { filename: file });
  return exports.handler;
}

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-archive-integrated-'));
  let browser;
  try {
    const built = prepareLegacy({ source, destination: path.join(scratch, 'package') });
    assert.equal(verifyPackage(built.directory).kind, 'lead-magnet');
    assert(!fs.existsSync(path.join(built.directory, 'admin/source-barrier.sql')));
    assert(!fs.existsSync(path.join(built.directory, 'public/suivi.html')));
    const manifest = JSON.parse(fs.readFileSync(path.join(built.directory, 'manifest.json')));
    for (const [file, hash] of Object.entries(manifest.files)) {
      assert.equal(createHash('sha256').update(fs.readFileSync(path.join(built.directory, file))).digest('hex'), hash);
    }
    const handlers = Object.fromEntries(['member-route', 'state', 'snapshot', 'note'].map(name => [name, assembledHandler(built.directory, name)]));
    const browserName = process.env.BROWSER || 'chromium';
    browser = await (browserName === 'webkit' ? webkit : chromium).launch();
    for (const viewport of [{ width: 390, height: 844 }, { width: 1366, height: 768 }]) {
      const fixture = await startPreview();
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      const errors = [], requests = [], missingAssets = [];
      try {
        await context.route('**/*', async route => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin === destination) {
            assert.equal(url.pathname, '/');
            assert.equal(url.searchParams.get('c'), targetId);
            return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="fr"><body><h1>Espace membre fictif</h1></body></html>' });
          }
          if (url.origin !== fixture.url) return route.abort();
          if (url.pathname.startsWith('/api/')) {
            requests.push({ path: url.pathname, method: request.method() });
            const handler = handlers[url.pathname.slice(5)];
            if (handler) {
              const result = await handler({ httpMethod: request.method(), queryStringParameters: Object.fromEntries(url.searchParams), body: request.postData() });
              if (result.body !== pass) return route.fulfill({ status: result.statusCode, headers: result.headers, body: result.body });
            }
            // Every personal request reaching this server uses its fictional user.
            return route.continue();
          }
          const filename = ['/', '/spherier-v2.html'].includes(url.pathname) ? 'spherier-v2.html' : url.pathname.slice(1);
          const file = path.join(built.directory, 'public', filename);
          if (!filename.includes('..') && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
          missingAssets.push(url.pathname);
          return route.fulfill({ status: 404, body: 'Missing packaged asset' });
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(fixture.url);
        await page.locator('#acces-prenom').waitFor({ state: 'visible' });
        assert.equal(await page.locator('html').getAttribute('data-preview-theme'), 'clair');
        await page.locator('#acces-prenom').fill('Essai');
        await page.locator('#acces-email').fill('essai@example.test');
        await page.locator('#acces-consentement').check();
        await page.locator('#acces-submit').click();
        await page.locator('#portail-confirmation').waitFor({ state: 'visible' });
        assert(requests.some(r => r.path === '/api/access' && r.method === 'POST'));

        await page.goto(fixture.url + '/?c=' + fixture.user);
        await page.locator('body[data-pret="oui"]').waitFor();
        assert.equal(await page.locator('[data-destination], [data-open-lexique]').count(), 0);
        const competency = fixture.reference.competencies[0];
        const theme = fixture.reference.themes.find(t => t.id === competency.theme);
        const dimensionId = fixture.reference.dimensions.find(d => d.name === theme.dimension).id;
        const openCompetency = async () => {
          await page.locator(`.ciel-dimension[data-ouvrir="${dimensionId}"]`).click();
          const themeNode = page.locator(`[data-dimension="${dimensionId}"] .theme[data-theme="${theme.id}"]`);
          await themeNode.focus();
          await page.keyboard.press('Enter');
          await page.locator(`.comp-item[data-competence="${competency.id}"]`).click();
        };
        await openCompetency();
        await page.locator('#note-entete').click();
        await page.locator('#note-champ').fill('Note fictive préservée avec la transition archive.');
        await page.locator('#note-btn').click();
        await page.waitForFunction(() => document.querySelector('#note-etat').textContent.includes('Enregistrée'));
        assert.equal(fixture.notes[competency.id].texte, 'Note fictive préservée avec la transition archive.');
        const answerSaved = page.waitForResponse(response => response.url().endsWith('/api/snapshot') && response.status() === 201);
        await page.locator('.marche[data-niveau="2"]').click();
        await answerSaved;
        await page.locator('#lead-answer-panel-status').filter({hasText: 'Réponses enregistrées'}).waitFor();
        await page.locator('#panneau-fermer').click();
        await page.locator('#voile').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !document.querySelector('#barre').classList.contains('visible'));
        await page.reload();
        await page.locator('body[data-pret="oui"]').waitFor();
        await openCompetency();
        assert.equal(await page.locator('.marche[data-niveau="2"]').getAttribute('aria-pressed'), 'true');
        if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
        assert.equal(await page.locator('#note-champ').inputValue(), fixture.notes[competency.id].texte);

        // A tab already open during the cutover must not report successful writes.
        const writesBefore = fixture.events.length;
        for (const endpoint of ['note', 'snapshot']) {
          const refused = await page.evaluate(async ({ endpoint, sourceId, code }) => {
            const response = await fetch('/api/' + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uuid: sourceId, code, texte: 'Brouillon fictif', levels: { [code]: 1 } }) });
            return { status: response.status, data: await response.json() };
          }, { endpoint, sourceId, code: competency.id });
          assert.equal(refused.status, 428);
          assert.equal(refused.data.status, 'migrated');
          assert.equal(refused.data.destination, destination + '/?c=' + targetId);
        }
        assert.equal(fixture.events.length, writesBefore);
        const key = `spherier-v2-note-${sourceId}-${competency.id}`;
        await page.evaluate(key => localStorage.setItem(key, 'Brouillon fictif resté sur l’ancien domaine'), key);
        const personalBefore = requests.filter(r => ['/api/state', '/api/snapshot', '/api/note'].includes(r.path)).length;
        await page.goto(fixture.url + '/?c=' + sourceId);
        await page.waitForURL(destination + '/?c=' + targetId);
        assert.equal(requests.filter(r => ['/api/state', '/api/snapshot', '/api/note'].includes(r.path)).length, personalBefore, 'the legacy app does not boot before redirecting');
        const state = await context.storageState();
        assert.equal(state.origins.find(o => o.origin === fixture.url).localStorage.find(item => item.name === key).value, 'Brouillon fictif resté sur l’ancien domaine');
        assert(!state.origins.find(o => o.origin === destination)?.localStorage.some(item => item.name === key));
        assert.equal(context.pages().length, 1);
        assert.deepEqual(errors, []);
        assert.deepEqual(missingAssets.filter(name => name !== '/favicon.ico'), [], 'all application assets come from the assembled package');
        assert(requests.every(request => ['/api/member-route', '/api/referential', '/api/access', '/api/prospect-event', '/api/state', '/api/note', '/api/snapshot'].includes(request.path)), 'no member-only API added to the lead magnet');
        console.log(`Transition archive assemblée ${browserName} ${viewport.width}×${viewport.height} : inscription simulée, réponse/note prospect conservées, anciennes écritures 428, redirection membre et brouillon local conservé : OK`);
      } finally {
        await context.close();
        await fixture.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
