const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {startFixture} = require('./progression-fixture');

(async () => {
  const ref = require('../design/2026-10-23-couleurs/reference.json');
  const fixture = await startFixture(ref, {tour:false});
  const user = '00000000-0000-4000-8000-000000000057';
  const code = 'FON-01-01';
  const note = {texte:'Une observation déjà enregistrée.', revision:1, maj_le:'2026-10-27T09:00:00Z'};
  const home = fixture.url + '/?c=' + user + '&vue=spherier';
  const suivi = fixture.url + '/suivi?c=' + user;
  const engine = process.env.BROWSER === 'webkit' ? webkit : chromium;
  let browser;
  try {
    browser = await engine.launch();
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => route.request().url().startsWith(fixture.url) ? route.continue() : route.abort());
    page.setDefaultTimeout(7500);
    const capture = async name => {
      if (process.env.SPHERIER_REVIEW_SHOTS) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({path:process.env.SPHERIER_REVIEW_SHOTS + '/' + name + '.png',animations:'disabled'});
      }
    };
    const ready = () => page.locator('body[data-pret=oui]').waitFor();
    const list = page.locator('#reponses-liste');
    const search = page.locator('#reponses-query');
    const target = page.locator('[data-reponse="' + code + '"]');
    const back = page.locator('#panneau-retour-audit');
    const open = async () => {
      await page.goto(suivi);
      const link = page.getByRole('button',{name:'Voir et modifier mes réponses'});
      await link.waitFor();
      assert.ok(await link.evaluate(b => b.getBoundingClientRect().bottom <= innerHeight));
      await capture('suivi');
      await link.tap();
      await list.waitFor();
      await page.waitForFunction(() => getComputedStyle(elVoile).opacity === '1');
      assert.equal(new URL(page.url()).searchParams.has('action'),false);
    };
    await page.goto(home);
    await ready();
    assert.ok(await page.locator('#audit-answers').isHidden());
    await page.evaluate(() => {
      brouillon.levels = Object.fromEntries(etat.referentiel.competencies.map(c => [c.id,3]));
      brouillon.current = []; brouillon.later = []; brouillon.passees = [];
      brouillon.priorites = {themes:{},dimensions:{},classement:[],initialized:true};
      return enregistrer();
    });
    const before = structuredClone(fixture.latest(user).blob);
    fixture.notes.set(user,{[code]:structuredClone(note)});
    const count = fixture.snapshots.get(user).length;
    await open();
    await capture('liste');
    assert.equal(await list.locator('details').count(),ref.themes.length);
    assert.equal(await list.locator('[data-reponse]').count(),ref.competencies.length);
    await target.locator('xpath=ancestor::details').locator('summary').tap();
    assert.match(await target.innerText(),/Je maîtrise/);
    await target.tap();
    await back.tap();
    assert.ok(await target.isVisible());
    assert.ok(await target.evaluate(el => document.activeElement === el));
    await page.locator('#reponses-notes').check();
    assert.equal(await list.locator('button').count(),1);
    await page.locator('#reponses-notes').uncheck();
    await search.focus();
    await search.pressSequentially('confidentialite');
    assert.ok(await search.evaluate(el => document.activeElement === el));
    await capture('recherche');
    await target.tap();
    await page.locator('.fiche-preview').waitFor();
    await capture('fiche');
    assert.equal(await page.locator('#note-champ').inputValue(),note.texte);
    assert.equal(fixture.snapshots.get(user).length,count,'aucune écriture en consultation');
    fixture.control.snapshotDelay = 350;
    await page.locator('.marche[data-niveau="2"]').tap();
    await back.tap();
    assert.equal(await search.inputValue(),'confidentialite');
    assert.match(await target.innerText(),/Je dois m.améliorer/);
    await page.waitForFunction(() => !estModifie() && !snapshotEnAttente && fileReponses?.phase() === 'saved');
    assert.deepEqual(fixture.latest(user).blob.levels,{...before.levels,[code]:2});
    assert.deepEqual(fixture.notes.get(user),{[code]:note});
    await page.reload();
    await ready();
    assert.equal(await page.locator('#audit-titre').textContent(),'Ton audit est terminé');
    await capture('accueil');
    await page.locator('#audit-answers').tap();
    await page.locator('#reponses-notes').check();
    await target.tap();
    assert.equal(await page.locator('.marche[aria-pressed=true]').getAttribute('data-niveau'),'2');
    assert.equal(await page.locator('#note-champ').inputValue(),note.texte);
    await back.tap();
    assert.ok(await page.locator('#reponses-notes').isChecked());
    await page.locator('#panneau-fermer').tap();
    await page.locator('#audit-cta').tap();
    await page.locator('#resultat-answers').tap();
    await list.waitFor();
    await search.fill('introuvable');
    assert.equal(await list.locator('button').count(),0);
    await search.fill('');
    const lastGroup = list.locator('details').last();
    await lastGroup.locator('summary').tap();
    const end = lastGroup.locator('button').last();
    await end.scrollIntoViewIfNeeded();
    const top = () => page.locator('#panneau-corps').evaluate(el => el.scrollTop);
    const y = await top();
    assert.ok(y > 0);
    await end.tap();
    await back.tap();
    assert.ok(Math.abs((await top()) - y) < 3, 'retour au bon endroit dans la liste');
    assert.ok(await end.isVisible());
    await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
    for (const theme of ['clair','sombre']) {
      await page.locator('#theme-menu-button').click();
      await page.locator('[data-theme-choice="' + theme + '"]').click();
      const failures = await page.evaluate(async () => (await axe.run({
        include:[['.reponses-recherche'],['#reponses-liste']]
      },{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations
        .map(v => [v.id,v.nodes[0].target,v.nodes[0].failureSummary]));
      assert.deepEqual(failures,[],theme);
    }
    for (const width of [320,390,1280]) {
      await page.setViewportSize({width,height:width===320 ? 440 : 800});
      assert.ok(await list.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1));
      await search.fill('confidentialite');
      await target.tap();
      await page.locator('#note-champ').scrollIntoViewIfNeeded();
      await back.tap();
      assert.equal(await search.inputValue(),'confidentialite');
    }
    await page.goto(suivi + '&vue=journal');
    await page.locator('#entry-form').waitFor();
    assert.ok(await page.locator('#followup-answers').isHidden());
    await page.goto(suivi.replace(user,'00000000-0000-4000-8000-000000000058'));
    await page.locator('[data-open="start-audit"]').waitFor();
    assert.ok(await page.locator('#followup-answers').isHidden());
    assert.deepEqual(fixture.notes.get(user),{[code]:note});
    assert.deepEqual(fixture.latest(user).blob.levels,{...before.levels,[code]:2});
    // Un audit parcouru peut encore contenir des compétences passées.
    const partial = '00000000-0000-4000-8000-000000000059';
    const old = structuredClone(fixture.latest(user));
    old.blob.levels[code] = 0;
    old.blob.audit.passees = [code];
    fixture.snapshots.set(partial,[old]);
    await page.setViewportSize({width:390,height:844});
    await page.goto(home.replace(user,partial));
    await ready();
    assert.doesNotMatch(await page.locator('#audit-titre').innerText(),/audit est terminé/);
    await page.locator('#btn-synthese').tap();
    await page.locator('#syn-answers').tap();
    assert.match(await page.locator('#reponses-total').textContent(),/191 réponses sur 192/);
    await search.fill('confidentialite');
    assert.match(await target.innerText(),/Passée/);
    await target.tap();
    await page.locator('.marche[data-niveau="1"]').tap();
    await back.tap();
    await page.waitForFunction(() => !estModifie() && !snapshotEnAttente && fileReponses?.phase() === 'saved');
    assert.deepEqual(fixture.latest(partial).blob.audit.passees,[]);
    assert.equal(fixture.latest(partial).blob.levels[code],1);
    assert.deepEqual(errors,[]);
    console.log(engine.name(), 'OK. Consultation, recherche, retour, modification et relecture des réponses et de la note.');
  } finally {
    await browser?.close();
    await new Promise(resolve => fixture.server.close(resolve));
  }
})().catch(err => {console.error(err);process.exitCode=1;});
