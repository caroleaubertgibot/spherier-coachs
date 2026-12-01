const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {startPreview} = require('../design/serve-lead-magnet');

(async () => {
  const fixture = await startPreview();
  const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
  const context = await browser.newContext();
  try {
    await context.route('https://**', route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const code = fixture.reference.competencies[0].id;
    const theme = fixture.reference.themes.find(t => t.id === fixture.reference.competencies[0].theme);
    const dimension = fixture.reference.dimensions.find(d => d.name === theme.dimension).id;
    const key = `spherier-v2-note-${fixture.user}-${code}`;
    const requests = [];
    const waiters = [];
    const waitForRequests = count => requests.length >= count ? Promise.resolve() : new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(`Requête de note ${count} absente`)), 5000);
      waiters.push(() => { if (requests.length >= count) { clearTimeout(timeout); resolve(); } });
    });
    await page.route('**/api/note', async route => {
      let release;
      const ready = new Promise(resolve => { release = resolve; });
      requests.push({body: route.request().postDataJSON(), release});
      waiters.forEach(resolve => resolve());
      await ready;
      await route.continue();
    });
    await page.goto(fixture.url + (process.env.LEGACY_BASELINE ? '/avant' : '/') + '?c=' + fixture.user);
    await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(({code, dimension}) => ouvrirCompetence(code, dimension), {code, dimension});
    await page.locator('#note-entete').click();
    await page.locator('#note-champ').fill('Première saisie');
    await page.locator('#note-btn').dispatchEvent('click');
    await waitForRequests(1);
    assert.equal(requests.length, 1);
    await page.locator('#note-champ').fill('Première saisie et derniers mots');
    const firstResponse = page.waitForResponse(response => response.url().endsWith('/api/note'));
    requests[0].release();
    await firstResponse;
    await page.waitForFunction(code => texteNote(code) === 'Première saisie', code);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), 'Première saisie et derniers mots', 'une réponse ancienne ne doit pas effacer le brouillon récent');
    await waitForRequests(2);
    assert.equal(requests.length, 2, 'les derniers mots sont envoyés après confirmation de la première écriture');
    assert.equal(requests[1].body.texte, 'Première saisie et derniers mots');
    requests[1].release();
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes[code].texte, 'Première saisie et derniers mots');
    await page.reload();
    await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(({code, dimension}) => ouvrirCompetence(code, dimension), {code, dimension});
    assert.equal(await page.locator('#note-champ').inputValue(), 'Première saisie et derniers mots');
    console.log('Notes lead magnet : saisie pendant sauvegarde lente, file par compétence et rechargement : OK');

    const open = async competency => {
      const t = fixture.reference.themes.find(t => t.id === competency.theme);
      const d = fixture.reference.dimensions.find(d => d.name === t.dimension).id;
      await page.evaluate(({code, dimension}) => ouvrirCompetence(code, dimension), {code: competency.id, dimension: d});
      if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
    };
    const second = fixture.reference.competencies[1], third = fixture.reference.competencies[2];
    await open(second);
    await page.locator('#note-champ').fill('Note de la deuxième compétence');
    await page.locator('#note-btn').dispatchEvent('click');
    await waitForRequests(3);
    await open(third);
    requests[2].release();
    await page.waitForFunction(code => texteNote(code) === 'Note de la deuxième compétence', second.id);
    assert.equal(await page.locator('#note-champ').inputValue(), '');
    assert.equal(await page.locator('#note-etat').innerText(), '', 'la réponse de la deuxième compétence ne doit pas annoncer la troisième comme enregistrée');
    await page.unroute('**/api/note');
    console.log('Notes lead magnet : changement de compétence pendant la sauvegarde : OK');

    // Simulate a response lost after the server has committed. A user who has
    // reverted the text still needs to be able to retry that desired value.
    let fail;
    const failedRequest = new Promise(resolve => { fail = resolve; });
    let arrive;
    const arrived = new Promise(resolve => { arrive = resolve; });
    await page.route('**/api/note', async route => {
      arrive();
      await failedRequest;
      await route.fetch();
      await route.abort('failed');
    });
    await page.locator('#note-champ').fill('Texte ensuite annulé');
    await page.locator('#note-btn').dispatchEvent('click');
    await arrived;
    await page.locator('#note-champ').fill('');
    fail();
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent.includes('Non enregistrée'));
    assert.equal(await page.locator('#note-btn').isEnabled(), true, 'un résultat incertain doit permettre la confirmation du texte voulu');
    assert.equal(fixture.notes[third.id].texte, 'Texte ensuite annulé');
    await page.unroute('**/api/note');
    await page.locator('#note-btn').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes[third.id], undefined);
    console.log('Notes lead magnet : réponse perdue après écriture, retour au texte initial et nouvelle tentative : OK');

    // With local storage blocked, keep the text in memory across competency
    // navigation and explain the actual limit until the server confirms it.
    await page.evaluate(() => {
      Storage.prototype.getItem = () => { throw new Error('Stockage bloqué pour le test'); };
      Storage.prototype.setItem = () => { throw new Error('Stockage bloqué pour le test'); };
      Storage.prototype.removeItem = () => { throw new Error('Stockage bloqué pour le test'); };
    });
    await page.route('**/api/note', route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({erreur: 'Réseau indisponible'})}));
    await page.locator('#note-champ').fill('Texte conservé dans cette page');
    await page.locator('#note-btn').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent.includes('Non enregistrée'));
    assert.match(await page.locator('#note-etat').innerText(), /copie sur cet appareil est indisponible/);
    await open(second);
    await open(third);
    assert.equal(await page.locator('#note-champ').inputValue(), 'Texte conservé dans cette page');
    await page.unroute('**/api/note');
    await page.locator('#note-btn').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes[third.id].texte, 'Texte conservé dans cette page');
    await page.route('**/api/note', route => route.fulfill({status: 200, contentType: 'application/json', body: 'null'}));
    await page.locator('#note-champ').fill('Texte à confirmer après une réponse incomplète');
    await page.locator('#note-btn').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent.includes('confirmation de sauvegarde est incomplète'));
    assert.equal(await page.locator('#note-btn').isEnabled(), true);
    assert.equal(await page.locator('#note-champ').inputValue(), 'Texte à confirmer après une réponse incomplète');
    await page.unroute('**/api/note');
    await page.locator('#note-btn').dispatchEvent('click');
    await page.waitForFunction(() => document.querySelector('#note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes[third.id].texte, 'Texte à confirmer après une réponse incomplète');
    assert.deepEqual(errors, []);
    console.log('Notes lead magnet : stockage indisponible, coupure, confirmation invalide, texte conservé et réessai : OK');
  } finally { await context.close(); await browser.close(); await fixture.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
