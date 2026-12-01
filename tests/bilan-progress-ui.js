const assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const f=await startReprisePreview(0,{editable:true,pilotage:true,journal:true,bilans:true,timeline:true,progress:true});let browser;
  try{
    browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();const context=await browser.newContext(),p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
    const old=structuredClone(f.latest(member)),notes=structuredClone(f.notes.get(member)),A='COM-02-01',B='COM-03-01',outside='FON-01-01';
    const snapshot=(date,levels,kind='autosave')=>({...structuredClone(old),id:randomUUID(),cree_le:date,blob:{...structuredClone(old.blob),kind,levels:{...old.blob.levels,...levels},...(kind==='checkpoint'?{checkpoint:{id:randomUUID(),observation:'Mon point de recul.'}}:{})}});
    const first=snapshot('2026-06-01T12:00:00Z',{[A]:3},'checkpoint');
    const middle=snapshot('2026-10-10T12:00:00Z',{[A]:2,[B]:3,[outside]:3});
    const target=snapshot('2026-10-25T12:00:00Z',{[A]:3,[B]:2,[outside]:3},'checkpoint');
    const future=snapshot('2026-10-26T12:00:00Z',{[A]:1,[B]:1,[outside]:1});f.snapshots.set(member,[first,old,middle,target,future]);const before=structuredClone(f.snapshots.get(member));
    const open=async()=>{await p.goto(f.url+'/suivi?vue=journal');await p.locator(`[data-open=bilan-entry][data-code="${target.id}"]`).click();await p.locator('#bilan-progress li').first().waitFor();};
    await open();await p.getByRole('heading',{name:'Là où j’ai progressé ces 3 derniers mois',exact:true}).waitFor();assert.equal(await p.getByRole('heading',{name:'Mon sphérier à cette date',exact:true}).count(),0);
    assert.equal(await p.locator('#bilan-progress li').count(),3);
    assert.match(await p.locator('#bilan-progress').innerText(),/Réponse au bilan/);assert.match(await p.locator('#bilan-progress').innerText(),/25 juillet 2026/);
    const ref=await(await fetch(f.url+'/reference.json')).json();await p.locator('#bilan-progress').getByRole('heading',{name:ref.competencies.find(c=>c.id===outside).name,exact:true}).waitFor();
    assert.deepEqual(f.snapshots.get(member),before);assert.equal(f.events.length,0);
    await p.evaluate(()=>window.print=()=>{window.__printed=true;});await p.getByRole('button',{name:'Imprimer ce bilan',exact:true}).click();assert.equal(await p.evaluate(()=>window.__printed),true);assert.match(await p.locator('.print-sheet').innerText(),/Là où j’ai progressé ces 3 derniers mois/);
    await p.evaluate(()=>document.querySelector('.print-sheet').remove());
    await p.getByRole('button',{name:'Fermer',exact:true}).click();
    f.control.progressReadFailure=true;await p.locator(`[data-open=bilan-entry][data-code="${target.id}"]`).click();await p.getByRole('button',{name:'Réessayer les progrès',exact:true}).waitFor();await p.getByRole('heading',{name:'Mes priorités à cette date',exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Imprimer ce bilan',exact:true}).isDisabled(),true);
    f.control.progressReadFailure=false;await p.getByRole('button',{name:'Réessayer les progrès',exact:true}).click();await p.locator('#bilan-progress li').first().waitFor();
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);const result=await p.evaluate(()=>axe.run('#dialog',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));assert.deepEqual(result.violations.map(v=>v.id),[]);}
    await p.setViewportSize({width:390,height:844});assert.equal(await p.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth),true);
    // A late progress response must not replace another bilan opened meanwhile.
    await p.getByRole('button',{name:'Fermer',exact:true}).click();f.control.progressReadDelay=400;await p.locator(`[data-open=bilan-entry][data-code="${target.id}"]`).click();await p.getByText('Recherche des progrès enregistrés…',{exact:true}).waitFor();await p.getByRole('button',{name:'Fermer',exact:true}).click();
    await p.locator(`[data-open=bilan-entry][data-code="${first.id}"]`).click();await p.getByText('Il faut au moins deux évaluations d’une même compétence pour repérer un progrès. Une première réponse seule ne suffit pas.',{exact:true}).waitFor();assert.equal(await p.locator('#bilan-progress li').count(),0);
    assert.deepEqual(f.notes.get(member),notes);assert.deepEqual(errors,[]);
    console.log('Progrès UI : toutes les compétences, hausse suivie de baisse, bilan ancien, impression, panne/reprise, réponse tardive, mobile et thèmes : OK');
  }finally{await browser?.close();await new Promise(r=>f.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
