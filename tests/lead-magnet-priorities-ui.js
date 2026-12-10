'use strict';

// Real clicks against the assembled historical client. All identities, notes and
// answers below are fictional; the server and its CAS store stay in RAM.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const { startPreview } = require('../design/serve-lead-magnet');
const clone = value => JSON.parse(JSON.stringify(value));
const first = 'FON-01-01';
const waitUntil = async (test, label) => {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await test()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(label);
};

(async () => {
  const engineName = process.env.BROWSER || 'chromium';
  assert(['chromium', 'webkit'].includes(engineName));
  const browser = await (engineName === 'webkit' ? webkit : chromium).launch();
  const failures = [];
  let executed = 0;
  try {
    async function scenario(label, run) {
      if (process.env.CASE_FILTER && !label.includes(process.env.CASE_FILTER)) return;
      if (process.env.CASE_EXCLUDE && label.includes(process.env.CASE_EXCLUDE)) return;
      executed++;
      const fixture = await startPreview();
      const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      const errors = [], dialogs = [], writes = [];
      const reference = fixture.reference;
      const firstCompetency = reference.competencies.find(item => item.id === first);
      const firstTheme = reference.themes.find(item => item.id === firstCompetency.theme);
      const sameTheme = reference.competencies.filter(item => item.theme === firstTheme.id).map(item => item.id);
      const anotherTheme = reference.themes.find(item => item.id !== firstTheme.id && reference.competencies.filter(c => c.theme === item.id).length >= 3);
      const nextCodes = reference.competencies.filter(item => item.theme === anotherTheme.id).map(item => item.id);
      const rankedCodes = [...sameTheme.slice(0, 3), ...nextCodes.slice(0, 3)];
      const note = { code: first, texte: 'Note fictive préservée pendant les changements de priorité.', maj_le: '2026-12-10T12:00:00.000Z' };
      fixture.notes[first] = clone(note);
      try {
        await context.route('**/*', route => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== fixture.url) return route.abort();
          if (request.method() === 'POST' && ['/api/snapshot', '/api/note'].includes(url.pathname)) writes.push({ path: url.pathname, body: request.postDataJSON() });
          return route.continue();
        });
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', async dialog => { dialogs.push(dialog.type()); await dialog.dismiss(); });
        const evaluated = new Set([...sameTheme, ...nextCodes]);
        const levels = Object.fromEntries(reference.competencies.map(item => [item.id, evaluated.has(item.id) ? 2 : 0]));
        const ranked = (size, initialized = true) => {
          const codes = rankedCodes.slice(0, size);
          const themes = {};
          for (const code of codes) {
            const theme = reference.competencies.find(item => item.id === code).theme;
            (themes[theme] ||= []).push(code);
          }
          return { levels, current: codes.slice(0, 3), later: codes.slice(3),
            priorites: { themes, dimensions: {}, classement: codes, ...(initialized ? { initialized: true } : {}) } };
        };
        const seed = async state => {
          const response = await context.request.post(fixture.url + '/api/snapshot', { data: {
            uuid: fixture.user, referential_version: reference.version, base_snapshot_id: fixture.latestSnapshot()?.id || null,
            client_save_id: randomUUID(), levels: state.levels || levels,
            selections: { current: state.current || [], later: state.later || [] }, priorites: state.priorites,
            audit: { passees: [], derniere: null },
          } });
          assert.equal(response.status(), 201, 'fictional setup accepted by the real historical validator');
          return (await response.json()).snapshot;
        };
        const load = async () => {
          await page.goto(`${fixture.url}/?c=${fixture.user}`, { waitUntil: 'domcontentloaded' });
          await page.locator('body[data-pret="oui"]').waitFor();
        };
        const closePanel = async () => {
          if (await page.locator('#voile').isVisible()) {
            await page.locator('#panneau-fermer').click();
            await page.locator('#voile').waitFor({ state: 'hidden' });
          }
        };
        const openTheme = async code => {
          await closePanel();
          const competence = reference.competencies.find(item => item.id === code);
          const theme = reference.themes.find(item => item.id === competence.theme);
          const dimension = reference.dimensions.find(item => item.name === theme.dimension);
          const entry = page.locator(`.ciel-dimension[data-ouvrir="${dimension.id}"]`);
          if (await entry.isVisible()) await entry.click();
          const tile = page.locator(`[data-dimension="${dimension.id}"] .theme[data-theme="${theme.id}"]`);
          await tile.focus(); await page.keyboard.press('Enter');
          await page.locator(`#theme-resultat`).waitFor();
        };
        const openCard = async code => {
          await openTheme(code);
          await page.locator(`.comp-item[data-competence="${code}"]`).click();
          await page.locator('#btn-maintenant').waitFor();
          if (code === first) {
            const value = await page.locator('#note-champ').inputValue();
            assert.equal(value, note.texte, 'the same saved note remains visible');
          }
        };
        const openRanking = async () => {
          await closePanel();
          await page.locator('#btn-mois').click();
          await page.locator('#mois-reordonner').click();
          await page.locator('#recap-classement').waitFor();
        };
        const local = () => page.evaluate(() => JSON.parse(JSON.stringify({ current: brouillon.current,
          later: brouillon.later, priorites: brouillon.priorites, levels: brouillon.levels })));
        const server = async () => {
          const response = await context.request.get(`${fixture.url}/api/state?uuid=${fixture.user}`);
          assert.equal(response.status(), 200);
          const data = await response.json();
          return { data, snapshot: data.snapshot, current: data.snapshot.blob.selections.current,
            later: data.snapshot.blob.selections.later, priorites: data.priorites };
        };
        const saved = async ({ current, later, ranking }, afterId) => {
          await waitUntil(() => {
            const row = fixture.latestSnapshot();
            return row && row.id !== afterId && JSON.stringify(row.blob.selections.current) === JSON.stringify(current)
              && JSON.stringify(row.blob.selections.later) === JSON.stringify(later)
              && JSON.stringify(row.blob.priorites.classement) === JSON.stringify(ranking);
          }, 'the priority gesture must be saved automatically without another click');
          const remote = await server(), state = await local();
          assert.deepEqual(remote.current, current); assert.deepEqual(remote.later, later);
          assert.deepEqual(remote.priorites.classement, ranking);
          assert.equal(remote.priorites.initialized, true);
          assert.deepEqual(state.current, remote.current); assert.deepEqual(state.later, remote.later);
          assert.deepEqual(state.priorites, remote.priorites);
          assert.deepEqual(remote.snapshot.blob.levels, levels, 'a priority change preserves every answer');
          return remote.snapshot;
        };
        const checkReload = async ({ current, later, ranking }, removed = []) => {
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('body[data-pret="oui"]').waitFor();
          const state = await local(), remote = await server();
          assert.deepEqual(state.current, current); assert.deepEqual(state.later, later);
          assert.deepEqual(state.priorites.classement, ranking);
          assert.equal(state.priorites.initialized, true);
          assert.deepEqual(state.priorites, remote.priorites);
          for (const code of removed) {
            assert(!state.current.includes(code) && !state.later.includes(code));
            assert(!Object.values(state.priorites.themes).flat().includes(code));
            assert(!Object.values(state.priorites.dimensions).flat().includes(code));
          }
          await openCard(first);
          assert.equal(await page.locator('#btn-maintenant').getAttribute('aria-pressed'), String(current.includes(first)));
          assert.equal(await page.locator('#btn-plus-tard').getAttribute('aria-pressed'), String(later.includes(first)));
          await closePanel();
          if (!current.length && !later.length) assert(await page.locator('#btn-mois').isHidden());
          else {
            await page.locator('#btn-mois').click();
            assert.deepEqual(await page.locator('.sel-item.cible [data-aller]').evaluateAll(items => items.map(item => item.dataset.aller)), current);
            assert.deepEqual(await page.locator('.sel-item:not(.cible) [data-aller]').evaluateAll(items => items.map(item => item.dataset.aller)), later);
          }
        };
        await run({ fixture, page, ranked, rankedCodes, levels, seed, load, openTheme, openCard, openRanking,
          local, server, saved, checkReload, closePanel, writes });
        assert.deepEqual(errors, []); assert.deepEqual(dialogs, []);
        assert.equal(writes.filter(item => item.path === '/api/note').length, 0);
        assert.deepEqual(fixture.notes[first], note, 'notes remain byte-for-byte unchanged');
        console.log(`Priorités lead magnet ${engineName} : ${label} : OK`);
      } catch (error) {
        failures.push({ label, message: error.message });
        console.error(`Priorités lead magnet ${engineName} : ${label} : ÉCHEC\n${error.stack}`);
      } finally {
        await context.close(); await fixture.close();
      }
    }

    await scenario('dernière priorité décochée au bilan thématique', async h => {
      const initial = await h.seed(h.ranked(1)); await h.load(); await h.openTheme(first);
      await h.page.locator('#theme-resultat').click();
      const checkbox = h.page.locator(`[data-priorite-theme="${first}"]`);
      assert(await checkbox.isChecked()); await checkbox.uncheck();
      assert.equal(await checkbox.isChecked(), false);
      const want = { current: [], later: [], ranking: [] };
      await h.saved(want, initial.id); await h.checkReload(want, [first]);
    });
    await scenario('dernière priorité retirée depuis la fiche', async h => {
      const initial = await h.seed(h.ranked(1)); await h.load(); await h.openCard(first);
      assert.equal(await h.page.locator('#btn-maintenant').getAttribute('aria-pressed'), 'true');
      await h.page.locator('#btn-maintenant').click();
      assert.equal(await h.page.locator('#btn-maintenant').getAttribute('aria-pressed'), 'false');
      const want = { current: [], later: [], ranking: [] };
      await h.saved(want, initial.id); await h.checkReload(want, [first]);
    });
    await scenario('classement vide, ajout puis retrait depuis la fiche', async h => {
      const initial = await h.seed(h.ranked(0)); await h.load();
      assert(await h.page.locator('#btn-mois').isHidden());
      await h.openCard(first); await h.page.locator('#btn-maintenant').click();
      const added = await h.saved({ current: [first], later: [], ranking: [first] }, initial.id);
      await h.page.locator('#btn-maintenant').click();
      const want = { current: [], later: [], ranking: [] };
      await h.saved(want, added.id); await h.checkReload(want, [first]);
    });
    await scenario('retrait pendant la confirmation de la priorité ajoutée', async h => {
      const initial = await h.seed(h.ranked(0)); await h.load(); await h.openCard(first);
      const held = h.fixture.holdNextSnapshot({ afterCommit: true });
      try {
        await h.page.locator('#btn-maintenant').click(); await held.arrived;
        assert.deepEqual(h.fixture.latestSnapshot().blob.selections.current, [first]);
        await h.page.locator('#btn-maintenant').click();
        assert.equal(await h.page.locator('#btn-maintenant').getAttribute('aria-pressed'), 'false');
        held.release(); assert.equal((await held.finished).statusCode, 201);
        const want = { current: [], later: [], ranking: [] };
        await h.saved(want, initial.id);
        assert.deepEqual(h.fixture.snapshots.map(row => row.blob.selections.current), [[], [first], []]);
        await h.checkReload(want, [first]);
      } finally { held.release(); }
    });
    for (const size of [1, 3, 5]) await scenario(`classement de ${size}, retrait au récap puis rechargement`, async h => {
      const initial = await h.seed(h.ranked(size)); await h.load(); await h.openRanking();
      assert.equal(await h.page.locator('[data-retirer-rang]').count(), size);
      await h.page.locator(`[data-retirer-rang="${first}"]`).click();
      assert.equal(await h.page.locator(`[data-retirer-rang="${first}"]`).count(), 0);
      const ranking = h.rankedCodes.slice(1, size);
      const want = { current: ranking.slice(0, 3), later: ranking.slice(3), ranking };
      await h.saved(want, initial.id); await h.checkReload(want, [first]);
    });
    await scenario('ancien compte sans classement initialisé, lecture puis retrait', async h => {
      const other = h.rankedCodes[1], waiting = h.rankedCodes[3];
      const initial = await h.seed({ levels: h.levels, current: [first, other], later: [waiting],
        priorites: { themes: {}, dimensions: {}, classement: [] } });
      await h.load(); await h.openCard(first);
      const before = await h.local();
      assert.deepEqual(before.current, [first, other]); assert.deepEqual(before.later, [waiting]);
      assert.equal(before.priorites.initialized, undefined);
      assert.equal(h.writes.length, 0, 'reading an old account does not rewrite it');
      await h.page.locator('#btn-maintenant').click();
      const want = { current: [other], later: [waiting], ranking: [other] };
      await h.saved(want, initial.id); await h.checkReload(want, [first]);
    });
    for (const view of ['fiche', 'bilan thématique', 'classement']) await scenario(`conflit de priorités entre appareils, ${view} cohérent`, async h => {
      await h.seed(h.ranked(1)); await h.load();
      if (view === 'fiche') await h.openCard(first);
      else if (view === 'bilan thématique') { await h.openTheme(first); await h.page.locator('#theme-resultat').click(); }
      else await h.openRanking();
      const held = h.fixture.holdNextSnapshot({ afterCommit: false });
      try {
        if (view === 'fiche') {
          await h.page.locator('#btn-maintenant').click();
          assert.equal(await h.page.locator('#btn-maintenant').getAttribute('aria-pressed'), 'false');
        } else if (view === 'bilan thématique') {
          await h.page.locator(`[data-priorite-theme="${first}"]`).uncheck();
          assert.equal(await h.page.locator(`[data-priorite-theme="${first}"]`).isChecked(), false);
        } else {
          await h.page.locator(`[data-retirer-rang="${first}"]`).click();
          assert.equal(await h.page.locator(`[data-retirer-rang="${first}"]`).count(), 0);
        }
        await held.arrived;
        // A second device retains A and adds B to its theme shortlist. The
        // competing saved priority block wins as a whole, with no comparison UI.
        const remote = h.ranked(1), other = h.rankedCodes[1];
        const competence = h.fixture.reference.competencies.find(item => item.id === first);
        const theme = h.fixture.reference.themes.find(item => item.id === competence.theme);
        const dimension = h.fixture.reference.dimensions.find(item => item.name === theme.dimension);
        remote.later = [other]; remote.priorites.themes[theme.id] = [first, other];
        remote.priorites.dimensions[dimension.id] = [first];
        const committed = await h.seed(remote);
        let noteHandle, noteState;
        if (view === 'fiche') {
          noteHandle = await h.page.locator('#note-champ').elementHandle();
          await noteHandle.evaluate(element => { element.focus(); element.setSelectionRange(5, 9); });
          noteState = await noteHandle.evaluate(element => ({ value: element.value, scroll: document.getElementById('panneau-corps').scrollTop }));
        }
        held.release(); assert.equal((await held.finished).statusCode, 409);
        await waitUntil(async () => {
          const state = await h.local();
          return JSON.stringify(state.priorites) === JSON.stringify(committed.blob.priorites)
            && JSON.stringify(state.current) === JSON.stringify([first]) && JSON.stringify(state.later) === JSON.stringify([other]);
        }, 'the already-saved priority block must win coherently after the CAS conflict');
        const state = await h.local(), onServer = await h.server();
        assert.deepEqual(state.current, onServer.current); assert.deepEqual(state.later, onServer.later);
        if (view === 'fiche') {
          assert.equal(await h.page.locator('#btn-maintenant').getAttribute('aria-pressed'), 'true',
            'the visible priority button must reflect the server choice without requiring a reload');
          assert(await h.page.locator('#btn-maintenant').evaluate(element => element.classList.contains('active')));
          assert.match(await h.page.locator('#btn-maintenant').textContent(), /Je la travaille ce mois/);
          assert.equal(await h.page.locator('#btn-mois-compte').textContent(), '1/3');
          assert.deepEqual(await noteHandle.evaluate(element => ({ same: element === document.getElementById('note-champ'),
            active: element === document.activeElement, start: element.selectionStart, end: element.selectionEnd,
            value: element.value, scroll: document.getElementById('panneau-corps').scrollTop })),
          { same: true, active: true, start: 5, end: 9, ...noteState }, 'a priority refresh preserves the note element, caret and reading position');
        } else if (view === 'bilan thématique') {
          assert.equal(await h.page.locator(`[data-priorite-theme="${first}"]`).isChecked(), true,
            'the visible checkbox must reflect the saved server choice');
          assert.match(await h.page.locator('#priorites-theme-compteur').textContent(), /2 \/ 3 choisies/);
        } else assert.equal(await h.page.locator(`[data-retirer-rang="${first}"]`).count(), 1,
          'the visible ranking must reflect the saved server choice');
        assert.equal(h.fixture.snapshots.length, 2, 'the stale removal must not create another snapshot');
        if (view === 'fiche') {
          const count = h.writes.length;
          await h.page.locator('#btn-maintenant').click();
          const want = { current: [], later: [other], ranking: [] };
          await h.saved(want, committed.id);
          assert.equal(h.writes.length, count + 1, 'refreshing the button must not duplicate its event handler');
          await h.checkReload(want, [first]);
        } else await h.checkReload({ current: [first], later: [other], ranking: [first] });
      } finally { held.release(); }
    });
    await scenario('dimension, choix pendant validation lente conservé ou empêché', async h => {
      const state = h.ranked(1);
      const ref = h.fixture.reference;
      const theme = ref.themes.find(item => item.id === ref.competencies.find(item => item.id === first).theme);
      const dimension = ref.dimensions.find(item => item.name === theme.dimension);
      const themeIds = new Set(ref.themes.filter(item => item.dimension === dimension.name).map(item => item.id));
      state.levels = Object.fromEntries(ref.competencies.map(item => [item.id, themeIds.has(item.theme) ? 2 : 0]));
      await h.seed(state); await h.load(); await h.openTheme(first);
      await h.page.locator('#theme-resultat').click();
      await h.page.locator('#audit-voir-dimension').click();
      const checkboxes = h.page.locator('[data-priorite-dimension]');
      const codes = await checkboxes.evaluateAll(elements => elements.map(element => element.dataset.prioriteDimension));
      assert(codes.includes(first) && codes.length >= 2);
      for (const code of codes.filter(code => code !== first)) await h.page.locator(`[data-priorite-dimension="${code}"]`).uncheck();
      const other = codes.find(code => code !== first);
      const held = h.fixture.holdNextSnapshot({ afterCommit: false });
      try {
        await h.page.locator('#priorites-dimension-valider').click(); await held.arrived;
        const second = h.page.locator(`[data-priorite-dimension="${other}"]`);
        const editPrevented = await second.isDisabled();
        if (!editPrevented) {
          await second.check();
          assert(await second.isChecked(), 'the page accepts the second choice during the pending save');
        }
        held.release(); assert.equal((await held.finished).statusCode, 201);
        await waitUntil(async () => (await h.server()).priorites.dimensions[dimension.id]?.includes(first), 'the first validated choice is committed');
        if (editPrevented) {
          await h.page.locator('#recap-classement').waitFor();
          assert.deepEqual((await h.server()).priorites.dimensions[dimension.id], [first]);
        } else {
          // Allow the continuation of the await-enregistrer handler to run.
          await h.page.waitForTimeout(100);
          assert(await h.page.locator('#priorites-dimension').isVisible(),
            'an accepted choice made during validation must remain on its form until it can be validated');
          assert(await h.page.locator(`[data-priorite-dimension="${other}"]`).isChecked());
          assert.match(await h.page.locator('#priorites-dimension-alerte').textContent(), /derniers choix restent à valider/i);
          assert(await h.page.locator('#priorites-dimension-valider').isEnabled());
          await h.page.locator('#priorites-dimension-valider').click();
          await waitUntil(async () => JSON.stringify((await h.server()).priorites.dimensions[dimension.id]) === JSON.stringify([first, other]),
            'the next validation must commit the choices made during the previous save');
          await h.page.locator('#recap-classement').waitFor();
          const current = [first, other], later = codes.filter(code => !current.includes(code));
          assert.deepEqual(await h.page.locator('[data-rang]').evaluateAll(items => items.map(item => item.dataset.rang)), current);
          await h.checkReload({ current, later, ranking: current });
        }
      } finally { held.release(); }
    });
    assert(executed > 0, 'the scenario filter must select at least one test');
    assert.deepEqual(failures, [], `${failures.length} scenario(s) failed`);
    console.log(`Priorités lead magnet ${engineName} : ${executed} scénarios, réponses conservées et notes intactes : OK`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
