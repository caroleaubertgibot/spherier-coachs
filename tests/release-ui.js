const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const axe=require('axe-core');
(async()=>{
  const {startJourney,member,beginner}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(0,{releasePreview:true});
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const errors=[],context=await browser.newContext({viewport:{width:1280,height:800}});
  const before=JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]});
  const ready=page=>page.locator('body[data-pret="oui"]').waitFor();
  const open=async(ctx=context,id=member,path='/suivi')=>{
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`${fixture.url}${path}?c=${id}${path==='/'?'&vue=spherier':''}`);await ready(page);return page;
  };
  try{
    const page=await open();
    await page.locator('#release-notice').waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement===document.body),true,'l’encart ne prend pas le focus');
    for(const theme of ['dark','light']){
      await page.locator('.appearance summary').click();await page.locator(`[name=theme][value=${theme}]`).check();
      await page.addScriptTag({content:axe.source});
      const audit=await page.evaluate(()=>axe.run('#release-notice',{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
      assert.deepEqual(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[]);
      for(const width of [390,640,1280]){
        await page.setViewportSize({width,height:844});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'aucun débordement horizontal');
        const button=await page.locator('.release-dismiss').boundingBox();assert.ok(button.height>=44);
      }
    }
    const otherTab=await open();await otherTab.locator('#release-notice').waitFor();
    await page.locator('.release-dismiss').focus();await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'page-title');
    await otherTab.locator('#release-notice').waitFor({state:'detached'});
    await page.reload();await ready(page);assert.equal(await page.locator('#release-notice').count(),0);
    await page.locator('.sitebar [data-view=spherier]').click();await page.waitForURL('**/?c=**&vue=spherier');await ready(page);
    assert.equal(await page.locator('#release-notice').count(),0,'même fermeture sur les deux pages');
    const freshMember=await open(context,beginner,'/');await freshMember.locator('#release-notice').waitFor();
    assert.equal(await freshMember.locator('#release-notice').isVisible(),true,'les membres partagent un appareil sans partager la confirmation');
    await freshMember.locator('.release-dismiss').click();
    const anotherDevice=await browser.newContext();const devicePage=await open(anotherDevice);await devicePage.locator('#release-notice').waitFor();
    await anotherDevice.close();
    // A failed load never claims to have recovered the member’s data.
    const failed=await browser.newContext();await failed.route('**/api/state?**',r=>r.fulfill({status:503,contentType:'application/json',body:'{"erreur":"Essai indisponible"}'}));
    const errorPage=await failed.newPage();await errorPage.goto(`${fixture.url}/?c=${member}&vue=spherier`);
    await errorPage.locator('body[data-pret=erreur]').waitFor();assert.equal(await errorPage.locator('#release-notice').count(),0);await failed.close();
    // Session storage is sufficient when persistent storage is denied.
    const sessionOnly=await browser.newContext();
    await sessionOnly.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new Error('Stockage permanent refusé pour la recette');}}));
    const sessionPage=await open(sessionOnly);await sessionPage.locator('.release-dismiss').click();
    await sessionPage.reload();await ready(sessionPage);assert.equal(await sessionPage.locator('#release-notice').count(),0);await sessionOnly.close();
    // If all storage is denied, the notice still closes and the page remains usable.
    const noStorage=await browser.newContext();
    await noStorage.addInitScript(()=>{for(const name of ['localStorage','sessionStorage'])Object.defineProperty(window,name,{get(){throw new Error('Stockage refusé pour la recette');}});});
    const volatilePage=await open(noStorage);await volatilePage.locator('.release-dismiss').click();
    assert.equal(await volatilePage.locator('#release-notice').count(),0);await noStorage.close();
    assert.equal(JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]}),before);
    assert.equal(fixture.events.filter(e=>['/api/snapshot','/api/note','/api/journal'].includes(e.path)).length,0,'aucune écriture de travail pour afficher ou fermer les nouveautés');
    assert.deepEqual(errors,[]);
    console.log('Nouveautés : fermeture, clavier, deux pages et onglets, membres et appareils distincts, stockage refusé, chargement en échec, mobile, contraste et données inchangées : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
