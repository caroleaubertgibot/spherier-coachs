// Isolated regression tests: fictional members, no Supabase or production calls.
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { startFixture } = require('./progression-fixture');
const { execFileSync } = require('node:child_process');
const USER = '00000000-0000-4000-8000-000000000088';

async function main() {
  const fixture = await startFixture(undefined,{tour:false});
  let browser;
  try {
    browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
    const context = await browser.newContext();
    // Optional before/after proof without replacing any working-tree files.
    if (process.env.NOTES_BASELINE) await context.route('**/spherier-*', async route => {
      const filename = new URL(route.request().url()).pathname.slice(1);
      if (/^spherier-notes\.(js|css)$/.test(filename)) return route.fulfill({ contentType: filename.endsWith('.css') ? 'text/css' : 'text/javascript', body: '' });
      const body = execFileSync('git', ['show', `${process.env.NOTES_BASELINE}:public/${filename}`], { encoding: 'utf8' });
      await route.fulfill({ contentType: filename.endsWith('.html') ? 'text/html' : filename.endsWith('.css') ? 'text/css' : 'text/javascript', body });
    });
    const errors = [];
    const code = fixture.referential.competencies[0].id;
    async function open(ctx = context) {
      const page = await ctx.newPage();
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
      await page.goto(`${fixture.url}/?c=${USER}`);
      await page.locator('body[data-pret="oui"]').waitFor();
      await card(page);
      return page;
    }
    async function card(page, target = code) {
      await page.evaluate(code => allerVersCompetence(code), target);
      if (!await page.locator('#note-champ').isVisible()) await page.locator('#note-entete').click();
    }
    const page = await open();
    fixture.control.noteDelay = 700;
    await page.locator('#note-champ').fill('Première saisie');
    assert.equal(await page.locator('#note-btn').isVisible(), false);
    // No click or blur: pausing while typing starts the save.
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrement…');
    await page.locator('#note-champ').fill('Première saisie complétée');
    // Rebuilding the same card must reconnect status and input to the pending save.
    await card(page);
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée', null, { timeout: 8000 });
    assert.equal(await page.locator('#note-champ').inputValue(), 'Première saisie complétée');
    assert.equal(fixture.notes.get(USER)[code].texte, 'Première saisie complétée');
    assert.equal(await page.locator('#note-btn').isVisible(), false);
    // Navigating immediately must keep both save jobs attached to their own competency.
    const secondCode = fixture.referential.competencies.find(item => item.id !== code).id;
    await page.locator('#note-champ').fill('Derniers mots avant de continuer');
    await page.locator('#note-champ').press('Tab');
    await card(page, secondCode);
    await page.locator('#note-champ').fill('Une autre note, sur une autre compétence');
    await card(page);
    await page.waitForFunction(() => !notesEnAttente(), null, { timeout: 8000 });
    assert.equal(await page.locator('#note-champ').inputValue(), 'Derniers mots avant de continuer');
    assert.equal(fixture.notes.get(USER)[code].texte, 'Derniers mots avant de continuer');
    assert.equal(fixture.notes.get(USER)[secondCode].texte, 'Une autre note, sur une autre compétence');
    fixture.control.noteDelay = 0;
    // Local storage failure must not lose the in-memory text when switching cards.
    const denied = await browser.newContext();
    await denied.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('Quota'); }; });
    const noStorage = await open(denied);
    fixture.control.offline = true;
    await noStorage.locator('#note-champ').fill('Texte conservé dans la page');
    await card(noStorage);
    assert.equal(await noStorage.locator('#note-champ').inputValue(), 'Texte conservé dans la page');
    await noStorage.waitForFunction(() => document.getElementById('note-etat').textContent.includes('Non enregistrée'));
    assert.match(await noStorage.locator('#note-etat').textContent(), /Garde cette page ouverte/);
    fixture.control.offline = false;
    await noStorage.getByRole('button', { name: 'Réessayer', exact: true }).click();
    await noStorage.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes.get(USER)[code].texte, 'Texte conservé dans la page');
    // A timeout after commit can be acknowledged without asking to overwrite anything.
    await page.reload(); await page.locator('body[data-pret="oui"]').waitFor(); await card(page);
    await page.evaluate(() => { apiFetch = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(100) }); });
    fixture.control.noteDelay = 500;
    await page.locator('#note-champ').fill('Enregistré malgré la coupure');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent.includes('Non enregistrée'));
    assert.equal(fixture.notes.get(USER)[code].texte, 'Enregistré malgré la coupure');
    assert.match(await page.locator('#note-etat').textContent(), /trop de temps/);
    await page.locator('#note-champ').fill('Enregistré malgré la coupure, puis complété');
    fixture.control.noteDelay = 0;
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    assert.equal(await page.locator('#note-conflit').count(), 0);
    assert.equal(fixture.notes.get(USER)[code].texte, 'Enregistré malgré la coupure, puis complété');
    // Same interruption, followed by reload: the pending words must remain recoverable.
    fixture.control.noteDelay = 500;
    await page.locator('#note-champ').fill('Confirmé seulement côté serveur');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent.includes('Non enregistrée'));
    await page.locator('#note-champ').fill('Confirmé seulement côté serveur, et mes derniers mots');
    fixture.control.noteDelay = 0;
    await page.reload(); await page.locator('body[data-pret="oui"]').waitFor(); await card(page);
    assert.equal(await page.locator('#note-champ').inputValue(), 'Confirmé seulement côté serveur, et mes derniers mots');
    assert.equal(await page.locator('#note-conflit').count(), 0);
    // Reloaded pending words resume saving automatically, too.
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    // One shared note, refreshed when returning to a device.
    const device = await browser.newContext();
    const other = await open(device);
    // On returning to an already open phone page, the common note is refreshed.
    await page.locator('#note-champ').fill('Ajout depuis l’ordinateur');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await other.waitForFunction(() => document.getElementById('note-champ').value === 'Ajout depuis l’ordinateur');
    // Closing and reopening a card also refreshes it, without reloading the app.
    await other.locator('#note-champ').fill('Texte du second appareil');
    await other.locator('#note-champ').press('Tab');
    await other.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    await card(page);
    await page.waitForFunction(() => document.getElementById('note-champ').value === 'Texte du second appareil');
    // Editing while another device saves must not have its textarea replaced by a refresh.
    fixture.control.offline = true;
    await page.locator('#note-champ').fill('Texte du premier appareil');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent.includes('Non enregistrée'));
    fixture.control.offline = false;
    await other.locator('#note-champ').fill('Nouvelle saisie du second appareil');
    await other.locator('#note-champ').press('Tab');
    await other.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    await page.evaluate(() => actualiserNoteAffichee());
    await page.waitForFunction(() => ![...sauvegardesNotes.values()].some(job => job.refreshing));
    assert.equal(await page.locator('#note-champ').inputValue(), 'Texte du premier appareil');
    await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    assert.equal(await page.locator('#note-champ').inputValue(), 'Texte du premier appareil');
    assert.equal(await page.locator('#note-conflit').count(), 0);
    assert.equal(fixture.notes.get(USER)[code].texte, 'Texte du premier appareil');
    assert.equal(await page.locator('#note-recuperation').count(), 0);
    await page.reload(); await page.locator('body[data-pret="oui"]').waitFor(); await card(page);
    assert.equal(await page.locator('#note-champ').inputValue(), 'Texte du premier appareil');
    // Further edits become the common note on the other device.
    await page.locator('#note-champ').fill('Texte du premier appareil complété');
    await page.locator('#note-champ').press('Tab');
    await page.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await other.waitForFunction(() => document.getElementById('note-champ').value === 'Texte du premier appareil complété');
    assert.equal(await other.locator('#note-recuperation').count(), 0);
    // A pre-versioning draft survives import and can become the shared note.
    const legacy = await browser.newContext();
    await legacy.addInitScript(({ user, code }) => {
      localStorage.setItem(`spherier-v2-note-${user}-${code}`, 'Ancien brouillon à préserver');
    }, { user: USER, code });
    const oldPage = await open(legacy);
    assert.equal(await oldPage.locator('#note-champ').inputValue(), 'Ancien brouillon à préserver');
    assert.equal(await oldPage.locator('#note-conflit').count(), 0);
    // A recovered draft no longer needs a manual save button.
    assert.equal(await oldPage.locator('#note-btn').isVisible(), false);
    await oldPage.waitForFunction(() => document.getElementById('note-etat').textContent === 'Enregistrée');
    assert.equal(fixture.notes.get(USER)[code].texte, 'Ancien brouillon à préserver');
    assert.equal(await oldPage.locator('#note-recuperation').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Notes : réseau lent, reprise, stockage refusé, deux appareils, dernière sauvegarde et anciens brouillons : OK');
  } finally {
    await browser?.close();
    await new Promise(resolve => fixture.server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
