const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const fs=require('node:fs');
const Core=require('../public/spherier-journal-core');
const A='COM-02-01',today=Core.today();
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const f=await startReprisePreview(0,{editable:true,pilotage:true,journal:true});let browser;
  const errors=[],contexts=[];
  try{
    browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch();
    const oldSnapshots=structuredClone(f.snapshots.get(member)),oldNotes=structuredClone(f.notes.get(member));
    async function open(context){
      if(!context){context=await browser.newContext();contexts.push(context);}
      const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
      await p.goto(f.url+'/suivi?vue=journal');await p.getByRole('heading',{name:'Mon journal',exact:true}).waitFor();return p;
    }
    const text=p=>p.locator('#entry-form [name=observation]');
    const date=p=>p.locator('#entry-form [name=date]');
    const code=p=>p.locator('#entry-form [name=code]');
    const add=p=>p.locator('#entry-form [type=submit]');
    const entry=(p,value)=>p.locator('.timeline .event p').getByText(value,{exact:true});
    const row=(text,entryCode=null,day=today)=>({client_id:member,id:randomUUID(),date_observation:day,code:entryCode,texte:text,competence_nom:entryCode?'Nom conservé pour '+entryCode:null,referential_version:1,cree_le:new Date().toISOString()});
    let p=await open();await p.getByText('Aucune évolution sur cette période. Tu peux élargir les dates ou en noter une.',{exact:true}).waitFor();
    assert.equal(f.events.length,0);assert.equal(await code(p).inputValue(),'');assert.equal(await date(p).inputValue(),today);
    assert.equal(await p.locator('.timeline .event').count(),0,'legacy observation is never invented as a dated entry');
    await text(p).fill('Je prends davantage le temps avant de relancer.');
    await p.getByRole('button',{name:'Mon suivi',exact:true}).click();await p.getByRole('button',{name:'Mon journal',exact:true}).click();
    assert.equal(await text(p).inputValue(),'Je prends davantage le temps avant de relancer.');
    await p.reload();await text(p).waitFor();assert.equal(await text(p).inputValue(),'Je prends davantage le temps avant de relancer.');
    assert.equal(f.events.length,0,'typing does not create an entry');
    await add(p).click();await entry(p,'Je prends davantage le temps avant de relancer.').waitFor();
    assert.equal(await text(p).inputValue(),'');assert.equal(f.journal.get(member).length,1);assert.equal(f.journal.get(member)[0].code,null);
    await code(p).selectOption(A);await date(p).fill('2026-09-28');await text(p).fill('Une question, puis un silence.');await add(p).click();await entry(p,'Une question, puis un silence.').waitFor();
    await p.locator('#journal-period').selectOption('custom');await p.locator('#journal-from').fill('2026-09-28');await p.locator('#journal-to').fill('2026-09-28');
    await entry(p,'Une question, puis un silence.').waitFor();await entry(p,'Je prends davantage le temps avant de relancer.').waitFor({state:'hidden'});
    await p.locator('#feed-filter').selectOption('general');await p.getByText('Aucune évolution sur cette période. Tu peux élargir les dates ou en noter une.',{exact:true}).waitFor();
    await p.locator('#journal-period').selectOption('all');await entry(p,'Je prends davantage le temps avant de relancer.').waitFor();
    await p.reload();await entry(p,'Je prends davantage le temps avant de relancer.').waitFor();assert.equal(await p.locator('#feed-filter').inputValue(),'general');
    await p.locator('#feed-filter').selectOption('all');await entry(p,'Une question, puis un silence.').waitFor();
    assert.deepEqual(f.snapshots.get(member),oldSnapshots);assert.deepEqual(f.notes.get(member),oldNotes);
    console.log('Journal : brouillons, ajout général ou lié, période inclusive, filtres conservés et autres données intactes : OK');

    // Add from a priority, preserving the shared competency note and old observation.
    await p.getByRole('button',{name:'Mon suivi',exact:true}).click();
    await p.locator(`.priority-row [data-open=work][data-code="${A}"]`).click();
    assert.equal(await p.locator('[data-field=note]').inputValue(),oldNotes[A].texte);
    await p.getByText('Une question, puis un silence.',{exact:true}).last().waitFor();
    await p.getByRole('button',{name:'Noter une évolution',exact:true}).click();
    await text(p).fill('Mon client a trouvé ses mots seul.');await add(p).click();
    await p.locator('#dialog .work-entries').getByText('Mon client a trouvé ses mots seul.',{exact:true}).waitFor();
    await p.getByRole('button',{name:'Fermer',exact:true}).click();
    await p.locator('.priority-row').getByText(/Mon client a trouvé ses mots seul/).waitFor();
    await p.getByRole('button',{name:'Mon journal',exact:true}).click();await entry(p,'Mon client a trouvé ses mots seul.').waitFor();

    // Slow save: newer words stay a draft, and the first submission is unique.
    await code(p).selectOption('');f.control.journalDelay=700;
    await text(p).fill('Observation envoyée');await add(p).click();
    await p.getByRole('button',{name:'Ajout en cours…',exact:true}).waitFor();
    await text(p).fill('Nouveau texte pendant la sauvegarde');await entry(p,'Observation envoyée').waitFor();
    assert.equal(await text(p).inputValue(),'Nouveau texte pendant la sauvegarde');
    assert.equal(f.journal.get(member).filter(e=>e.texte==='Observation envoyée').length,1);
    f.control.journalDelay=0;f.control.offline=true;await add(p).click();
    await p.locator('.journal-pending summary').getByText(/ajout non confirmé/).waitFor();
    await p.reload();await text(p).waitFor();assert.equal(await text(p).inputValue(),'Nouveau texte pendant la sauvegarde');
    await p.locator('.journal-pending summary').getByText(/ajout non confirmé/).waitFor();
    f.control.offline=false;await p.evaluate(()=>window.dispatchEvent(new Event('online')));await entry(p,'Nouveau texte pendant la sauvegarde').waitFor();
    assert.equal(f.journal.get(member).filter(e=>e.texte==='Nouveau texte pendant la sauvegarde').length,1);
    // A lost response after the server commits does not duplicate on reload.
    let lost=false;await p.route('**/api/journal',async route=>{
      if(route.request().method()==='POST'&&!lost){lost=true;await route.fetch();await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({erreur:'Confirmation perdue'})});}else await route.continue();
    });
    await text(p).fill('Confirmée après reconnexion');await add(p).click();await p.locator('.journal-pending summary').getByText(/ajout non confirmé/).waitFor();
    await p.unroute('**/api/journal');await p.reload();await entry(p,'Confirmée après reconnexion').waitFor();
    await p.locator('.journal-pending details').waitFor({state:'detached'});
    assert.equal(f.journal.get(member).filter(e=>e.texte==='Confirmée après reconnexion').length,1);
    await p.locator('#journal-period').selectOption('month');await date(p).fill('2026-01-15');
    await text(p).fill('Retour sur une séance ancienne');await add(p).click();
    await p.getByRole('button',{name:'Voir cette évolution',exact:true}).click();await entry(p,'Retour sur une séance ancienne').waitFor();
    assert.equal(await p.locator('#journal-from').inputValue(),'2026-01-15');assert.equal(await p.locator('#journal-to').inputValue(),'2026-01-15');
    await p.locator('#journal-period').selectOption('all');await p.locator('#feed-filter').selectOption('all');
    console.log('Journal : fiche de priorité, mots saisis pendant l’ajout, coupure, rechargement et absence de doublon : OK');

    const other=await open();await code(other).selectOption('');await text(other).fill('Depuis le second appareil');await add(other).click();await entry(other,'Depuis le second appareil').waitFor();
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await entry(p,'Depuis le second appareil').waitFor();
    // Same browser, separate tabs: independent draft storage.
    const tab=await open(p.context());await code(tab).selectOption('');await text(tab).fill('Brouillon du deuxième onglet');
    await code(p).selectOption('');await text(p).fill('Brouillon du premier onglet');await p.reload();await text(p).waitFor();
    assert.equal(await text(p).inputValue(),'Brouillon du premier onglet');assert.equal(await text(tab).inputValue(),'Brouillon du deuxième onglet');
    await text(p).fill('');await text(tab).fill('');
    // Keyset pagination, older referential and no data from another member.
    const seeded=Array.from({length:45},(_,i)=>row('Évolution paginée '+i));
    const retired=row('Observation ancienne conservée','RETIREE-01','2026-01-01');retired.competence_nom='Compétence de l’ancien référentiel';
    f.journal.set(member,[...f.journal.get(member),...seeded,retired]);f.journal.set(randomUUID(),[row('Texte privé d’un autre compte')]);
    await p.reload();await p.locator('.timeline .event').first().waitFor();
    while(await p.locator('[data-journal-more]').count()){
      await p.locator('[data-journal-more]').click();await p.getByText('Chargement du journal…',{exact:true}).waitFor({state:'hidden'});
      if(await p.locator('[data-journal-more]').count())assert.notEqual(await p.locator('[data-journal-more]').getAttribute('tabindex'),'-1');
    }
    assert.equal(await p.locator('.timeline .event').count(),f.journal.get(member).length);
    await entry(p,'Observation ancienne conservée').waitFor();assert.equal(await p.getByText('Texte privé d’un autre compte',{exact:true}).count(),0);
    assert.equal(await p.locator('.event').filter({hasText:'Observation ancienne conservée'}).locator('button').count(),0);
    const dashboard=await open();await dashboard.getByRole('button',{name:'Mon suivi',exact:true}).click();
    await dashboard.locator('.priority-row').filter({has:dashboard.locator('[data-open=work][data-code="'+A+'"]')}).getByText(/Mon client a trouvé ses mots seul/).waitFor();
    console.log('Journal : deux appareils, deux onglets, pagination complète, progrès des priorités et référentiel ancien : OK');

    f.control.journalReadFailure=true;const failed=await open();await failed.getByRole('button',{name:'Réessayer',exact:true}).waitFor();
    assert.equal(await failed.getByText('Aucune évolution sur cette période. Tu peux élargir les dates ou en noter une.',{exact:true}).count(),0);
    f.control.journalReadFailure=false;await failed.getByRole('button',{name:'Réessayer',exact:true}).click();await failed.locator('.timeline .event').first().waitFor();
    const denied=await browser.newContext();contexts.push(denied);await denied.addInitScript(()=>{Storage.prototype.setItem=()=>{throw new DOMException('QuotaExceededError');};});
    const noStorage=await open(denied);await text(noStorage).fill('Brouillon sans stockage');
    await noStorage.locator('#source-storage-warning').waitFor();assert.match(await noStorage.locator('[data-journal-draft-status]').innerText(),/Garde cette page ouverte/);
    await noStorage.getByRole('button',{name:'Mon suivi',exact:true}).click();await noStorage.getByRole('button',{name:'Mon journal',exact:true}).click();
    assert.equal(await text(noStorage).inputValue(),'Brouillon sans stockage');
    await add(noStorage).click();await entry(noStorage,'Brouillon sans stockage').waitFor();
    await p.setViewportSize({width:390,height:844});
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){
      if(!await p.locator('.appearance').evaluate(el=>el.open))await p.locator('.appearance summary').click();
      await p.locator(`[name=theme][value=${theme}]`).check();
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      const violations=await p.evaluate(async()=> (await axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
      assert.deepEqual(violations,[]);
    }
    assert.deepEqual(errors,[]);assert.deepEqual(f.snapshots.get(member),oldSnapshots);assert.deepEqual(f.notes.get(member),oldNotes);
    console.log('Journal : lecture en échec, stockage refusé, mobile, thèmes et accessibilité : OK');
  }finally{await browser?.close();await new Promise(r=>f.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
