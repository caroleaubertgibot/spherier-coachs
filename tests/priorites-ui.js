// Existing members keep their choices when entering the unified ranking.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { startFixture } = require('./progression-fixture');

async function main() {
  const fixture = await startFixture(undefined,{tour:false});
  let browser;
  try {
    browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    const codes = fixture.referential.competencies.map(c => c.id).slice(0, 6);
    const user = '00000000-0000-4000-8000-000000000088';
    await page.goto(`${fixture.url}/?c=${user}`);
    await page.locator('body[data-pret="oui"]').waitFor();
    for (const size of [0, 1, 3, 5]) {
      await page.evaluate(({ codes, size }) => {
        brouillon.levels = Object.fromEntries(codes.map(code => [code, 2]));
        brouillon.current = codes.slice(0, Math.min(size, 3));
        brouillon.later = codes.slice(3, size);
        brouillon.priorites = { themes: {}, dimensions: {}, classement: codes.slice(0, size), initialized: true };
        if (size) retirerDuClassement(codes[0]);
        memoriserPriorites();
      }, { codes, size });
      assert.equal(await page.evaluate(() => enregistrer()), true);
      const saved = fixture.latest(user).blob;
      assert.ok(saved.selections.current.length <= 3);
      assert.ok(!saved.selections.current.includes(codes[0]));
      assert.ok(!saved.selections.later.includes(codes[0]));
      assert.deepEqual(saved.priorites.classement, codes.slice(size ? 1 : 0, Math.min(size, 3)));
      await page.reload();
      await page.locator('body[data-pret="oui"]').waitFor();
      assert.deepEqual(await page.evaluate(() => brouillon.current), saved.selections.current);
    }
    // "Pour plus tard" works even when the ranking only has one item.
    await page.evaluate(code => {
      brouillon.current = [code]; brouillon.later = [];
      brouillon.priorites = { themes: {}, dimensions: {}, classement: [code], initialized: true };
      basculerPlusTard(code);
    }, codes[0]);
    assert.equal(await page.evaluate(() => enregistrer()), true);
    assert.deepEqual(fixture.latest(user).blob.selections, { current: [], later: [codes[0]] });

    // A first choice in a theme must preserve the active choices of an old account.
    const theme = fixture.referential.themes[0];
    const dimension = fixture.referential.dimensions[0];
    await page.evaluate(({ codes, themeId, dimensionId }) => {
      brouillon.current = codes.slice(4, 6); brouillon.later = [];
      brouillon.priorites = { themes: {}, dimensions: {}, classement: [] };
      ouvrirResultatTheme({ themeId, dimensionId });
    }, { codes, themeId: theme.id, dimensionId: dimension.id });
    await page.locator(`[data-prio-action="add"][data-code="${codes[0]}"]`).click();
    assert.deepEqual(await page.evaluate(() => brouillon.current), [codes[4], codes[5], codes[0]]);
    assert.equal(await page.evaluate(() => enregistrer()), true);
    await page.locator(`[data-prio-action="remove"][data-code="${codes[0]}"]`).click();
    assert.ok(!(await page.evaluate(() => brouillon.current)).includes(codes[0]));
    assert.ok(!(await page.evaluate(() => brouillon.later)).includes(codes[0]));
    assert.equal(await page.evaluate(() => enregistrer()), true);
    assert.deepEqual(fixture.latest(user).blob.selections.current, [codes[4], codes[5]]);

    // The fourth choice requires a decision. Merely opening the dialog changes nothing.
    await page.evaluate(({codes,themeId,dimensionId})=>{
      brouillon.current=codes.slice(0,3);brouillon.later=[];
      brouillon.priorites={themes:{[themeId]:codes.slice(0,3)},dimensions:{},classement:codes.slice(0,3)};
      brouillon.practice={[codes[0]]:{action:'Une action à préserver'}};
      ouvrirResultatTheme({themeId,dimensionId});
    },{codes,themeId:theme.id,dimensionId:dimension.id});
    assert.equal(await page.evaluate(()=>enregistrer()),true);
    const act=(action,code)=>page.locator(`[data-prio-action="${action}"]${code?`[data-code="${code}"]`:''}`).click();
    await act('add',codes[3]);
    await page.getByRole('heading',{name:'Quelle priorité remplacer ?'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>brouillon.current),codes.slice(0,3));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'remplacement-titre');
    await act('defer-new',codes[3]);
    await page.waitForFunction(()=>!estModifie());
    assert.deepEqual(fixture.latest(user).blob.selections,{current:codes.slice(0,3),later:[codes[3]]});
    await page.locator('[data-priority-tab=backlog]').click();
    await page.locator('[data-priority-query]').fill(competencyName(codes[3]));
    await act('add',codes[3]);await act('replace',codes[1]);
    await page.waitForFunction(()=>!estModifie());
    assert.deepEqual(fixture.latest(user).blob.selections,{current:[codes[0],codes[3],codes[2]],later:[codes[1]]});
    assert.equal(fixture.latest(user).blob.priorites.mode,'manual');
    assert.equal(fixture.latest(user).blob.practice[codes[0]].action,'Une action à préserver');
    await page.locator('[data-priority-tab=active]').click();

    // No promotion from the waiting list; undo and the option to leave a free slot.
    await act('remove',codes[0]);
    assert.deepEqual(await page.evaluate(()=>brouillon.current),[codes[3],codes[2]]);
    await act('undo');assert.deepEqual(await page.evaluate(()=>brouillon.current),[codes[0],codes[3],codes[2]]);
    await act('later',codes[0]);await page.getByRole('button',{name:'Choisir une autre compétence',exact:true}).click();
    await page.locator('[data-priority-query]').fill(competencyName(codes[5]));
    assert.equal(await page.locator('.priorite-ligne').count(),1);
    await act('add',codes[5]);
    await page.locator('[data-priority-tab=active]').click();
    await act('up',codes[5]);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.code),codes[5]);
    assert.deepEqual(await page.evaluate(()=>brouillon.current),[codes[3],codes[5],codes[2]]);
    await page.waitForFunction(()=>!estModifie());

    // A card and its note return to the same priority screen.
    await page.locator(`[data-prio-code="${codes[3]}"] summary`).click();
    await act('fiche',codes[3]);
    if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
    await page.locator('#note-champ').fill('Ma note conservée pendant la réorganisation');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(()=>document.getElementById('note-etat').textContent==='Enregistrée');
    await page.locator('#panneau-retour-audit').click();
    await page.getByRole('heading',{name:'Organiser mes priorités',exact:true}).waitFor();
    assert.equal(fixture.notes.get(user)[codes[3]].texte,'Ma note conservée pendant la réorganisation');

    // Mastered priorities are retained; follow-up navigation is tested in journey-ui.
    await page.evaluate(code=>{definirNiveau(code,3);PrioritesUI.open();},codes[3]);
    assert.equal(await page.locator('.priorite-maitrisee').count(),1);
    await page.evaluate(()=>ouvrirSynthese(false));await page.locator('#syn-priorites').click();
    assert.equal(await page.locator('.priorite-rang').count(),3);
    await act('back');await page.locator('#syn-recherche').waitFor();
    await page.evaluate(d=>ouvrirResultatDimension(d),dimension.id);
    assert.equal(await page.locator('#priorites-dimension input').count(),0);
    await page.locator('[data-ouvrir-priorites]').click();
    assert.equal(await page.locator('.priorite-rang').count(),3);

    // A slow response cannot acknowledge newer choices that have not reached the server.
    fixture.control.snapshotDelay=800;
    await act('down',codes[3]);
    await page.waitForRequest(r=>r.url().endsWith('/api/snapshot'));
    await act('down',codes[3]);
    await page.waitForFunction(()=>document.getElementById('priorites-etat').textContent==='Priorités enregistrées.');
    assert.deepEqual(fixture.latest(user).blob.selections.current,[codes[5],codes[2],codes[3]]);
    fixture.control.snapshotDelay=0;

    // Offline choices remain local, then explicit retry sends the same state.
    fixture.control.offline=true;await act('remove',codes[3]);
    await page.getByRole('button',{name:'Réessayer',exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>brouillon.current),[codes[5],codes[2]]);
    fixture.control.offline=false;await page.getByRole('button',{name:'Réessayer',exact:true}).click();
    await page.waitForFunction(()=>!estModifie());
    await act('keep');await page.getByRole('heading',{name:'Résultat de la dimension'}).waitFor();

    // Retiring the last active choice must survive a reload despite old theme groups.
    await page.locator('[data-ouvrir-priorites]').click();
    await act('remove',codes[5]);await act('remove',codes[2]);
    await page.getByRole('button',{name:'Continuer sans priorité'}).waitFor();
    await page.waitForFunction(()=>!estModifie());
    const waiting=[...fixture.latest(user).blob.selections.later];
    await page.reload();await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(()=>PrioritesUI.open());
    assert.equal(await page.locator('.priorite-rang').count(),0);
    assert.deepEqual(await page.evaluate(()=>brouillon.later),waiting);

    // A stale device keeps the already saved priority list, without a comparison screen.
    const other=await browser.newPage();other.on('pageerror',error=>errors.push(error.message));
    await other.goto(`${fixture.url}/?c=${user}`);await other.locator('body[data-pret="oui"]').waitFor();
    await page.locator('[data-priority-tab=backlog]').click();
    await page.locator('[data-priority-query]').fill(competencyName(waiting[0]));
    await act('add',waiting[0]);await page.waitForFunction(()=>!estModifie());
    await other.evaluate(code=>{PrioritesUI.enter('add',code);PrioritesUI.open();},codes[4]);
    await other.waitForFunction(()=>!estModifie()&&!snapshotEnAttente);
    assert.equal(await other.locator('#conflit-notice').count(),0);
    assert.deepEqual(fixture.latest(user).blob.selections.current,[waiting[0]]);
    assert.deepEqual(await other.evaluate(()=>brouillon.current),[waiting[0]]);
    assert.equal(await other.locator(`.priorite-ligne[data-prio-code="${waiting[0]}"] .priorite-rang`).count(),1);
    await other.close();

    // Both themes at phone, 200%-equivalent desktop and laptop widths.
    for (const width of [390,640,1280]) {
      await page.setViewportSize({width,height:width===640?400:844});
      for (const theme of ['light','dark']) {
        await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        const sizes=await page.locator('.priorite-actions button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));
        assert.ok(sizes.every(n=>n>=44));
      }
    }
    assert.deepEqual(errors, []);
    console.log('Priorités : anciens comptes, 0/1/3/5 choix, remplacement, retour fiche/note, tous les points d’entrée, réseau lent/hors ligne, concurrence, mobile et thèmes : OK');
    function competencyName(code) {return fixture.referential.competencies.find(c=>c.id===code).name;}
  } finally {
    await browser?.close();
    await new Promise(resolve => fixture.server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
