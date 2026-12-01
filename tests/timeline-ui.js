const assert=require('node:assert/strict'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const f=await startReprisePreview(0,{editable:true,pilotage:true,journal:true,bilans:true,timeline:true});let browser;
  const errors=[],A='COM-02-01';
  try{
    browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch();const context=await browser.newContext({timezoneId:'Europe/Paris'}),p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    const current=structuredClone(f.latest(member)),notes=structuredClone(f.notes.get(member));
    const checkpoint=(text,stamp='2026-10-25T09:00:00Z')=>({...structuredClone(current),id:randomUUID(),cree_le:stamp,libelle:'Bilan du mois',blob:{...structuredClone(current.blob),kind:'checkpoint',checkpoint:{id:randomUUID(),observation:text}}});
    const first=checkpoint('Je prends davantage de temps pour écouter.');const empty=checkpoint('','2026-10-20T09:00:00Z');f.snapshots.set(member,[current,empty,first]);
    f.journal.set(member,[{client_id:member,id:randomUUID(),date_observation:'2026-10-24',code:A,texte:'J’ai laissé un silence.',competence_nom:'Compétence A',referential_version:1,cree_le:'2026-10-24T09:00:00Z'}]);
    const snapshotBefore=structuredClone(f.snapshots.get(member)),journalBefore=structuredClone(f.journal.get(member));
    await p.goto(f.url+'/suivi?vue=journal');await p.locator('.timeline').getByText(first.blob.checkpoint.observation,{exact:true}).waitFor();
    assert.equal(await p.locator('.event-bilan').count(),2);assert.equal(await p.locator('.timeline .event').count(),3);assert.equal(f.events.length,0);await p.getByText('Aucune observation saisie pour ce bilan.',{exact:true}).waitFor();
    assert.deepEqual(f.snapshots.get(member),snapshotBefore);assert.deepEqual(f.journal.get(member),journalBefore);
    // Read an existing bilan and return to the same entry/filter without writing anything.
    await p.locator(`[data-open=bilan-entry][data-code="${first.id}"]`).click();await p.locator('#bilan-detail').getByText(first.blob.checkpoint.observation,{exact:true}).waitFor();await p.getByRole('button',{name:'Fermer',exact:true}).click();
    assert.equal(await p.locator(`[data-open=bilan-entry][data-code="${first.id}"]`).evaluate(el=>el===document.activeElement),true);
    await p.locator('#feed-filter').selectOption(A);await p.locator('.timeline').getByText('J’ai laissé un silence.',{exact:true}).waitFor();await p.locator('.event-bilan').waitFor({state:'detached'});
    await p.locator('#feed-filter').selectOption('general');await p.locator('.event-bilan').first().waitFor();assert.equal(await p.locator('.timeline .event:not(.event-bilan)').count(),0);
    await p.locator('#feed-filter').selectOption('all');await p.locator('#journal-period').selectOption('custom');await p.locator('#journal-from').fill('2026-10-24');await p.locator('#journal-to').fill('2026-10-24');await p.locator('.timeline').getByText('J’ai laissé un silence.',{exact:true}).waitFor();await p.locator('.event-bilan').waitFor({state:'detached'});
    await p.locator('#journal-period').selectOption('all');await p.locator('.event-bilan').first().waitFor();
    // Creating a bilan refreshes the journal without creating a duplicate journal record.
    await p.getByRole('button',{name:'Mon suivi',exact:true}).click();await p.getByRole('button',{name:'Faire mon bilan',exact:true}).click();await p.locator('#bilan-draft').fill('Mon nouveau point de recul.');await p.getByRole('button',{name:'Créer ce bilan daté',exact:true}).click();await p.locator('#bilan-detail').getByText('Mon nouveau point de recul.',{exact:true}).waitFor();await p.getByRole('button',{name:'Fermer',exact:true}).click();await p.getByRole('button',{name:'Mon journal',exact:true}).click();await p.locator('.timeline').getByText('Mon nouveau point de recul.',{exact:true}).waitFor();
    assert.deepEqual(f.journal.get(member),journalBefore);assert.equal(await p.locator('.timeline').getByText('Mon nouveau point de recul.',{exact:true}).count(),1);
    await p.locator('[name=observation]').fill('Une nouvelle observation.');await p.getByRole('button',{name:'Ajouter au journal',exact:true}).click();await p.locator('.timeline').getByText('Une nouvelle observation.',{exact:true}).waitFor();await p.reload();await p.locator('.timeline').getByText('Mon nouveau point de recul.',{exact:true}).waitFor();
    // More than one page, both types interleaved, and an observation added out of period.
    const bulk=Array.from({length:25},(_,i)=>checkpoint('Bilan paginé '+i,`2026-10-10T09:00:00.${String(i).padStart(6,'0')}Z`));f.snapshots.set(member,[...f.snapshots.get(member),...bulk]);
    f.journal.set(member,[...f.journal.get(member),...Array.from({length:25},(_,i)=>({client_id:member,id:randomUUID(),date_observation:'2026-10-10',code:null,texte:'Observation paginée '+i,competence_nom:null,referential_version:1,cree_le:`2026-10-10T09:00:00.${String(i).padStart(6,'0')}Z`}))]);
    await p.reload();await p.getByRole('button',{name:'Voir les entrées précédentes',exact:true}).waitFor();assert.equal(await p.locator('.timeline .event').count(),20);
    await p.getByRole('button',{name:'Voir les entrées précédentes',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.timeline .event').length===40);await p.getByRole('button',{name:'Voir les entrées précédentes',exact:true}).click();await p.waitForFunction(()=>document.querySelectorAll('.timeline .event').length===55);assert.equal(await p.getByRole('button',{name:'Voir les entrées précédentes',exact:true}).count(),0);
    await p.locator('#journal-period').selectOption('month');
    await p.locator('[name=date]').fill('2026-01-10');await p.locator('[name=observation]').fill('Une observation ancienne.');await p.getByRole('button',{name:'Ajouter au journal',exact:true}).click();await p.getByRole('button',{name:'Voir cette évolution',exact:true}).click();await p.locator('.timeline').getByText('Une observation ancienne.',{exact:true}).waitFor();
    // Neither a failure in the bilan source nor one in the journal can look like an empty feed.
    f.control.historyReadFailure=true;await p.reload();await p.getByRole('button',{name:'Réessayer',exact:true}).waitFor();assert.equal(await p.locator('.timeline li.empty').count(),0);f.control.historyReadFailure=false;await p.getByRole('button',{name:'Réessayer',exact:true}).click();await p.locator('.timeline').getByText('Une observation ancienne.',{exact:true}).waitFor();
    await p.locator('#journal-period').selectOption('all');await p.locator('#feed-filter').selectOption('all');await p.locator('.event-bilan').first().waitFor();
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);const result=await p.evaluate(()=>axe.run('#journal-results',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(result.violations.map(v=>v.id),[]);}
    await p.setViewportSize({width:390,height:844});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await p.locator('[data-open=bilan-entry]').first().click();await p.locator('#bilan-detail').waitFor();assert.equal(await p.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth),true);
    assert.deepEqual(errors,[]);assert.deepEqual(f.notes.get(member),notes);
    console.log('Journal/bilans UI : ancien bilan, création, relecture, filtres, retour au journal, pagination, erreurs, mobile et contraste : OK');
  }finally{await browser?.close();await new Promise(resolve=>f.server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
