'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { prepare, createAccounts } = require('../scripts/recette/prepare');
const { composerEtat } = require('../snapshot-v2');

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-handoff-ui-'));
  let server, browser;
  try {
    const personalId = randomUUID(), accounts = createAccounts({ personalId });
    const target = { environment: 'staging', projectRef: 'a'.repeat(20), siteId: randomUUID(), siteUrl: 'https://spherier-coachs-recette-tests.netlify.app' };
    const rehome=process.env.HANDOFF_SOURCE==='members';
    const built = rehome ? require('../members/prepare').prepareMembers({
      destination:path.join(scratch,'site'),
      target:{environment:'members-production',environmentId:randomUUID(),projectRef:'b'.repeat(20),sourceProjectRefs:['a'.repeat(20)],siteUrl:'https://spherier.astraliscoaching.com'},
      rehomeTo:{hosting:'netlify',environment:'members-production',environmentId:randomUUID(),projectRef:'c'.repeat(20),sourceProjectRefs:['b'.repeat(20)],siteId:randomUUID(),siteUrl:'https://spherier-coachs-membres-tests.netlify.app',transferSourceOrigins:['https://spherier.astraliscoaching.com']},
    }) : prepare({ destination: path.join(scratch, 'site'), target, accounts, handoff: { kind: 'staging', projectRef: target.projectRef, environmentId: accounts.environmentId } });
    const publicDir = path.join(built.directory, 'public');
    const reference = JSON.parse(fs.readFileSync(rehome ? path.join(__dirname,'../design/2026-10-23-couleurs/reference.json') : path.join(built.directory, 'data/staging-reference.json')));
    let routeStatus = 'migrating', reads = [];
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        reads.push(url.pathname);
        const data = url.pathname === '/api/member-route' ? { status: routeStatus } :
          url.pathname === '/api/referential' ? reference :
          url.pathname === '/api/state' ? { ...composerEtat({ referentiel: reference, snapshot: null }), notes: {} } :
          url.pathname === '/api/tour' ? { completed: true } : { entries: [], items: [], history: [] };
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(data));
      }
      const name = url.pathname === '/' ? 'spherier-v2.html' : url.pathname === '/suivi' ? 'suivi.html' : url.pathname.slice(1);
      const file = path.join(publicDir, name);
      if (!/^[\w-]+\.(?:html|js|css|txt)$/.test(name) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[path.extname(file)] || 'text/plain' });
      res.end(fs.readFileSync(file));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    await context.route('https://**/*', route => route.abort());
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('spherier-test-seeded')) {
        localStorage.setItem('spherier-test-draft', 'Mon texte à conserver');
        sessionStorage.setItem('spherier-test-seeded', 'yes');
      }
    });
    for (const entry of ['/', '/spherier-v2.html', '/suivi', '/suivi.html']) {
      reads = []; routeStatus = 'migrating';
      await page.goto(`${origin}${entry}?c=${personalId}&vue=spherier`);
      await page.getByRole('button', { name: 'Réessayer', exact: true }).waitFor();
      assert.match(await page.locator('#member-transition').innerText(), /en cours de transfert/);
      assert.deepEqual(reads, ['/api/member-route'], 'Aucune API métier avant la résolution du transfert');
      assert.equal(await page.evaluate(() => localStorage.getItem('spherier-test-draft')), 'Mon texte à conserver');
      routeStatus = 'legacy';
      // Cancelling a transfer restores the original page without losing a draft.
      const stateRead = page.waitForResponse(response => response.url().includes('/api/state?'));
      await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
      await stateRead;
      // The state response precedes completion of page startup (including its
      // optional prospect event). Drain that navigation before clearing reads
      // for the next entry, so requests cannot be attributed to the wrong page.
      await page.waitForLoadState('networkidle');
      assert.equal(reads.filter(p => p === '/api/member-route').length, 3);
      assert.equal(await page.evaluate(() => localStorage.getItem('spherier-test-draft')), 'Mon texte à conserver');
    }
    assert.deepEqual(errors, []);
    console.log((rehome?'Transition membres':'Recette Netlify')+' UI : quatre entrées protégées, démarrage retardé, reprise après vérification et brouillon conservé : OK');
  } finally {
    await browser?.close();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
