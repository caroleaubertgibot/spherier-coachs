// Isolated browser rehearsal. No production account or database connection.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const fs=require('node:fs');
const A='COM-02-01',B='COM-03-01',C='FON-01-03',D='FON-01-01',E='COM-01-01';
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const f=await startReprisePreview(0,{editable:true,pilotage:true});let browser;
  const original=structuredClone(f.latest(member)),originalNote=structuredClone(f.notes.get(member));
  const errors=[],contexts=[];
  const latest=()=>f.latest(member).blob;
  try{
    browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch();
    async function open(context){
      if(!context){context=await browser.newContext();contexts.push(context);}
      const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
      await p.goto(f.url+'/suivi');await p.getByRole('heading',{name:'Mon suivi',exact:true}).waitFor();return p;
    }
    async function reset(){
      for(const c of contexts.splice(0))await c.close();
      f.snapshots.set(member,[structuredClone(original)]);f.notes.set(member,structuredClone(originalNote));f.events.length=0;
      f.control.offline=false;f.control.snapshotDelay=0;
    }
    async function close(p){if(await p.locator('#dialog').evaluate(el=>el.open))await p.getByRole('button',{name:'Fermer',exact:true}).click();}
    async function evaluate(p,code=A){await close(p);await p.locator(`.priority-row [data-open=evaluate][data-code="${code}"]`).click();}
    async function priorities(p){await close(p);await p.getByRole('button',{name:'Ajuster mes priorités',exact:true}).click();}
    async function saved(p,kind){await p.locator(`[data-save-kind=${kind}] .save-state`).getByText(/^(Enregistré|À jour)$/).waitFor({timeout:15000});}
    async function failed(p,kind){await p.locator(`[data-save-kind=${kind}] .save-state`).getByText(/Non enregistré/).waitFor();}
    async function chooseReserve(p,code){if(!await p.locator('.priority-reserve').evaluate(el=>el.open))await p.locator('.priority-reserve summary').click();await p.locator(`#dialog [data-prio=add][data-code="${code}"]`).click();}
    const radio=(p,v)=>p.locator(`[name=level][value="${v}"]`);

    let p=await open();assert.equal(f.events.length,0,'opening a legacy account must not write');
    await evaluate(p);assert.equal(await radio(p,1).isChecked(),true);
    const initialNote=await p.locator('[data-field=note]').inputValue();
    await radio(p,3).check();await saved(p,'level');
    assert.equal(latest().levels[A],3);assert.equal(await p.locator('[data-field=note]').inputValue(),initialNote);
    assert.deepEqual(latest().selections,original.blob.selections);assert.deepEqual(latest().practice,original.blob.practice);
    await close(p);await p.locator('.priority-row').filter({has:p.locator(`[data-open=evaluate][data-code="${A}"]`)}).getByText(/Tu déclares maîtriser/).waitFor();
    assert.equal(await p.locator('.priority-row').count(),3,'mastery does not remove a priority');
    await priorities(p);await chooseReserve(p,D);
    await p.getByRole('heading',{name:'Quelle priorité remplacer ?',exact:true}).waitFor();
    await p.locator('[data-prio=replace][data-other="'+A+'"]').click();await saved(p,'priorities');
    assert.deepEqual(latest().selections.current,[D,B,C]);assert(latest().selections.later.includes(A));
    assert.equal(latest().practice[A].action,original.blob.practice[A].action);
    // Remove, choose none, and keep a deliberately empty ranking after reload.
    for(const code of [D,B,C]){
      await p.locator(`#dialog [data-prio=remove][data-code="${code}"]`).click();
      await p.getByRole('button',{name:'Continuer ainsi',exact:true}).waitFor();
      assert.equal(await p.evaluate(()=>document.activeElement?.textContent),'Continuer ainsi');
    }
    await saved(p,'priorities');await p.getByRole('button',{name:'Continuer ainsi',exact:true}).click();
    assert.deepEqual(latest().selections.current,[]);assert.equal(latest().priorites.mode,'manual');
    await p.reload();await p.getByText('Aucune priorité active. Tu peux en choisir jusqu’à trois.',{exact:true}).waitFor();
    assert.equal(await p.locator('.priority-row').count(),0);
    await priorities(p);await chooseReserve(p,A);await saved(p,'priorities');
    assert.deepEqual(latest().selections.current,[A]);await close(p);
    await p.locator(`.priority-row [data-open=work][data-code="${A}"]`).click();
    assert.equal(await p.locator('[data-field=note]').inputValue(),initialNote);
    assert.equal(await p.locator('[data-field=action]').inputValue(),original.blob.practice[A].action);
    console.log('Réévaluation, quatrième choix, retrait à zéro, retour de la note et de l’action : OK');

    await reset();p=await open();await evaluate(p);
    f.control.snapshotDelay=700;await radio(p,2).check();
    await p.locator('[data-save-kind=level] .save-state').getByText('Enregistrement…',{exact:true}).waitFor();
    await radio(p,1).check();await saved(p,'level');assert.equal(latest().levels[A],1,'undo while saving survives');
    f.control.snapshotDelay=0;f.control.offline=true;
    await radio(p,3).check();await failed(p,'level');
    await priorities(p);await p.locator(`[data-prio=remove][data-code="${B}"]`).click();await failed(p,'priorities');
    await p.reload();await evaluate(p);assert.equal(await radio(p,3).isChecked(),true);await failed(p,'level');
    assert.deepEqual(latest().selections.current,[A,B,C]);
    f.control.offline=false;await p.evaluate(()=>window.dispatchEvent(new Event('online')));await saved(p,'level');
    assert.equal(latest().levels[A],3);assert.deepEqual(latest().selections.current,[A,C]);
    assert.deepEqual(latest().practice,original.blob.practice);
    console.log('Réponse changée pendant sauvegarde, coupure, brouillon commun et rechargement : OK');

    await reset();p=await open();let other=await open();
    await evaluate(p,A);await evaluate(other,B);
    await radio(p,3).check();await saved(p,'level');
    await radio(other,1).check();await saved(other,'level');
    assert.equal(latest().levels[A],3);assert.equal(latest().levels[B],1);
    await priorities(p);await p.locator(`[data-prio=remove][data-code="${C}"]`).click();await saved(p,'priorities');
    assert.equal(latest().levels[B],1,'priority edit keeps the newer answer from another device');
    await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await other.locator('.priority-row').filter({has:other.locator(`[data-open=evaluate][data-code="${C}"]`)}).waitFor({state:'detached'});
    // Two edits to the same answer require a choice; no silent overwrite.
    await evaluate(p,A);await evaluate(other,A);
    await radio(p,2).check();await saved(p,'level');
    await radio(other,1).check();await other.locator('.snapshot-conflict').waitFor();assert.equal(latest().levels[A],2);
    await other.reload();await evaluate(other,A);await other.locator('.snapshot-conflict').waitFor();
    await other.getByRole('button',{name:'Utiliser le choix enregistré',exact:true}).click();await saved(other,'level');
    assert.equal(await radio(other,2).isChecked(),true);
    console.log('Deux appareils : modifications distinctes réunies, conflit de réponse explicite : OK');

    await reset();p=await open();other=await open(p.context());
    await priorities(p);await priorities(other);
    await p.locator(`[data-prio=remove][data-code="${A}"]`).click();await saved(p,'priorities');
    await other.locator(`[data-prio=remove][data-code="${B}"]`).click();await other.locator('.snapshot-conflict').waitFor();
    assert.deepEqual(latest().selections.current,[B,C]);
    await other.reload();await priorities(other);await other.locator('.snapshot-conflict').waitFor();
    await other.getByRole('button',{name:'Garder mon choix',exact:true}).click();await saved(other,'priorities');
    assert.deepEqual(latest().selections.current,[A,C]);
    // Remote refresh preserves an open list and its search input.
    await p.locator('.priority-explore summary').click();await p.locator('#candidate-search').fill('silence');
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await p.waitForFunction(code=>!!document.querySelector('#dialog [data-prio=remove][data-code="'+code+'"]'),A);
    assert.equal(await p.locator('#candidate-search').inputValue(),'silence');
    assert.equal(await p.locator('.priority-explore').evaluate(el=>el.open),true);
    console.log('Deux onglets : conflit de liste conservé après rechargement, recherche maintenue : OK');

    await reset();
    // An unanswered, skipped competency becomes evaluated without moving resume position.
    const skipped=original.blob.audit.passees[0];
    f.latest(member).blob.selections={current:[skipped],later:[]};f.latest(member).blob.priorites={themes:{},dimensions:{},classement:[skipped],mode:'manual',initialized:true};
    const c=f.referential.competencies.find(c=>c.id===A),theme=f.referential.themes.find(t=>t.id===c.theme);
    const resume={dimensionId:f.referential.dimensions.find(d=>d.name===theme.dimension).id,themeId:c.theme,code:A,mode:'dimension'};
    f.latest(member).blob.audit.derniere=resume;
    p=await open();await evaluate(p,skipped);await radio(p,2).check();await saved(p,'level');
    assert(!latest().audit.passees.includes(skipped));assert.deepEqual(latest().audit.derniere,resume);
    await close(p);await p.getByText('56 compétences restantes à évaluer',{exact:true}).waitFor();
    // Legacy rankings longer than three keep the tail in the reserve.
    await reset();f.latest(member).blob.priorites={themes:{},dimensions:{},classement:[A,B,C,D,E]};p=await open();
    assert.equal(await p.locator('.priority-row').count(),3);await priorities(p);
    await p.locator(`[data-prio=move][data-code="${B}"]`).click();await saved(p,'priorities');
    assert.deepEqual(latest().selections,{current:[B,A,C],later:[D,E]});
    assert.equal(await p.evaluate(()=>document.activeElement?.dataset.code),B);
    assert.equal(await p.evaluate(()=>document.activeElement?.dataset.prio),'remove');
    console.log('Compétence passée, contexte de reprise et ancien classement long : OK');

    await reset();const denied=await browser.newContext();contexts.push(denied);
    await denied.addInitScript(()=>{Storage.prototype.setItem=()=>{throw new DOMException('QuotaExceededError');};});
    p=await open(denied);await evaluate(p);f.control.offline=true;await radio(p,3).check();await failed(p,'level');
    assert.match(await p.locator('[data-save-kind=level]').innerText(),/Garde cette page ouverte/);
    await priorities(p);await p.locator(`[data-prio=remove][data-code="${B}"]`).click();await failed(p,'priorities');
    f.control.offline=false;await p.evaluate(()=>window.dispatchEvent(new Event('online')));await saved(p,'priorities');
    assert.equal(latest().levels[A],3);assert.deepEqual(latest().selections.current,[A,C]);
    await p.setViewportSize({width:390,height:844});await close(p);
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){
      await evaluate(p);
      if(!await p.locator('.appearance').evaluate(el=>el.open))await p.locator('.appearance summary').click();
      await p.locator(`[name=theme][value=${theme}]`).check();
      for(const kind of ['evaluate','priorities']){
        if(kind==='priorities')await priorities(p);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
        const violations=await p.evaluate(async()=> (await axe.run(document.querySelector('#dialog'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
        assert.deepEqual(violations,[]);
      }
    }
    assert.deepEqual(errors,[]);console.log('Stockage indisponible, mobile et accessibilité des réponses/priorités en clair et sombre : OK');
  }finally{await browser?.close();await new Promise(resolve=>f.server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
