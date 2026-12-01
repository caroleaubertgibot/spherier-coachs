const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startJourney,member,beginner}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(); // Exact public HTML, without guide injection.
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext(),errors=[];
  const track=page=>{page.on('pageerror',e=>errors.push(e.message));return page;};
  const ready=page=>page.locator('body[data-pret=oui]').waitFor();
  const welcome=page=>page.getByRole('button',{name:'Commencer la visite',exact:true}).waitFor();
  const data=()=>JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]});
  const before=data();
  try{
    for(const path of ['/','/spherier-v2.html','/suivi','/suivi.html']){
      const html=await(await fetch(fixture.url+path)).text();
      assert.equal((html.match(/src="\/spherier-tour.js"/g)||[]).length,1,`${path} : guide chargé une fois`);
      assert.equal((html.match(/src="\/spherier-tour-assessment.js"/g)||[]).length,path.includes('suivi')?0:1);
      assert.doesNotMatch(html,/src="\/spherier-release.js"/,'aucun ancien encart en parallèle');
    }
    const page=track(await context.newPage());await page.goto(`${fixture.url}/?c=${member}`);
    await page.waitForURL('**/suivi?**');await ready(page);await welcome(page);
    assert.equal(await page.locator('#spherier-tour').count(),1);
    assert.equal(await page.locator('#tour-title').innerText(),'Fais la visite guidée du sphérier !');
    assert.doesNotMatch(await page.locator('#spherier-tour').innerText(),/La visite ne change ni/);
    await page.getByRole('button',{name:'Plus tard',exact:true}).click();
    for(const width of [390,640,800,900,1280]){
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`menu du suivi sans débordement à ${width}px`);
    }
    await page.reload();await ready(page);await page.locator('.tour-launch').waitFor();
    assert.equal(await page.locator('#spherier-tour').getAttribute('open'),null);
    await page.getByRole('button',{name:'Mon sphérier',exact:true}).click();
    await page.waitForURL('**/?c=**&vue=spherier');await ready(page);await page.locator('.tour-launch').waitFor();
    assert.equal(await page.locator('#spherier-tour').getAttribute('open'),null,'choix partagé entre les pages');
    const tab=track(await context.newPage());await tab.goto(page.url());await ready(tab);await tab.locator('.tour-launch').waitFor();
    assert.equal(await tab.locator('#spherier-tour').getAttribute('open'),null,'choix conservé dans un autre onglet');
    await page.getByRole('button',{name:'Revoir la visite',exact:true}).click();await welcome(page);
    await page.getByRole('button',{name:'Commencer la visite',exact:true}).click();
    await page.locator('.tour-kicker').filter({hasText:'1 / 14'}).waitFor();
    assert.equal(await page.locator('#tour-title').innerText(),'Les trois espaces clés de ton sphérier');
    await page.keyboard.press('Escape');await page.locator('#spherier-tour').waitFor({state:'hidden'});
    const fresh=track(await context.newPage());await fresh.goto(`${fixture.url}/?c=${beginner}`);await ready(fresh);await welcome(fresh);
    assert.equal(new URL(fresh.url()).pathname,'/','le compte vierge commence sur la carte');
    await fresh.getByRole('button',{name:'Plus tard',exact:true}).click();
    const otherDevice=await browser.newContext();const device=track(await otherDevice.newPage());
    await device.goto(`${fixture.url}/?c=${member}`);await welcome(device);await otherDevice.close();
    const failed=await browser.newContext();await failed.route('**/api/state?**',route=>route.fulfill({status:503,contentType:'application/json',body:'{"erreur":"Indisponible pour la recette"}'}));
    const broken=track(await failed.newPage());await broken.goto(`${fixture.url}/?c=${beginner}`);
    await broken.locator('body[data-pret=erreur]').waitFor();assert.equal(await broken.locator('.tour-launch').count(),0);await failed.close();
    const anonymous=track(await context.newPage());await anonymous.goto(fixture.url);
    assert.equal(await anonymous.locator('#spherier-tour').count(),0,'pas de visite sans lien personnel');
    assert.equal(data(),before,'arrivée et visite conservent réponses, notes, priorités et journal');
    assert.equal(fixture.tourCompletions.size,0,'Plus tard et Quitter ne confirment pas une visite terminée');
    assert.equal(fixture.events.filter(e=>['/api/note','/api/snapshot','/api/journal'].includes(e.path)).length,0);
    assert.deepEqual(errors,[]);
    console.log('Visite intégrée : pages publiques, arrivée ancien/nouveau membre, Plus tard, relance, onglets, appareils, lecture en échec et données inchangées : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
