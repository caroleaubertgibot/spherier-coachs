const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {startPreview} = require('../design/serve-lead-magnet');

async function settled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Resolve inherited theme colors before collecting pending transitions.
    // WebKit can defer this calculation until a descendant is inspected.
    for (const element of document.querySelectorAll('body *')) getComputedStyle(element).color;
    await Promise.all(document.getAnimations().filter(animation =>
      Number.isFinite(animation.effect?.getComputedTiming().endTime)
    ).map(animation => animation.finished.catch(() => {})));
    // Finished animations can leave inherited colors pending in WebKit.
    // Require three painted frames with identical colors before running axe.
    let previous = '', stable = 0;
    for (let frame = 0; frame < 120; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const colors = [...document.querySelectorAll('body *')].map(element => {
        const style = getComputedStyle(element);
        return style.color + style.backgroundColor;
      }).join('|');
      stable = colors === previous ? stable + 1 : 0;
      if (stable >= 3) return;
      previous = colors;
    }
    throw new Error('Les couleurs ne se stabilisent pas après le changement de thème');
  });
}

(async () => {
  const fixture = await startPreview();
  const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
  const context = await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'});
  const errors = [];
  try {
    // The preview uses fictional data in memory and never sends real email.
    await context.route('https://**', route => route.abort());
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const audit = async label => {
      await settled(page);
      if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({path: require.resolve('axe-core')});
      const issues = await page.evaluate(async () => {
        const result = await axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa']}});
        return result.violations.map(v => ({id: v.id, nodes: v.nodes.map(n => ({target: n.target, summary: n.failureSummary}))}));
      });
      assert.deepEqual(issues, [], label);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' sans débordement');
      assert.equal(await page.locator('[data-destination], [data-open-lexique]').count(), 0, 'pas de navigation membres ajoutée');
      console.log('Lead magnet : ' + label + ' : OK');
    };
    const switchTheme = async theme => {
      await page.locator('#theme-menu-button').click();
      await page.locator(`[data-theme-choice="${theme}"]`).click();
      await settled(page);
    };
    await page.goto(fixture.url);
    await audit('formulaire mobile clair');
    await switchTheme('sombre');
    await audit('formulaire mobile sombre');
    await page.goto(fixture.url + '/?c=' + fixture.user);
    await page.locator('body[data-pret="oui"]').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-preview-theme'), 'sombre', 'préférence conservée');
    for (const theme of ['sombre', 'clair']) {
      if (theme === 'clair') await switchTheme(theme);
      for (const width of [390, 1280]) {
        await page.setViewportSize({width, height: 900});
        await audit(`accueil ${width}px ${theme}`);
        assert.equal(await page.locator('#barre').isVisible(), false, 'barre sans modification masquée');
        assert.equal(await page.locator('.ciel-categorie[role="button"]').count(), 0, 'boutons de catégorie sans rôle imbriqué');
        assert.equal(await page.locator('.ciel-dimension').count(), 7, 'les sept dimensions restent accessibles');
      }
    }
    // Enter must reach the actual dimension button, despite the historical
    // key handler on its category container. No synthetic click is used.
    const dimension = page.locator('.ciel-dimension').first();
    await dimension.focus();
    await page.keyboard.press('Enter');
    await page.locator('body[data-vue="categorie"]').waitFor();
    assert.equal(await page.locator('#theme-menu-button').isVisible(), true);
    await page.goto(fixture.url + '/?c=' + fixture.user);
    await page.locator('body[data-pret="oui"]').waitFor();
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('#audit-cta').click();
    await audit('choix de dimension mobile clair');
    await page.locator('[data-choix-dimension]').first().click();
    await audit('choix de thématique mobile clair');
    await page.locator('[data-evaluer-theme]').first().click();
    await audit('évaluation mobile clair');
    await switchTheme('sombre');
    await audit('évaluation mobile sombre');
    assert.equal(await page.locator('#panneau #theme-menu-button').count(), 1, 'affichage disponible dans la fiche');
    await page.locator('#panneau-fermer').click();
    await page.locator('#voile').waitFor({state: 'hidden'});
    assert.equal(await page.locator('.theme-home #theme-menu-button').count(), 1);

    // Exercise the existing competency note and manual-save controls. The
    // appearance layer must neither add new APIs nor change the old payloads.
    const competency = fixture.reference.competencies[0];
    const theme = fixture.reference.themes.find(t => t.id === competency.theme);
    const dimensionId = fixture.reference.dimensions.find(d => d.name === theme.dimension)?.id;
    assert(dimensionId);
    await page.evaluate(({code, dimensionId}) => ouvrirCompetence(code, dimensionId), {code: competency.id, dimensionId});
    await page.locator('#note-entete').click();
    await page.locator('#note-champ').fill('Note fictive conservée après le changement de thème.');
    await page.locator('#note-btn').click();
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent.includes('Enregistrée'));
    assert.equal(fixture.notes[competency.id].texte, 'Note fictive conservée après le changement de thème.');
    await switchTheme('clair');
    assert.equal(await page.locator('#note-champ').inputValue(), fixture.notes[competency.id].texte);
    await audit('fiche et note mobile clair');
    await page.locator('.marche[data-niveau="2"]').click();
    await page.locator('#panneau-fermer').click();
    await page.locator('#voile').waitFor({state: 'hidden'});
    assert.equal(await page.locator('#barre').isVisible(), true, 'sauvegarde disponible après réponse modifiée');
    await page.locator('#btn-enregistrer').click();
    await page.waitForFunction(() => !document.querySelector('#barre').classList.contains('visible'));
    assert(fixture.events.some(event => event.path === '/api/snapshot' && event.body.levels[competency.id] === 2));
    await page.reload();
    await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(({code, dimensionId}) => ouvrirCompetence(code, dimensionId), {code: competency.id, dimensionId});
    assert.equal(await page.locator('.marche[data-niveau="2"]').getAttribute('aria-pressed'), 'true');
    if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
    assert.equal(await page.locator('#note-champ').inputValue(), fixture.notes[competency.id].texte);
    assert.deepEqual(errors, []);
    console.log('Lead magnet : réponse et note historiques conservées au rechargement : OK');
  } finally {
    await browser.close();
    await fixture.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
