const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium } = require('playwright');
const model = require('../design/2026-10-23-priorites/model');

async function main() {
  const three = {current:['A','B','C'],later:['D','E']};
  assert.equal(model.change(three,'add','D'),null);
  assert.deepEqual(model.change(three,'replace','D','B'),{current:['A','D','C'],later:['E','B']});
  assert.deepEqual(model.change(three,'remove','B'),{current:['A','C'],later:['D','E']});
  assert.deepEqual(model.change(three,'later','B'),{current:['A','C'],later:['D','E','B']});
  const empty = model.change({current:['A'],later:['D']},'remove','A');
  assert.deepEqual(empty,{current:[],later:['D']});
  assert.deepEqual(model.change(empty,'add','D'),{current:['D'],later:[]});

  const probe = net.createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port = probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const server = spawn(process.execPath,['design/serve-preview.mjs'],{cwd:require('node:path').join(__dirname,'..'),env:{...process.env,SPHERIER_PREVIEW_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  let browser;
  try {
    await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);server.once('exit',code=>reject(new Error(`Preview exited ${code}`)));});
    browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/priorites`);
    const frame=page.frameLocator('#preview');
    const current=()=>frame.locator('[aria-labelledby="priorites-actives"] [data-prio-code]').evaluateAll(els=>els.map(el=>el.dataset.prioCode));
    const later=()=>frame.locator('[aria-labelledby="priorites-attente"] [data-prio-code]').evaluateAll(els=>els.map(el=>el.dataset.prioCode));
    const click=(action,code='')=>frame.locator(`[data-prio-action="${action}"][data-code="${code}"]`).click();
    const saved=()=>frame.locator('#priorites-etat').getByText('Priorités enregistrées dans cet essai.',{exact:true}).waitFor();
    await frame.locator('#priorites-actives').waitFor();
    // Replacement requires a member choice, then keeps the replaced item waiting.
    await click('add','COM-01-01');
    assert.deepEqual(await current(),['COM-02-01','COM-03-01','FON-01-03']);
    await click('replace','COM-03-01'); await saved();
    assert.deepEqual(await current(),['COM-02-01','COM-01-01','FON-01-03']);
    assert.ok((await later()).includes('COM-03-01'));
    await click('add','COM-03-01'); await click('defer-new','COM-03-01'); await saved();
    assert.equal((await current()).length,3);
    // Removal leaves a vacancy and offers a choice; undo restores the same order.
    await click('remove','COM-02-01');
    assert.equal((await current()).length,2);
    await frame.getByRole('button',{name:'Continuer avec mes priorités restantes',exact:true}).waitFor();
    await click('undo'); assert.deepEqual(await current(),['COM-02-01','COM-01-01','FON-01-03']);
    // Reordering retains keyboard focus and doesn't activate the waiting list.
    await click('up','COM-01-01'); await saved();
    assert.deepEqual(await current(),['COM-01-01','COM-02-01','FON-01-03']);
    assert.equal(await frame.locator('[data-prio-action="down"][data-code="COM-01-01"]').evaluate(el=>el===el.ownerDocument.activeElement),true);
    // Last removal, reload, and the optional search for a replacement.
    await page.getByLabel('Exemple de priorités').selectOption('une'); await saved();
    await click('remove','COM-02-01'); await saved();
    assert.deepEqual(await current(),[]);
    await click('keep'); await page.reload(); await frame.locator('#priorites-actives').waitFor();
    assert.deepEqual(await current(),[]);
    await click('choose'); await frame.getByLabel('Rechercher une compétence').fill('silences');
    assert.equal(await frame.locator('.priorites-liste > li').count(),1);
    await click('add','COM-03-01'); await saved();
    assert.deepEqual(await current(),['COM-03-01']);
    // The theme result contains one candidate list and its direct priority entry.
    await page.getByRole('button',{name:'Voir le bilan de thématique'}).click();
    await frame.locator('#priorites-toutes').waitFor();
    assert.equal(await frame.locator('#priorites-theme .priorites-liste').count(),1);
    assert.equal(await frame.locator('.audit-bilan-label').filter({hasText:/^À travailler$/}).count(),0);
    await frame.locator('#priorites-toutes').click();
    // Both themes and narrow/zoom-equivalent viewports, including keyboard controls.
    for (const width of [390,640,1280]) {
      await page.setViewportSize({width,height:844});
      for (const choice of ['sombre','clair']) {
        await frame.locator('#theme-menu-button').click();
        await frame.locator(`[data-theme-choice="${choice}"]`).click();
        assert.ok(await frame.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await click('remove','COM-03-01');
        await frame.locator('#retrait-titre').waitFor();
        assert.ok(await frame.locator('.priorites-choix').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await click('undo');
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Aperçu priorités : remplacement, attente, retrait facultatif, annulation, clavier, recherche, reload et thèmes/mobile : OK');
  } finally {
    await browser?.close(); server.kill();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
