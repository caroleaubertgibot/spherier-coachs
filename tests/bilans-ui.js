const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const A='COM-02-01';
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const f=await startReprisePreview(0,{editable:true,pilotage:true,journal:true,bilans:true});let browser;
  const errors=[];
  try{
    browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch();
    const context=await browser.newContext(),p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    const old=structuredClone(f.snapshots.get(member)[0]),notes=structuredClone(f.notes.get(member));
    const open=async()=>{await p.goto(f.url+'/suivi');await p.getByRole('button',{name:'Faire mon bilan',exact:true}).waitFor();};
    const bilan=async()=>{await p.getByRole('button',{name:'Faire mon bilan',exact:true}).click();await p.locator('#bilan-draft').waitFor();};
    const history=async()=>{await p.getByRole('button',{name:'Mes bilans datés',exact:true}).click();};
    const close=()=>p.getByRole('button',{name:'Fermer',exact:true}).click();
    await open();await history();await p.getByText('Ton premier bilan apparaîtra ici.',{exact:true}).waitFor();assert.equal(f.events.length,0);await close();
    await bilan();
    for(const heading of ['1. Qu’est-ce qui a évolué ?','2. Quelles compétences ont progressé ?','3. Comment je réajuste mes priorités pour le mois prochain ?'])await p.getByRole('heading',{name:heading,exact:true}).waitFor();
    await p.locator('#bilan-draft').fill('Je laisse davantage de place au silence.');await close();await p.reload();await bilan();assert.equal(await p.locator('#bilan-draft').inputValue(),'Je laisse davantage de place au silence.');
    await p.locator(`#bilan-create [data-open=evaluate][data-code="${A}"]`).click();await p.locator('[name=level][value="2"]').check();await p.getByRole('button',{name:'Revenir à mon bilan',exact:true}).click();
    assert.equal(await p.locator('#bilan-draft').inputValue(),'Je laisse davantage de place au silence.');
    await p.locator('#bilan-create [data-open=priorities]').click();await p.getByRole('button',{name:'Revenir à mon bilan',exact:true}).click();
    f.control.snapshotDelay=400;await p.getByRole('button',{name:'Créer ce bilan daté',exact:true}).click();await p.getByRole('button',{name:'Enregistrement du bilan…',exact:true}).waitFor();
    await p.locator('#bilan-detail').getByText('Je laisse davantage de place au silence.',{exact:true}).waitFor();f.control.snapshotDelay=0;
    const first=structuredClone(f.latest(member));assert.equal(first.blob.kind,'checkpoint');assert.equal(first.blob.levels[A],2);assert.equal(first.blob.practice[A].action,old.blob.practice[A].action);
    assert.deepEqual(f.snapshots.get(member)[0],old);assert.deepEqual(f.notes.get(member),notes);assert.equal(f.journal.get(member),undefined);await p.locator('#bilan-detail').getByText('Backlog de travail · 2 compétences',{exact:true}).waitFor();
    await close();await bilan();assert.equal(await p.locator('#bilan-draft').inputValue(),'');
    await p.locator('#bilan-draft').fill('Mes questions sont plus courtes.');await p.locator(`#bilan-create [data-open=evaluate][data-code="${A}"]`).click();await p.locator('[name=level][value="3"]').check();await p.getByRole('button',{name:'Revenir à mon bilan',exact:true}).click();
    await p.getByRole('button',{name:'Créer ce bilan daté',exact:true}).click();await p.locator('#bilan-detail').getByText('Mes questions sont plus courtes.',{exact:true}).waitFor();const second=structuredClone(f.latest(member));
    assert.equal(second.blob.levels[A],3);assert.deepEqual(f.snapshots.get(member).find(s=>s.id===first.id),first);
    await p.getByRole('button',{name:'Retour aux bilans',exact:true}).click();await p.locator('[data-bilan-action=read]').first().waitFor();
    assert.equal(await p.locator('[data-bilan-action=compare],#bilan-before,#bilan-after').count(),0,'history only offers reading');
    await p.locator(`[data-bilan-action=read][data-id="${first.id}"]`).click();await p.locator('#bilan-detail').getByText('Je laisse davantage de place au silence.',{exact:true}).waitFor();
    await p.getByRole('button',{name:'Retour aux bilans',exact:true}).click();await p.locator(`[data-bilan-action=read][data-id="${second.id}"]`).click();await p.getByRole('button',{name:'Imprimer ce bilan',exact:true}).waitFor();
    await p.evaluate(()=>window.print=()=>{window.__printed=true;});await p.getByRole('button',{name:'Imprimer ce bilan',exact:true}).click();assert.equal(await p.evaluate(()=>window.__printed),true);assert.match(await p.locator('.print-sheet').textContent(),/Mes questions sont plus courtes/);await close();
    console.log('Bilans UI : brouillon, réévaluation avec retour, sauvegarde lente, deux bilans immuables, relecture sans comparaison et fiche imprimable : OK');
    // A committed checkpoint with a lost response is retrieved after reload, without duplication.
    let lost=false;await p.route('**/api/snapshot',async route=>{if(route.request().postDataJSON()?.kind==='checkpoint'&&!lost){lost=true;await route.fetch();await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({erreur:'Confirmation perdue'})});}else await route.continue();});
    await bilan();await p.locator('#bilan-draft').fill('Un bilan après coupure');await p.getByRole('button',{name:'Créer ce bilan daté',exact:true}).click();await p.getByRole('button',{name:'Retrouver la confirmation',exact:true}).waitFor();const count=f.snapshots.get(member).length;
    await p.unroute('**/api/snapshot');await p.reload();await bilan();assert.equal(await p.locator('#bilan-draft').inputValue(),'Un bilan après coupure');await p.getByRole('button',{name:'Retrouver la confirmation',exact:true}).click();await p.locator('#bilan-detail').getByText('Un bilan après coupure',{exact:true}).waitFor();assert.equal(f.snapshots.get(member).length,count);await close();
    // Offline failure before commit keeps the request and observation too.
    f.control.offline=true;await bilan();await p.locator('#bilan-draft').fill('À confirmer');await p.getByRole('button',{name:'Créer ce bilan daté',exact:true}).click();await p.getByRole('button',{name:'Retrouver la confirmation',exact:true}).waitFor();assert.match(await p.locator('[data-bilan-status]').textContent(),/appareil/);f.control.offline=false;await p.getByRole('button',{name:'Retrouver la confirmation',exact:true}).click();await p.locator('#bilan-detail').getByText('À confirmer',{exact:true}).waitFor();await close();
    // Read failure is explicit, old snapshots remain separate, pagination is keyset based.
    f.control.historyReadFailure=true;await history();await p.getByRole('button',{name:'Réessayer',exact:true}).waitFor();assert.equal(await p.getByText('Ton premier bilan apparaîtra ici.',{exact:true}).count(),0);f.control.historyReadFailure=false;await p.getByRole('button',{name:'Réessayer',exact:true}).click();await p.locator('[data-bilan-action=read]').first().waitFor();
    await p.locator('#bilan-legacy').check();await p.getByRole('heading',{name:'Ancien compte fictif',exact:true}).waitFor();await close();
    const rows=Array.from({length:24},(_,i)=>({...structuredClone(first),id:randomUUID(),cree_le:`2026-10-${String(1+Math.floor(i/2)).padStart(2,'0')}T10:00:00.123456+00:00`,libelle:'Bilan paginé '+i}));
    f.snapshots.set(member,[...f.snapshots.get(member),...rows]);await history();await p.getByRole('button',{name:'Charger les bilans précédents',exact:true}).waitFor();assert.equal(await p.locator('.bilan-list>li').count(),20);await p.getByRole('button',{name:'Charger les bilans précédents',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.bilan-list>li').length===29);assert.equal(await p.locator('.bilan-list').getByText('Ancien compte fictif',{exact:true}).count(),1);
    await close();await bilan();await p.locator('#bilan-draft').fill('<script>alert(1)</script>');
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);const result=await p.evaluate(()=>axe.run('#dialog',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(result.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[]);}
    for(let i=0;i<12;i++){await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>!!document.activeElement.closest('#dialog')),true,'focus stays inside the open dialog');}
    await p.setViewportSize({width:390,height:844});assert.equal(await p.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth),true);await close();await history();await p.locator('[data-bilan-action=read]').first().click();await p.getByRole('button',{name:'Imprimer ce bilan',exact:true}).waitFor();assert.equal(await p.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth),true);
    assert.deepEqual(errors,[]);assert.deepEqual(f.notes.get(member),notes);
    console.log('Bilans UI : panne, reprise sans doublon, lecture paginée et ancienne, mobile, clavier et contraste clair/sombre : OK');
  }finally{await browser?.close();await new Promise(r=>f.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
