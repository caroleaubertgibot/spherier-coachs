'use strict';
// The assembled historical client, its real snapshot handler and validator.
// All audits, writes and network failures are fictional and stay on loopback.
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
    verification: { kind: 'archive-import-active', batchId: randomUUID(),
      checkedAt: '2026-12-10T10:00:00Z', exportedAt: '2026-11-30T18:48:31.686Z', exportSha256: 'a'.repeat(64) },
  },
};
source.archiveRouting.verification.mappingSha256 = mappingHash(source.archiveRouting.mappings);
const first = 'FON-01-01', second = 'FON-01-02';
const waitUntil = async (test, label) => {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await test()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(label);
};
const within = (promise, label) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(label)), 8000); })])
    .finally(() => clearTimeout(timer));
};

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-lead-answers-'));
  let browser;
  try {
    const built = prepareLegacy({ source, destination: path.join(scratch, 'package') });
    const browserName = process.env.BROWSER || 'chromium';
    browser = await (browserName === 'webkit' ? webkit : chromium).launch();
    async function scenario(label, run) {
      if (process.env.SCENARIO && !label.includes(process.env.SCENARIO)) return;
      const fixture = await startPreview();
      const actors = [], errors = [], dialogs = [], missingAssets = [];
      const seed = async levels => {
        const response = await fetch(fixture.url + '/api/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          uuid: fixture.user, base_snapshot_id: fixture.latestSnapshot()?.id || null, client_save_id: randomUUID(),
          referential_version: fixture.reference.version, levels, selections: { current: [], later: [] },
          priorites: { themes: {}, dimensions: {}, classement: [] }, audit: { passees: [], derniere: null },
        }) });
        assert.equal(response.status, 201);
        return (await response.json()).snapshot;
      };
      const waitSaved = async (levels, count) => {
        await waitUntil(() => {
          const current = fixture.latestSnapshot();
          return current && (!count || fixture.snapshots.length >= count) &&
            Object.entries(levels).every(([code, value]) => (current.blob.levels[code] || 0) === value);
        }, 'automatic save never confirmed the expected answers');
      };
      const actor = async ({ unavailableStorage = false } = {}) => {
        const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
        if (unavailableStorage) await context.addInitScript(() => {
          for (const operation of ['getItem', 'setItem', 'removeItem']) {
            const original = Storage.prototype[operation];
            Storage.prototype[operation] = function (key, ...args) {
              if (key.startsWith('spherier-v2-brouillon-')) throw Error('Fixture: storage unavailable');
              return original.call(this, key, ...args);
            };
          }
        });
        const writes = [], responses = [], requests = [];
        await context.route('**/*', async route => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== fixture.url) return route.abort();
          if (url.pathname === '/api/member-route') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 'legacy' }) });
          if (url.pathname.startsWith('/api/')) {
            requests.push({ path: url.pathname, search: url.search, method: request.method(), body: request.method() === 'POST' ? request.postDataJSON() : null });
            if (request.method() === 'POST' && ['/api/snapshot', '/api/note'].includes(url.pathname)) writes.push({ path: url.pathname, body: request.postDataJSON() });
            return route.continue();
          }
          const filename = ['/', '/spherier-v2.html'].includes(url.pathname) ? 'spherier-v2.html' : url.pathname.slice(1);
          const file = path.join(built.directory, 'public', filename);
          if (!filename.includes('..') && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
          if (filename !== 'favicon.ico') missingAssets.push(filename);
          return route.fulfill({ status: 404, body: '' });
        });
        const page = await context.newPage();
        let acceptingReload = false;
        page.setDefaultTimeout(8000);
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', async dialog => {
          if (acceptingReload && dialog.type() === 'beforeunload') return dialog.accept();
          dialogs.push(dialog.type()); await dialog.dismiss();
        });
        page.on('response', response => {
          if (new URL(response.url()).pathname === '/api/snapshot') responses.push(response.status());
        });
        const load = async () => {
          await page.goto(fixture.url + '/?c=' + fixture.user);
          await page.locator('body[data-pret="oui"]').waitFor();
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
          await themeButton.focus(); await page.keyboard.press('Enter');
          await page.locator(`.comp-item[data-competence="${code}"]`).click();
          await page.locator('#note-entete').waitFor();
        };
        const choose = level => page.locator(`.marche[data-niveau="${level}"]`).click();
        const selected = async level => {
          const current = page.locator('.marche[aria-pressed="true"]');
          assert.equal(await current.count(), level === 0 ? 0 : 1);
          if (level !== 0) assert.equal(await current.getAttribute('data-niveau'), String(level));
        };
        const rendered = async (code, level) => { await open(code); await selected(level); };
        const reload = async ({ pending = false } = {}) => {
          // La fixture voit le commit avant la réception du HTTP 201 par le navigateur.
          // Un rechargement normal doit attendre la fin de cet envoi. Le scénario
          // volontairement en vol garde son dialogue beforeunload et ses assertions.
          if (!pending) {
            await page.locator('#lead-answer-status .lead-answer-message')
              .filter({hasText:'Enregistrement des réponses…'}).waitFor({state:'detached'});
          }
          acceptingReload = pending;
          try { await page.reload(); await page.locator('body[data-pret="oui"]').waitFor(); }
          finally { acceptingReload = false; }
        };
        const retry = async () => {
          const button = page.locator('#lead-answer-panel-status .lead-answer-retry');
          await button.waitFor({ state: 'visible' }); await button.click();
        };
        const draft = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), 'spherier-v2-brouillon-' + fixture.user);
        const result = { context, page, writes, responses, requests, load, open, choose, selected, rendered, reload, retry, draft };
        actors.push(result);
        return result;
      };
      try {
        await run({ fixture, actor, seed, waitSaved });
        assert.deepEqual(errors, [], 'no browser exception');
        assert.deepEqual(dialogs, [], 'conflicts never introduce a comparison dialog');
        assert.deepEqual(missingAssets, [], 'the assembled package supplies all application assets');
        for (const device of actors) for (const write of device.writes.filter(item => item.path === '/api/snapshot')) {
          assert(Object.hasOwn(write.body, 'base_snapshot_id'), 'every answer write names its base');
          assert.match(write.body.client_save_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        }
        console.log(`Réponses lead magnet ${browserName} : ${label} : OK`);
      } finally {
        for (const device of actors) await device.context.close();
        await fixture.close();
      }
    }

    await scenario('une seule réponse sauvegardée avant la fin de la thématique', async ({ fixture, actor, waitSaved }) => {
      const a = await actor(); await a.load();
      const competency = fixture.reference.competencies.find(item => item.id === first);
      const theme = fixture.reference.themes.find(item => item.id === competency.theme);
      const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
      assert(fixture.reference.competencies.filter(item => item.theme === theme.id).length > 1);
      await a.page.locator('#audit-cta').click();
      await a.page.locator(`[data-choix-dimension="${dimension.id}"]`).click();
      await a.page.locator(`[data-evaluer-theme="${theme.id}"]`).click();
      await a.page.locator('body[data-panneau="situer"]').waitFor();
      await a.choose(2);
      await waitSaved({ [first]: 2 }, 1);
      assert.deepEqual(Object.entries(fixture.latestSnapshot().blob.levels).filter(([, value]) => value > 0), [[first, 2]]);
      assert.equal(fixture.snapshots.length, 1);
      await a.reload(); await a.rendered(first, 2);
    });

    await scenario('signal prospect de fin de thématique conservé sans signal à chaque réponse', async ({ fixture, actor, waitSaved }) => {
      const a = await actor(); await a.load();
      const competency = fixture.reference.competencies.find(item => item.id === first);
      const theme = fixture.reference.themes.find(item => item.id === competency.theme);
      const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
      const codes = fixture.reference.competencies.filter(item => item.theme === theme.id).map(item => item.id);
      await a.page.locator('#audit-cta').click();
      await a.page.locator(`[data-choix-dimension="${dimension.id}"]`).click();
      await a.page.locator(`[data-evaluer-theme="${theme.id}"]`).click();
      const levels = {};
      const progress = () => a.requests.filter(request => request.path === '/api/prospect-event' && request.body?.type === 'progress');
      for (let index = 0; index < codes.length; index++) {
        await a.page.getByText(`${index + 1} / ${codes.length}`, { exact: true }).waitFor({ state: 'visible' });
        await a.choose(2); levels[codes[index]] = 2;
        await waitSaved(levels, index + 1);
        if (index < codes.length - 1) assert.equal(progress().length, 0, 'individual autosaves do not add prospect notifications');
      }
      await a.page.locator('body[data-panneau="resultat-theme"]').waitFor();
      await waitUntil(() => progress().length > 0, 'the completed theme no longer emits its historical progress event');
      assert.equal(progress().length, 1);
      assert.equal(progress()[0].body.uuid, fixture.user);
      assert.equal(progress()[0].body.progression, codes.length / fixture.reference.competencies.length);
    });

    await scenario('réponse modifiée pendant un envoi lent, dernier choix conservé', async ({ fixture, actor, waitSaved }) => {
      const a = await actor(); await a.load(); await a.open(first);
      const gate = fixture.holdNextSnapshot();
      await a.choose(1); await within(gate.arrived, 'first snapshot did not start');
      await a.choose(2); await a.selected(2);
      assert.equal((await a.draft()).levels[first], 2);
      assert.equal(fixture.snapshots.length, 0);
      gate.release();
      await waitSaved({ [first]: 2 }, 2);
      assert.deepEqual(fixture.snapshots.map(row => row.blob.levels[first]), [1, 2]);
      await a.page.locator('#lead-answer-panel-status .lead-answer-message')
        .filter({hasText:'Réponses enregistrées'}).waitFor({state:'visible'});
      await a.reload(); await a.rendered(first, 2);
    });

    await scenario('coupure réseau puis reprise sans perte de la réponse', async ({ fixture, actor, waitSaved }) => {
      const a = await actor(); await a.load(); await a.open(first);
      await a.context.setOffline(true);
      await a.choose(2);
      await a.page.locator('#lead-answer-panel-status .lead-answer-retry').waitFor({ state: 'visible' });
      assert.equal(fixture.snapshots.length, 0);
      assert.equal((await a.draft()).levels[first], 2);
      await a.context.setOffline(false);
      await waitSaved({ [first]: 2 }, 1);
      await a.reload(); await a.rendered(first, 2);
    });

    await scenario('réponse perdue après commit puis retour au niveau initial', async ({ fixture, actor, seed, waitSaved }) => {
      await seed({ [first]: 1 });
      const a = await actor(); await a.load(); await a.open(first);
      const gate = fixture.holdNextSnapshot({ afterCommit: true, loseResponse: true });
      await a.choose(2); await within(gate.arrived, 'snapshot was not committed before response loss');
      assert.equal(fixture.latestSnapshot().blob.levels[first], 2);
      await a.choose(1); await a.selected(1);
      gate.release();
      await waitUntil(async () => await a.page.locator('#lead-answer-panel-status .lead-answer-retry').isVisible() ||
        (fixture.snapshots.length >= 3 && fixture.latestSnapshot().blob.levels[first] === 1), 'the uncertain write neither exposes retry nor reconciles itself');
      if (await a.page.locator('#lead-answer-panel-status .lead-answer-retry').isVisible()) await a.retry();
      await waitSaved({ [first]: 1 }, 3);
      assert.deepEqual(fixture.snapshots.map(row => row.blob.levels[first]), [1, 2, 1]);
      const firstWrite = a.requests.findIndex(request => request.path === '/api/snapshot' && request.body.levels[first] === 2);
      const correction = a.requests.findIndex((request, index) => index > firstWrite && request.path === '/api/snapshot' && request.body.levels[first] === 1);
      assert(correction > firstWrite && a.requests.slice(firstWrite + 1, correction).some(request => request.path === '/api/state' && request.method === 'GET'),
        'a lost acknowledgement must be reconciled by GET state before the corrected answer is sent');
      await a.reload(); await a.rendered(first, 1);
    });

    await scenario('expiration avant commit, ancien appel relâché après la correction', async ({ fixture, actor, seed, waitSaved }) => {
      const base = await seed({ [first]: 1 });
      const a = await actor(); await a.load(); await a.open(first);
      const gate = fixture.holdNextSnapshot({ afterCommit: false });
      const started = Date.now();
      await a.choose(2); await within(gate.arrived, 'the first request never reached the fixture');
      await a.choose(1); await a.selected(1);
      // Exercise the product's actual 15-second deadline, without a fake clock.
      await a.page.locator('#lead-answer-panel-status .lead-answer-retry').waitFor({ state: 'visible', timeout: 22000 });
      assert(Date.now() - started >= 14500, 'the real request deadline must have elapsed');
      assert.equal(fixture.latestSnapshot().id, base.id, 'GET still sees the old head while the earlier request is held');
      await a.retry();
      await waitSaved({ [first]: 1 }, 3);
      const posts = a.requests.filter(request => request.path === '/api/snapshot');
      assert(posts.length >= 3, 'the uncertain intent and then the correction must be sent');
      assert.equal(posts[1].body.client_save_id, posts[0].body.client_save_id, 'an unchanged server head requires replaying the same intent');
      assert.equal(posts[1].body.base_snapshot_id, base.id);
      assert.equal(posts[1].body.levels[first], 2);
      assert.equal(posts.at(-1).body.levels[first], 1);
      assert.notEqual(posts.at(-1).body.client_save_id, posts[0].body.client_save_id);
      const initialPost = a.requests.indexOf(posts[0]), replayPost = a.requests.indexOf(posts[1]);
      assert(a.requests.slice(initialPost + 1, replayPost).some(request => request.path === '/api/state' && request.method === 'GET'));
      assert.deepEqual(fixture.snapshots.map(row => row.blob.levels[first]), [1, 2, 1]);
      const correctedId = fixture.latestSnapshot().id;
      gate.release();
      assert.equal((await within(gate.finished, 'the delayed old request never completed')).statusCode, 409,
        'the expired request cannot overwrite a correction committed on a newer base');
      assert.equal(fixture.latestSnapshot().id, correctedId);
      assert.deepEqual(fixture.snapshots.map(row => row.blob.levels[first]), [1, 2, 1]);
      await a.selected(1); await a.reload(); await a.rendered(first, 1);
    });

    for (const reloadPending of [false, true]) await scenario('confirmation perdue suivie d’une sauvegarde indépendante, ' +
      (reloadPending ? 'rechargement avant réconciliation' : 'correction conservée et rechargée'), async ({ fixture, actor, seed, waitSaved }) => {
      await seed({ [first]: 1, [second]: 1 });
      const a = await actor(); await a.load(); await a.open(first);
      const gate = fixture.holdNextSnapshot({ afterCommit: true, loseResponse: true });
      await a.choose(2); await within(gate.arrived, 'the first device did not commit its uncertain write');
      const uncertain = a.writes.find(write => write.path === '/api/snapshot').body.client_save_id;
      await a.choose(1); await a.selected(1);
      const b = await actor(); await b.load(); await b.open(second);
      await b.choose(2); await waitSaved({ [first]: 2, [second]: 2 }, 3);
      assert.notEqual(fixture.latestSnapshot().blob.client_save_id, uncertain);
      if (reloadPending) {
        await a.reload({ pending: true });
        gate.release();
      } else {
        gate.release();
        await waitUntil(async () => await a.page.locator('#lead-answer-panel-status .lead-answer-retry').isVisible() ||
          (fixture.snapshots.length >= 4 && fixture.latestSnapshot().blob.levels[first] === 1), 'the earlier committed intent was not reconciled against history');
        if (await a.page.locator('#lead-answer-panel-status .lead-answer-retry').isVisible()) await a.retry();
      }
      await waitSaved({ [first]: 1, [second]: 2 }, 4);
      assert(a.requests.some(request => request.path === '/api/state' && new URLSearchParams(request.search).get('ack') === uncertain),
        'retry must ask for acknowledgement of its own intent even when another device changed the head');
      assert.deepEqual(fixture.snapshots.map(row => [row.blob.levels[first], row.blob.levels[second]]), [[1, 1], [2, 1], [2, 2], [1, 2]]);
      await a.reload(); await a.rendered(first, 1); await a.rendered(second, 2);
      await b.reload(); await b.rendered(first, 1); await b.rendered(second, 2);
    });

    await scenario('deux appareils, modification indépendante ajoutée sans écraser la réponse distante', async ({ fixture, actor, seed, waitSaved }) => {
      const initial = await seed({ [first]: 1, [second]: 1 });
      const a = await actor(), b = await actor();
      await a.load(); await b.load(); await a.open(first); await b.open(second);
      await a.choose(3); await waitSaved({ [first]: 3, [second]: 1 }, 2);
      await b.choose(2); await waitSaved({ [first]: 3, [second]: 2 }, 3);
      assert(b.responses.includes(409), 'a stale device must meet the real handler conflict');
      const writes = b.writes.filter(item => item.path === '/api/snapshot');
      assert.equal(writes[0].body.base_snapshot_id, initial.id);
      assert.equal(writes.at(-1).body.levels[first], 3);
      await b.rendered(first, 3); await b.rendered(second, 2);
      await a.reload(); await a.rendered(first, 3); await a.rendered(second, 2);
    });

    await scenario('deux appareils, divergence sur une même réponse résolue par le serveur', async ({ fixture, actor, seed, waitSaved }) => {
      await seed({ [first]: 1 });
      const a = await actor(), b = await actor();
      await a.load(); await b.load(); await a.open(first); await b.open(first);
      await a.choose(3); await waitSaved({ [first]: 3 }, 2);
      await b.choose(2);
      await waitUntil(() => b.responses.includes(409), 'the second device did not receive a conflict');
      await waitUntil(async () => await b.page.locator('.marche[data-niveau="3"]').getAttribute('aria-pressed') === 'true', 'the saved server answer is not rendered after a conflict');
      assert.equal(fixture.snapshots.length, 2);
      assert.equal(fixture.latestSnapshot().blob.levels[first], 3);
      await b.reload(); await b.rendered(first, 3);
    });

    await scenario('compétence passée conservée avec une réponse indépendante sur un autre appareil', async ({ fixture, actor, seed, waitSaved }) => {
      const base = await seed({});
      const a = await actor(), b = await actor();
      await a.load(); await b.load(); await a.open(second);
      const competency = fixture.reference.competencies.find(item => item.id === first);
      const theme = fixture.reference.themes.find(item => item.id === competency.theme);
      const dimension = fixture.reference.dimensions.find(item => item.name === theme.dimension);
      await b.page.locator('#audit-cta').click();
      await b.page.locator(`[data-choix-dimension="${dimension.id}"]`).click();
      await b.page.locator(`[data-evaluer-theme="${theme.id}"]`).click();
      await b.page.locator('body[data-panneau="situer"]').waitFor();
      await a.choose(3); await waitSaved({ [second]: 3 }, 2);
      await b.page.locator('#situer-passer-lien').click();
      await waitUntil(() => fixture.latestSnapshot()?.blob.audit.passees.includes(first) &&
        fixture.latestSnapshot()?.blob.levels[second] === 3, 'the independent skip was lost during reconciliation');
      assert(b.responses.includes(409));
      assert.equal(b.writes.filter(write => write.path === '/api/snapshot')[0].body.base_snapshot_id, base.id);
      assert.deepEqual(fixture.latestSnapshot().blob.audit.passees, [first]);
      assert.equal(fixture.latestSnapshot().blob.levels[first] || 0, 0);
      await b.page.locator('#situer-precedent').click();
      await b.selected(0);
      assert.match(await b.page.locator('#situer-astuce').innerText(), /passé cette compétence/);
      await b.reload(); await b.rendered(first, 0); await b.rendered(second, 3);
      assert.deepEqual(fixture.latestSnapshot().blob.audit.passees, [first]);
    });

    await scenario('une note en cours reste intacte quand la réponse est enregistrée', async ({ fixture, actor, waitSaved }) => {
      const a = await actor(); await a.load(); await a.open(first);
      let arrive, release;
      const arrived = new Promise(resolve => { arrive = resolve; });
      const held = new Promise(resolve => { release = resolve; });
      await a.page.route('**/api/note', async route => { arrive(); await held; await route.continue(); });
      if (!await a.page.locator('#note-champ').isVisible()) await a.page.locator('#note-entete').click();
      await a.page.locator('#note-champ').fill('Début de note fictive');
      await within(arrived, 'note autosave did not start');
      await a.page.locator('#note-champ').fill('Début de note fictive et derniers mots');
      await a.choose(2); await waitSaved({ [first]: 2 }, 1);
      if (!await a.page.locator('#note-champ').isVisible()) await a.page.locator('#note-entete').click();
      assert.equal(await a.page.locator('#note-champ').inputValue(), 'Début de note fictive et derniers mots');
      assert.equal(await a.page.evaluate(key => localStorage.getItem(key), `spherier-v2-note-${fixture.user}-${first}`), 'Début de note fictive et derniers mots');
      release();
      await waitUntil(() => fixture.notes[first]?.texte === 'Début de note fictive et derniers mots', 'latest note was not saved');
      await a.reload(); await a.rendered(first, 2);
      if (!await a.page.locator('#note-champ').isVisible()) await a.page.locator('#note-entete').click();
      assert.equal(await a.page.locator('#note-champ').inputValue(), 'Début de note fictive et derniers mots');
    });

    await scenario('stockage local indisponible, réponse gardée en mémoire puis sauvegardée', async ({ fixture, actor, waitSaved }) => {
      const a = await actor({ unavailableStorage: true }); await a.load(); await a.open(first);
      const gate = fixture.holdNextSnapshot();
      await a.choose(2); await within(gate.arrived, 'snapshot did not start with blocked storage');
      await a.page.getByText('Le brouillon ne peut pas être conservé sur cet appareil.', { exact: true }).waitFor({ state: 'visible' });
      await a.rendered(second, 0); await a.rendered(first, 2);
      assert.equal(fixture.snapshots.length, 0);
      gate.release();
      await waitSaved({ [first]: 2 }, 1);
      await a.reload(); await a.rendered(first, 2);
    });
  } finally {
    if (browser) await browser.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
