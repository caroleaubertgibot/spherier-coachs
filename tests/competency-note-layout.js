'use strict';

// Reproduce the note hidden by a long fixed heading at native Mac zoom 200%.
// These CSS viewport sizes supplement, rather than replace, that real-browser check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium, webkit} = require('playwright');
const {startPreview} = require('../design/serve-lead-magnet');
const {startFixture} = require('./progression-fixture');

(async () => {
  const reference = JSON.parse(fs.readFileSync(require.resolve('../design/2026-10-23-couleurs/reference.json')));
  const browserName = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';
  const browser = await (browserName === 'webkit' ? webkit : chromium).launch();
  const examples = ['FON-01-01', reference.competencies.slice().sort((a, b) => b.name.length - a.name.length)[0].id];
  try {
    for (const product of ['lead', 'members']) {
      const fixture = product === 'lead' ? await startPreview() : await startFixture(reference, {tour:false});
      try {
        for (const viewport of [{width:944,height:434}, {width:683,height:384}, {width:390,height:568}, {width:1366,height:768}]) {
          const context = await browser.newContext({viewport, reducedMotion:'reduce'});
          try {
            await context.route('https://**', route => route.abort());
            const page = await context.newPage();
            const user = fixture.user || '00000000-0000-4000-8000-000000000091';
            await page.goto(`${fixture.url}/?c=${user}`);
            await page.locator('body[data-pret="oui"]').waitFor();
            for (const color of ['clair','sombre']) {
              if (color === 'sombre') {
                await page.locator('#theme-menu-button').click();
                await page.locator('[data-theme-choice="sombre"]').click();
              }
              for (const code of examples) {
                await page.evaluate(code => allerVersCompetence(code), code);
                if (product === 'members' && viewport.height <= 600) {
                  assert.equal(await page.locator('#panneau').evaluate(el => el.scrollTop), 0,
                    'Une nouvelle fiche doit partir en haut, même après une note en bas de page');
                }
                if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
                const note = page.locator('#note-champ');
                await note.fill('Vérification fictive de la note au clavier.');
                await page.waitForFunction(() => getComputedStyle(document.getElementById('voile')).opacity === '1'
                  && Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.getElementById('panneau')).transform).m42) < 0.1);
                await note.click();
                await page.keyboard.press('End');
                if (product === 'members' && viewport.height <= 600 && color === 'sombre') {
                  // Le curseur reste dans le champ, mais le haut est sorti de l'écran.
                  await note.evaluate(el => {
                    const panel = el.closest('#panneau');
                    panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top + 36;
                  });
                }
                await page.keyboard.type(' Suite lisible.');
                const visible = await note.evaluate(el => {
                  const r = el.getBoundingClientRect();
                  return {rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right},
                    contained:r.top >= -2 && r.bottom <= innerHeight+2 && r.left >= -2 && r.right <= innerWidth+2,
                    uncovered:[0.1,0.5,0.9].every(y => el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height*y))),
                    overflow:document.documentElement.scrollWidth > innerWidth+1};
                });
                const label = `${browserName} ${product} ${viewport.width}x${viewport.height} ${color} ${code}`;
                assert(visible.contained && visible.uncovered && !visible.overflow, label+' note entièrement lisible : '+JSON.stringify(visible));
                assert.match(await note.inputValue(), /Suite lisible\./, label+' saisie au clavier');
                if (product === 'members' && viewport.height <= 600) {
                  await page.locator('#panneau').evaluate(el => {el.scrollTop = el.scrollHeight;});
                }
                await page.locator('#panneau-fermer').focus();
                await page.keyboard.press('Enter');
                await page.locator('#voile').waitFor({state:'hidden'});
              }
            }
            console.log(`${browserName} ${product} ${viewport.width}x${viewport.height} : notes longues accessibles, clair/sombre et clavier OK`);
          } finally { await context.close(); }
        }
      } finally {
        if (fixture.close) await fixture.close();
        else await new Promise(resolve => fixture.server.close(resolve));
      }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
