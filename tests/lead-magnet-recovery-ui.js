'use strict';
// Recovery on the assembled historical product. Fixture data stays in RAM;
// no Notion, email, real database or remote browser request is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const { startPreview } = require('../design/serve-lead-magnet');
const { prepareLegacy } = require('../members/prepare');
const { mappingHash } = require('../members/archive-routing');

const destination = 'https://spherier-coachs-membres-pyxis.netlify.app';
const source = {
  kind: 'legacy', environmentId: randomUUID(), projectRef: 'a'.repeat(20),
  siteUrl: 'https://spherier-coachs.netlify.app', destinationOrigins: [destination],
  archiveRouting: {
    mode: 'verified-export', destinationOrigin: destination, draftPolicy: 'server',
    mappings: [{ sourceId: randomUUID(), targetId: randomUUID() }],
    verification: {
      kind: 'archive-import-active', batchId: randomUUID(),
      checkedAt: '2026-12-10T10:00:00Z', exportedAt: '2026-11-30T18:48:31.686Z', exportSha256: 'a'.repeat(64),
    },
  },
};
source.archiveRouting.verification.mappingSha256 = mappingHash(source.archiveRouting.mappings);
const first = 'FON-01-01', second = 'FON-01-02';
const clone = value => JSON.parse(JSON.stringify(value));
const state = levels => ({ levels, current: [], later: [], priorites: { themes: {}, dimensions: {}, classement: [] } });
const waitUntil = async (test, label) => {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await test()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(label);
};
// Intentionally construct the persisted contract independently of pack(): a
// recovery regression must not disappear because both producer and test changed.
const storedDraft = (base, levels, snapshotId) => ({
  ...state(levels), base: clone(base), baseSnapshotId: snapshotId,
  draftFormat: 2, navigationOnly: false, passees: [], derniere: null, le: 1,
});

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-lead-recovery-'));
  let browser;
  try {
    const built = prepareLegacy({ source, destination: path.join(scratch, 'package') });
    const browserName = process.env.BROWSER || 'chromium';
    browser = await (browserName === 'webkit' ? webkit : chromium).launch();
    async function scenario(label, run, { unavailableStorage = false, expectedSnapshotWrites = 0 } = {}) {
      const fixture = await startPreview();
      const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      const browserWrites = [], errors = [], dialogs = [], missingAssets = [];
      try {
        const key = 'spherier-v2-brouillon-' + fixture.user;
        if (unavailableStorage) await context.addInitScript(() => {
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key.startsWith('spherier-v2-brouillon-')) throw Error('Fixture: storage unavailable');
            return original.call(this, key, value);
          };
        });
        await context.route('**/*', async route => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== fixture.url) return route.abort();
          if (url.pathname === '/__fixture_storage') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="fr"><body>Préparation fictive</body></html>' });
          if (url.pathname === '/api/member-route') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 'legacy' }) });
          if (url.pathname.startsWith('/api/')) {
            if (request.method() !== 'GET' && ['/api/snapshot', '/api/note'].includes(url.pathname)) browserWrites.push({ path: url.pathname, body: request.postDataJSON() });
            return route.continue();
          }
          const filename = ['/', '/spherier-v2.html'].includes(url.pathname) ? 'spherier-v2.html' : url.pathname.slice(1);
          const file = path.join(built.directory, 'public', filename);
          if (!filename.includes('..') && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
          if (filename !== 'favicon.ico') missingAssets.push(filename);
          return route.fulfill({ status: 404, body: '' });
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', async dialog => { dialogs.push(dialog.type()); await dialog.dismiss(); });
        const load = async () => {
          await page.goto(fixture.url + '/?c=' + fixture.user);
          await page.locator('body[data-pret="oui"]').waitFor();
        };
        const seed = async (draft, notes = {}) => {
          await page.goto(fixture.url + '/__fixture_storage');
          await page.evaluate(({ key, draft, notes }) => {
            localStorage.setItem(key, JSON.stringify(draft));
            for (const [noteKey, value] of Object.entries(notes)) localStorage.setItem(noteKey, value);
          }, { key, draft, notes });
        };
        const saveServer = async levels => {
          const response = await context.request.post(fixture.url + '/api/snapshot', { data: {
            uuid: fixture.user, referential_version: fixture.reference.version,
            base_snapshot_id: fixture.latestSnapshot()?.id || null, client_save_id: randomUUID(),
            ...state(levels), selections: { current: [], later: [] }, audit: { passees: [], derniere: null },
          } });
          assert.equal(response.status(), 201, 'server fixture accepts the setup');
          return (await response.json()).snapshot;
        };
        const open = async code => {
          if (await page.locator('#voile').isVisible()) {
            await page.locator('#panneau-fermer').click();
            await page.locator('#voile').waitFor({ state: 'hidden' });
          }
          const competency = fixture.reference.competencies.find(item => item.id === code);
          const theme = fixture.reference.themes.find(item => item.id === competency.theme);
          const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
          const dimensionButton = page.locator(`.ciel-dimension[data-ouvrir="${dimension.id}"]`);
          if (await dimensionButton.isVisible()) await dimensionButton.click();
          const themeButton = page.locator(`[data-dimension="${dimension.id}"] .theme[data-theme="${theme.id}"]`);
          await themeButton.focus();
          await page.keyboard.press('Enter');
          await page.locator(`.comp-item[data-competence="${code}"]`).click();
          await page.locator('#note-entete').waitFor();
        };
        const rendered = async (code, level) => {
          await open(code);
          const selected = page.locator('.marche[aria-pressed="true"]');
          assert.equal(await selected.count(), level === 0 ? 0 : 1, code + ' selected answer count');
          if (level !== 0) assert.equal(await selected.getAttribute('data-niveau'), String(level), code + ' rendered answer');
        };
        const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
        const waitSaved = async levels => {
          await waitUntil(() => {
            const current = fixture.latestSnapshot();
            return current && Object.entries(levels).every(([code, value]) => (current.blob.levels[code] || 0) === value);
          }, 'the independently recovered answer must be saved automatically');
        };
        await run({ fixture, context, page, key, load, seed, saveServer, open, rendered, stored, browserWrites, waitSaved });
        assert.equal(browserWrites.length, expectedSnapshotWrites, 'only independently recovered changes may be saved');
        assert(browserWrites.every(write => write.path === '/api/snapshot'), 'recovery never touches notes');
        assert.deepEqual(errors, []);
        assert.deepEqual(dialogs, [], 'no comparison or recovery confirmation is introduced');
        assert.deepEqual(missingAssets, [], 'all application assets must come from the assembled package');
        console.log(`Reprise lead magnet ${browserName} : ${label} : OK`);
      } finally {
        await context.close();
        await fixture.close();
      }
    }

    await scenario('signet créé par navigation, réponse serveur plus récente conservée', async ({ fixture, page, load, saveServer, rendered, stored }) => {
      await load();
      const competency = fixture.reference.competencies.find(item => item.id === first);
      const theme = fixture.reference.themes.find(item => item.id === competency.theme);
      const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
      await page.locator('#audit-cta').click();
      await page.locator(`[data-choix-dimension="${dimension.id}"]`).click();
      await page.locator(`[data-evaluer-theme="${theme.id}"]`).click();
      await page.locator('body[data-panneau="situer"]').waitFor();
      const bookmark = await stored();
      assert(bookmark.derniere);
      assert.equal(bookmark.navigationOnly, true);
      assert.equal(bookmark.draftFormat, 2);
      assert.equal(bookmark.baseSnapshotId, null);
      assert.equal(bookmark.base.levels[first] ?? 0, 0);
      const remote = await saveServer({ [first]: 3 });
      await page.reload();
      await page.locator('body[data-pret="oui"]').waitFor();
      assert(!await page.locator('#barre').isVisible());
      assert(!await page.getByText('Tes modifications ont été retrouvées.', { exact: true }).isVisible());
      await rendered(first, 3);
      assert.equal((await stored()).baseSnapshotId, remote.id);
    });

    await scenario('ancien brouillon sans base écarté, note locale préservée et visible', async ({ fixture, page, seed, load, saveServer, rendered, stored }) => {
      const remote = await saveServer({ [first]: 3 });
      const noteKey = `spherier-v2-note-${fixture.user}-${first}`;
      await seed({ ...state({ [first]: 1 }), le: Date.now() + 1000000000 }, { [noteKey]: 'Note locale fictive à conserver.' });
      await load();
      assert(!await page.locator('#barre').isVisible());
      await rendered(first, 3);
      if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
      assert.equal(await page.locator('#note-champ').inputValue(), 'Note locale fictive à conserver.');
      assert.equal(await page.evaluate(key => localStorage.getItem(key), noteKey), 'Note locale fictive à conserver.');
      assert.equal(fixture.notes[first], undefined);
      assert.equal((await stored()).baseSnapshotId, remote.id);
    });

    await scenario('modification indépendante conservée au rendu puis enregistrée sans écraser la réponse distante', async ({ fixture, context, seed, load, saveServer, rendered, browserWrites, waitSaved }) => {
      const base = state({ [first]: 1, [second]: 1 });
      const initial = await saveServer(base.levels);
      const remote = await saveServer({ [first]: 3, [second]: 1 });
      await seed(storedDraft(base, { [first]: 1, [second]: 2 }, initial.id));
      await load();
      await rendered(first, 3);
      await rendered(second, 2);
      await waitSaved({ [first]: 3, [second]: 2 });
      assert.equal(browserWrites.length, 1, 'the independent change is saved once automatically');
      assert.equal(browserWrites[0].body.base_snapshot_id, remote.id, 'the recovery write uses the current server base');
      assert.match(browserWrites[0].body.client_save_id, /^[0-9a-f-]{36}$/i);
      assert.equal(browserWrites[0].body.levels[first], 3, 'the obsolete local answer must not be sent');
      assert.equal(browserWrites[0].body.levels[second], 2);
      const response = await context.request.get(fixture.url + '/api/state?uuid=' + fixture.user);
      assert.equal(response.status(), 200);
      const saved = (await response.json()).snapshot.blob.levels;
      assert.equal(saved[first], 3, 'the remote answer remains saved after the automatic write');
      assert.equal(saved[second], 2, 'the independent local edit is now saved');
    }, { expectedSnapshotWrites: 1 });

    await scenario('conflit résolu par le serveur, autre modification locale conservée', async ({ seed, load, saveServer, rendered, browserWrites, waitSaved }) => {
      const base = state({ [first]: 1, [second]: 1 });
      const initial = await saveServer(base.levels);
      await saveServer({ [first]: 3, [second]: 1 });
      await seed(storedDraft(base, { [first]: 2, [second]: 2 }, initial.id));
      await load();
      await rendered(first, 3);
      await rendered(second, 2);
      await waitSaved({ [first]: 3, [second]: 2 });
      assert.equal(browserWrites[0].body.levels[first], 3, 'obsolete conflicted answer is not sent by the next save');
      assert.equal(browserWrites[0].body.levels[second], 2);
    }, { expectedSnapshotWrites: 1 });

    await scenario('remise locale à zéro rendue comme non évaluée', async ({ seed, load, saveServer, rendered, browserWrites, waitSaved }) => {
      const base = state({ [first]: 3 });
      const initial = await saveServer(base.levels);
      await seed(storedDraft(base, { [first]: 0 }, initial.id));
      await load();
      await rendered(first, 0);
      await waitSaved({ [first]: 0 });
      assert.equal(browserWrites[0].body.levels[first], 0);
    }, { expectedSnapshotWrites: 1 });

    await scenario('remise serveur à zéro prioritaire sur une modification divergente', async ({ seed, load, saveServer, rendered, page }) => {
      const base = state({ [first]: 1 });
      const initial = await saveServer(base.levels);
      await saveServer({ [first]: 0 });
      await seed(storedDraft(base, { [first]: 2 }, initial.id));
      await load();
      await rendered(first, 0);
      assert(!await page.locator('#barre').isVisible());
    });

    await scenario('stockage indisponible signalé pendant la navigation', async ({ fixture, page, load }) => {
      await load();
      const competency = fixture.reference.competencies.find(item => item.id === first);
      const theme = fixture.reference.themes.find(item => item.id === competency.theme);
      const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
      await page.locator('#audit-cta').click();
      await page.locator(`[data-choix-dimension="${dimension.id}"]`).click();
      await page.locator(`[data-evaluer-theme="${theme.id}"]`).click();
      await page.getByText('Le brouillon ne peut pas être conservé sur cet appareil.', { exact: true }).waitFor({ state: 'visible' });
      assert.match(await page.locator('#bandeau').innerText(), /Garde cette page ouverte jusqu'à l'enregistrement de tes réponses\./);
      assert.equal(await page.locator('.marche[data-niveau]').count(), 3, 'the assessment remains usable');
    }, { unavailableStorage: true });
  } finally {
    if (browser) await browser.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
