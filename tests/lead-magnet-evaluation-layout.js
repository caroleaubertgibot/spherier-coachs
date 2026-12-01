const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, webkit} = require('playwright');
const {startPreview} = require('../design/serve-lead-magnet');

// Test only the historical product, its real public reference and local fake APIs.
// The smaller viewports reproduce the CSS reflow at 200% zoom. This does not
// claim a real iPhone/Safari acceptance test.
const sizes = [
  {width: 390, height: 844, label: 'mobile'},
  {width: 1366, height: 768, label: 'desktop'},
  {width: 683, height: 384, label: 'desktop-200'},
];

(async () => {
  const fixture = await startPreview();
  const browserName = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';
  const browser = await (browserName === 'webkit' ? webkit : chromium).launch();
  const examples = [...new Set([
    fixture.reference.competencies.find(c => c.id === 'FON-01-01') || fixture.reference.competencies[0],
    ...['name', 'markers'].map(key => fixture.reference.competencies.slice().sort((a, b) =>
      String(b[key]).length - String(a[key]).length)[0]),
  ])];
  try {
    for (const size of sizes) {
      const context = await browser.newContext({viewport: size, reducedMotion: 'reduce'});
      try {
        await context.route('https://**', route => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`${fixture.url}/?c=${fixture.user}`);
        await page.locator('body[data-pret="oui"]').waitFor();
        for (const color of ['clair', 'sombre']) {
          if (color === 'sombre') {
            await page.locator('#theme-menu-button').click();
            await page.locator('[data-theme-choice="sombre"]').click();
          }
          for (const competency of examples) {
            const theme = fixture.reference.themes.find(t => t.id === competency.theme);
            const dimension = fixture.reference.dimensions.find(d => d.name === theme.dimension);
            await page.evaluate(({code, dimension, theme}) => {
              evaluerTheme(dimension, theme, 'theme', {depart: codesDeTheme(theme).indexOf(code)});
            }, {code: competency.id, dimension: dimension.id, theme: theme.id});
            await page.locator('.situer-nom').waitFor();
            await page.waitForFunction(() => getComputedStyle(document.getElementById('voile')).opacity === '1'
              && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.getElementById('panneau')).transform).m42) < 0.1);
            await page.evaluate(async () => {for (let frame = 0; frame < 3; frame++) await new Promise(resolve => requestAnimationFrame(resolve));});
            const label = `${browserName} ${size.label} ${color} ${competency.id}`;
            assert.equal(await page.locator('.marche').count(), 3, label);
            assert.deepEqual(await page.locator('.marche').evaluateAll(elements => elements.map(e => e.dataset.niveau)), ['3', '2', '1'], 'ordre historique');
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            if (overflow && process.env.SCREENSHOT_DIR) {
              fs.mkdirSync(process.env.SCREENSHOT_DIR, {recursive: true});
              await page.screenshot({path: path.join(process.env.SCREENSHOT_DIR, `${browserName}-${size.label}-overflow.png`)});
              console.error(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => {
                const r = e.getBoundingClientRect();return r.width && r.right > innerWidth + 1;
              }).map(e => ({tag: e.tagName, id: e.id, class: e.className, right: e.getBoundingClientRect().right}))));
            }
            assert.equal(overflow, false, label + ' sans débordement horizontal');
            const bounds = await page.locator('.marche').evaluateAll(elements => {
              const reading = document.querySelector('#panneau-corps').getBoundingClientRect();
              return elements.map(element => {
                const r = element.getBoundingClientRect();
                return {left: r.left, right: r.right, top: r.top, bottom: r.bottom,
                  reading: {left: reading.left, right: reading.right, top: reading.top, bottom: reading.bottom},
                  reachable: element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))};
              });
            });
            for (const r of bounds) {
              assert(r.left >= r.reading.left && r.right <= r.reading.right + 1, label + ' marche contenue horizontalement');
              if (size.height > 600) {
                assert(r.top >= r.reading.top - 1 && r.bottom <= r.reading.bottom + 1, label + ' trois réponses visibles dès l’ouverture');
                assert(r.reachable, label + ' réponse non recouverte');
              }
            }
            // Every marker remains readable when scrolled, above the sticky answers.
            const markers = page.locator('.marche-enonce li, .marche-enonce > p');
            for (let i = 0; i < await markers.count(); i++) {
              await markers.nth(i).evaluate(element => element.scrollIntoView({block: 'start'}));
              assert(await markers.nth(i).evaluate(element => {
                const r = element.getBoundingClientRect(), x = r.x + Math.min(r.width / 2, 60), y = Math.max(r.top + 10, 0);
                return y < innerHeight && element.contains(document.elementFromPoint(x, y));
              }), label + ' chaque marqueur peut être lu');
            }
            // At high zoom, let the whole panel scroll. Each answer must remain
            // individually focusable and visible without a fixed panel covering it.
            for (const level of ['3', '2', '1']) {
              const answer = page.locator(`.marche[data-niveau="${level}"]`);
              await answer.focus();
              await answer.evaluate(element => element.scrollIntoView({block: 'center'}));
              assert(await answer.evaluate(element => {
                const r = element.getBoundingClientRect();
                return r.left >= 0 && r.right <= innerWidth + 1 && element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              }), label + ' réponse atteignable au clavier');
            }
            if (process.env.SCREENSHOT_DIR && competency === examples[0]) {
              await page.evaluate(() => {document.activeElement?.blur(); document.querySelector('#panneau-corps').scrollTop = 0; document.querySelector('#panneau').scrollTop = 0;});
              fs.mkdirSync(process.env.SCREENSHOT_DIR, {recursive: true});
              await page.screenshot({path: path.join(process.env.SCREENSHOT_DIR, `${browserName}-${size.label}-${color}.png`)});
            }
          }
          console.log(`Lead magnet évaluation : ${browserName} ${size.label} ${color}, réponses visibles/atteignables et marqueurs lisibles : OK`);
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(fixture.events, [], 'la revue de présentation n’écrit aucune réponse ni note');
      } finally { await context.close(); }
    }
    for (const viewport of [{width: 320, height: 568}, {width: 390, height: 844}]) {
      const context = await browser.newContext({viewport, reducedMotion: 'reduce'});
      try {
        await context.route('https://**', route => route.abort());
        const page = await context.newPage();
        await page.goto(`${fixture.url}/?c=${fixture.user}`);
        await page.locator('body[data-pret="oui"]').waitFor();
        for (const color of ['clair', 'sombre']) {
          if (color === 'sombre') {
            await page.locator('#theme-menu-button').click();
            await page.locator('[data-theme-choice="sombre"]').click();
          }
          await page.evaluate(() => {
            const competency = etat.referentiel.competencies.find(c => c.id === 'FON-01-01');
            const theme = themeParId(competency.theme), dimension = dimensionDe(competency);
            for (const code of codesDeTheme(theme.id)) brouillon.levels[code] = 2;
            ouvrirResultatTheme({dimensionId: dimension.id, themeId: theme.id});
          });
          // Inherited theme colors settle after new result nodes are inserted.
          // Wait for painted stability rather than photographing the transition.
          await page.evaluate(async () => {
            let previous = '', stable = 0;
            for (let frame = 0; frame < 120; frame++) {
              await new Promise(resolve => requestAnimationFrame(resolve));
              const colors = [...document.querySelectorAll('#panneau *')].map(e => {
                const style = getComputedStyle(e); return style.color + style.backgroundColor;
              }).join('|');
              stable = colors === previous ? stable + 1 : 0;
              if (stable >= 3) return;
              previous = colors;
            }
            throw Error('Couleurs du bilan instables');
          });
          if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({path: require.resolve('axe-core')});
          const violations = await page.evaluate(async () => (await axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa']}})).violations.map(v => ({id: v.id, nodes: v.nodes.map(n => n.target)})));
          assert.deepEqual(violations, [], 'bilan lisible dans le thème ' + color);
          const heightWithoutMessage = await page.locator('#panneau').evaluate(e => e.getBoundingClientRect().height);
          await page.evaluate(() => bandeau('Thématique enregistrée · 67 % de maîtrise', 'Tes réponses sont en sécurité. Tu peux continuer ou t\'arrêter là.', 'succes'));
          await page.locator('#bandeau.visible.succes').waitFor();
          await page.waitForFunction(() => getComputedStyle(document.getElementById('bandeau')).opacity === '1');
          const geometry = await page.evaluate(() => {
            const rect = id => {const r = document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height};};
            return {panel:rect('panneau'),reading:rect('panneau-corps'),notice:rect('bandeau'),text:document.getElementById('bandeau').textContent};
          });
          const label = `${browserName} ${viewport.width}x${viewport.height} ${color}`;
          if (process.env.SCREENSHOT_DIR) {
            await page.screenshot({path: path.join(process.env.SCREENSHOT_DIR, `${browserName}-confirmation-${viewport.width}-${color}.png`)});
          }
          assert(geometry.notice.top >= geometry.panel.bottom, label + ' confirmation hors du bilan');
          assert(geometry.notice.left >= 0 && geometry.notice.right <= viewport.width && geometry.notice.bottom <= viewport.height, label + ' confirmation entièrement lisible : ' + JSON.stringify(geometry.notice));
          assert(geometry.reading.height >= 80, label + ' bilan encore consultable : ' + JSON.stringify(geometry));
          assert.match(geometry.text, /Tes réponses sont en sécurité/);
          assert.equal(await page.locator('#bandeau').getAttribute('role'), 'status');
          await page.locator('#bandeau.visible').waitFor({state: 'hidden', timeout: 6000});
          assert.equal(await page.locator('#bandeau').evaluate(e => getComputedStyle(e).opacity), '0', label + ' aucune confirmation flottante après restitution');
          const heightAfterMessage = await page.locator('#panneau').evaluate(e => e.getBoundingClientRect().height);
          assert(Math.abs(heightAfterMessage - heightWithoutMessage) <= 1, label + ' espace rendu après confirmation');
          assert.deepEqual(fixture.events, [], 'la revue du bandeau ne sauvegarde aucune donnée');
          console.log(`Lead magnet confirmation : ${label}, message séparé du bilan et espace restitué : OK`);
        }
      } finally { await context.close(); }
    }
  } finally { await browser.close(); await fixture.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
