const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {startFixture} = require('./progression-fixture');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await wait(40); }
  throw Error('Condition non atteinte');
}
(async () => {
  const fixture = await startFixture(undefined, {tour:false});
  const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch().catch(async error => {
    await new Promise(resolve => fixture.server.close(resolve)); throw error;
  });
  const errors = [], contexts = [];
  const [a,b,c,d] = fixture.referential.competencies.map(c => c.id);
  const user = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  async function open(id, context) {
    if (!context) { context = await browser.newContext(); contexts.push(context); }
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*',route => route.request().url().startsWith(fixture.url) ? route.continue() : route.abort());
    await page.goto(`${fixture.url}/?c=${id}&vue=spherier`);
    await page.locator('body[data-pret=oui]').waitFor();
    return page;
  }
  const settled = page => page.waitForFunction(() => !estModifie() && !snapshotEnAttente && fileReponses?.phase() === 'saved');
  const answer = (page,code,level) => page.evaluate(({code,level}) => definirNiveau(code,level),{code,level});
  const writes = id => fixture.events.filter(e => e.path === '/api/snapshot' && e.body.uuid === id);
  try {
    // A real choice saves while the first question is still displayed.
    const id = user(201), page = await open(id);
    await page.evaluate(() => evaluerTheme(etat.referentiel.dimensions[0].id, etat.referentiel.themes[0].id));
    await page.locator('#situer-reponses [data-niveau="2"]').click();
    await settled(page);
    assert.equal(fixture.latest(id).blob.levels[a],2);
    assert.equal(await page.evaluate(() => situer.index),0);
    assert.equal(await page.locator('#situer-astuce').innerText(),'Réponses enregistrées');
    assert.equal(await page.locator('#barre').getAttribute('aria-hidden'),'true');
    assert.equal(await page.locator('#situer-reponses .marche-vous').count(),1);
    assert.equal(await page.locator('#situer-reponses [data-niveau="2"] .marche-vous').textContent(),'Ton niveau');
    await page.reload(); await page.locator('body[data-pret=oui]').waitFor();
    assert.equal(await page.evaluate(a => brouillon.levels[a],a),2);

    // Delay the acknowledgement after committing. New answers and note text survive.
    fixture.control.snapshotDelay = 600;
    await page.evaluate(a => allerVersCompetence(a),a);
    await page.locator('#note-champ').fill('Une note qui reste pendant les réponses.');
    await answer(page,a,1);
    await until(() => fixture.latest(id).blob.levels[a] === 1);
    await answer(page,a,3); await answer(page,b,2);
    await settled(page);
    assert.equal(fixture.latest(id).blob.levels[a],3);
    assert.equal(fixture.latest(id).blob.levels[b],2);
    assert.equal(await page.locator('#note-champ').inputValue(),'Une note qui reste pendant les réponses.');
    await until(() => fixture.notes.get(id)?.[a]?.texte === 'Une note qui reste pendant les réponses.');
    assert.equal(writes(id).length,3,'the two edits during the first write share one following save');
    assert.ok(writes(id).every(e => e.body.kind === 'autosave'));
    fixture.control.snapshotDelay = 0;

    // Offline draft survives reload and is submitted on reconnection, no button.
    fixture.control.offline = true;
    await answer(page,c,1);
    await page.waitForFunction(() => fileReponses?.phase() === 'waiting');
    await page.reload(); await page.locator('body[data-pret=oui]').waitFor();
    assert.equal(await page.evaluate(c => brouillon.levels[c],c),1);
    await page.waitForFunction(() => fileReponses?.phase() === 'waiting');
    fixture.control.offline = false;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await settled(page);
    assert.equal(fixture.latest(id).blob.levels[c],1);

    // Passing a question is also retained, including an offline reload.
    fixture.control.offline = true;
    await page.evaluate(d => marquerPassee(d),d);
    await page.waitForFunction(() => fileReponses?.phase() === 'waiting');
    await page.reload(); await page.locator('body[data-pret=oui]').waitFor();
    assert.ok(await page.evaluate(d => brouillon.passees.includes(d),d));
    fixture.control.offline = false;
    await page.evaluate(() => dispatchEvent(new Event('online'))); await settled(page);
    assert.ok(fixture.latest(id).blob.audit.passees.includes(d));

    // Lost acknowledgement, then undo back to the old baseline: preserve the undo.
    const lostId = user(202), lost = await open(lostId);
    let release, started = false, intercept = true;
    const gate = new Promise(resolve => { release = resolve; });
    await lost.route('**/api/snapshot', async route => {
      if (!intercept) return route.continue();
      intercept = false;
      await route.fetch(); started = true;
      await gate; await route.abort();
    });
    await answer(lost,a,2); await until(() => started);
    await answer(lost,a,2); // 2 -> 0, although the local baseline was already 0.
    assert.ok(await lost.evaluate(() => JSON.parse(lireCopieOnglet(cleBrouillon())).pendingSnapshot.id));
    release(); await lost.waitForFunction(() => fileReponses?.phase() === 'waiting');
    await lost.reload(); await lost.locator('body[data-pret=oui]').waitFor();
    await settled(lost);
    assert.equal(fixture.latest(lostId).blob.levels[a] || 0,0);
    assert.equal(writes(lostId).length,2,'only the intended write and its undo');

    // Reload before the server commits the old POST. An undo must survive either
    // commit order: the old request or the new page's write reaches the CAS first.
    for (const oldWins of [true,false]) {
      const pendingId = user(oldWins ? 206 : 207), pending = await open(pendingId);
      let unblock, arrivals = 0;
      const pendingGate = new Promise(resolve => {unblock = resolve;});
      fixture.control.beforeSnapshot = async body => {
        if (body.uuid !== pendingId) return;
        arrivals++;
        if (arrivals === 1) await pendingGate;
        else if (arrivals === 2 && oldWins) { unblock(); await until(() => fixture.latest(pendingId)); }
      };
      await answer(pending,a,2); await until(() => arrivals === 1);
      await answer(pending,a,2);
      await pending.reload(); await pending.locator('body[data-pret=oui]').waitFor();
      await settled(pending);
      unblock(); await wait(100);
      assert.equal(fixture.latest(pendingId).blob.levels[a] || 0,0,'a late POST cannot undo the latest choice after reload');
      assert.equal(writes(pendingId).length,oldWins ? 3 : 2);
      delete fixture.control.beforeSnapshot;
    }

    // A committed save with a missing response is recognized, without a duplicate.
    const ackId = user(203), ack = await open(ackId);
    await ack.route('**/api/snapshot',async route => { await route.fetch(); await route.fulfill({status:200,contentType:'application/json',body:'null'}); });
    await answer(ack,a,3); await ack.waitForFunction(() => fileReponses?.phase() === 'waiting');
    await ack.unroute('**/api/snapshot');
    await ack.evaluate(() => dispatchEvent(new Event('online'))); await settled(ack);
    assert.equal(fixture.latest(ackId).blob.levels[a],3);
    assert.equal(writes(ackId).length,1);

    // Exercise the real 15-second request timeout after the server has committed.
    // Reconciliation confirms that write instead of creating a second snapshot.
    const timeoutId = user(209), timeout = await open(timeoutId);
    fixture.control.snapshotDelay = 16000;
    await answer(timeout,a,2);
    await timeout.waitForFunction(() => fileReponses?.phase() === 'waiting');
    assert.ok(await timeout.evaluate(() => snapshotEnAttente?.id));
    fixture.control.snapshotDelay = 0;
    await timeout.evaluate(() => dispatchEvent(new Event('online'))); await settled(timeout);
    assert.equal(fixture.latest(timeoutId).blob.levels[a],2);
    assert.equal(writes(timeoutId).length,1);

    // The level marker follows each choice and disappears when that choice is undone.
    const marker = await open(user(210));
    await marker.evaluate(() => evaluerTheme(etat.referentiel.dimensions[0].id, etat.referentiel.themes[0].id));
    for (const level of [2,3,3]) {
      await marker.locator(`#situer-reponses [data-niveau="${level}"]`).click();
      const selected = await marker.locator('#situer-reponses [aria-pressed="true"]').count();
      assert.equal(await marker.locator('#situer-reponses .marche-vous').count(),selected);
      if (selected) assert.equal(await marker.locator(`#situer-reponses [data-niveau="${level}"] .marche-vous`).count(),1);
    }
    await settled(marker);

    // Two devices: existing saved value wins a collision; unrelated new answers stay.
    const twoId = user(204), first = await open(twoId), second = await open(twoId);
    await second.evaluate(() => evaluerTheme(etat.referentiel.dimensions[0].id, etat.referentiel.themes[0].id));
    await first.evaluate(({a,c}) => { definirNiveau(a,3); marquerPassee(c); },{a,c}); await settled(first);
    await second.locator('#situer-reponses [data-niveau="1"]').click();
    await answer(second,b,2);
    await settled(second);
    assert.equal(fixture.latest(twoId).blob.levels[a],3);
    assert.equal(fixture.latest(twoId).blob.levels[b],2);
    assert.ok(fixture.latest(twoId).blob.audit.passees.includes(c),'another device’s skipped answer survives the merge');
    assert.equal(await second.locator('#conflit-notice').count(),0);
    assert.equal(await second.locator('#situer-reponses .marche-vous').count(),1);
    assert.equal(await second.locator('#situer-reponses [data-niveau="3"] .marche-vous').textContent(),'Ton niveau');
    await first.reload(); await first.locator('body[data-pret=oui]').waitFor();
    assert.equal(await first.evaluate(b => brouillon.levels[b],b),2);

    // A choice entered during the conflict refresh is included in the retry.
    const refreshId = user(208), remote = await open(refreshId), refresh = await open(refreshId);
    await answer(remote,a,3); await settled(remote);
    let refreshStarted = false, finishRefresh;
    const refreshGate = new Promise(resolve => {finishRefresh = resolve;});
    await refresh.route('**/api/state?*',async route => {
      const response = await route.fetch(); refreshStarted = true;
      await refreshGate; await route.fulfill({response});
    });
    await answer(refresh,a,1); await until(() => refreshStarted);
    await answer(refresh,b,2); finishRefresh(); await settled(refresh);
    assert.equal(fixture.latest(refreshId).blob.levels[a],3);
    assert.equal(fixture.latest(refreshId).blob.levels[b],2);

    // Storage unavailable: network save still works; failure remains visible in memory.
    const deniedContext = await browser.newContext(); contexts.push(deniedContext);
    await deniedContext.addInitScript(() => { Storage.prototype.setItem = () => {throw new DOMException('Quota');}; });
    const deniedId = user(205), denied = await open(deniedId,deniedContext);
    await answer(denied,a,2); await settled(denied);
    assert.equal(fixture.latest(deniedId).blob.levels[a],2);
    fixture.control.offline = true; await answer(denied,b,1);
    await denied.waitForFunction(() => fileReponses?.phase() === 'waiting');
    assert.equal(await denied.evaluate(b => brouillon.levels[b],b),1);
    assert.equal(await denied.locator('#stockage-alerte').count(),1);
    fixture.control.offline = false; await denied.evaluate(() => dispatchEvent(new Event('online'))); await settled(denied);
    assert.equal(fixture.latest(deniedId).blob.levels[b],1);

    // An old unversioned draft cannot overwrite an already saved answer.
    await first.evaluate(({id,a}) => localStorage.setItem(`spherier-v2-brouillon-${id}`,JSON.stringify({levels:{[a]:1},current:[],later:[]})),{id:twoId,a});
    await first.reload(); await first.locator('body[data-pret=oui]').waitFor();
    assert.equal(await first.evaluate(a => brouillon.levels[a],a),3);
    assert.equal(await first.locator('#conflit-notice').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Réponses automatiques : chaque choix, saisie lente, notes intactes, hors ligne, reprise des passées, rechargement pendant écriture dans les deux ordres, délai dépassé, confirmation perdue, deux appareils et stockage refusé : OK');
  } finally { await browser.close(); await new Promise(resolve => fixture.server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
