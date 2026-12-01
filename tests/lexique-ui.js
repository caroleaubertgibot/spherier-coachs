const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const axe=require('axe-core');
(async()=>{
  const {startJourney,member}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney();
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const ready=async()=>{await page.locator('body[data-pret=oui]').waitFor();await require('./tour-helpers').dismissTour(page);};
  const open=async()=>{await page.locator('[data-open-lexique]').click();await page.locator('#spherier-lexique[open]').waitFor();};
  try{
    await page.goto(`${fixture.url}/?c=${member}&vue=spherier`);await ready();
    const before=JSON.stringify(fixture.latest(member));
    await page.evaluate(()=>ouvrirMeSituer({codes:['COM-02-01','COM-03-01'],titre:'Évaluation de recette',depart:0,contexte:null}));
    await page.waitForFunction(()=>document.activeElement?.id==='panneau-titre');
    const panelBefore=await page.locator('body').getAttribute('data-panneau');
    const evaluationBefore=await page.evaluate(()=>JSON.stringify(situer));
    await page.locator('#note-champ').fill('Ma note reste ici pendant la lecture.');
    assert.equal(await page.evaluate(()=>moteurNotes().open('COM-02-01').pendingText),'Ma note reste ici pendant la lecture.');
    await open();
    await page.locator('#lexicon-query').fill('METACOMMUNICATION');
    assert.match(await page.locator('.lexicon-term:visible').innerText(),/Métacommunication/i);
    await page.locator('#lexicon-query').fill('introuvable-zzz');
    assert.equal(await page.locator('.lexicon-empty').isVisible(),true);
    await page.locator('#lexicon-query').fill('');
    await page.keyboard.press('3');
    assert.equal(await page.evaluate(()=>JSON.stringify(situer)),evaluationBefore,'le lexique ne répond pas à la compétence');
    await page.keyboard.press('Escape');
    await page.locator('#spherier-lexique').waitFor({state:'hidden'});
    assert.equal(await page.locator('body').getAttribute('data-panneau'),panelBefore);
    assert.equal(await page.locator('#note-champ').inputValue(),'Ma note reste ici pendant la lecture.');
    assert.equal(await page.locator('[data-open-lexique]').evaluate(el=>el===document.activeElement),true);
    assert.equal(JSON.stringify(fixture.latest(member)),before,'aucune modification des réponses ou priorités');
    for(const width of [320,390,680,900,1280]){
      await page.setViewportSize({width,height:844});await open();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`largeur écran ${width}`);
      assert.ok(await page.locator('#spherier-lexique').evaluate(el=>el.scrollWidth<=el.clientWidth+1),`largeur lexique ${width}`);
      await page.locator('.lexicon-close').click();
    }
    await page.locator('[data-destination=journal]').click();await page.waitForURL('**/suivi?**');await ready();
    await page.locator('#entry-form [name=observation]').fill('Une réflexion encore en cours de saisie.');
    const urlBefore=page.url();
    for(const theme of ['light','dark']){
      await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
      await open();await page.addScriptTag({content:axe.source});
      const audit=await page.evaluate(()=>axe.run('#spherier-lexique',{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
      assert.deepEqual(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],theme);
      for(let i=0;i<5;i++){await page.keyboard.press('Tab');assert.equal(await page.locator('#spherier-lexique').evaluate(el=>el.contains(document.activeElement)),true);}
      await page.locator('.lexicon-close').click();
    }
    assert.equal(page.url(),urlBefore);
    assert.equal(await page.locator('#entry-form [name=observation]').inputValue(),'Une réflexion encore en cours de saisie.');
    assert.deepEqual(errors,[]);
    console.log('Lexique : accès partagé, recherche, retour à la saisie, clavier, mobile et contrastes : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
