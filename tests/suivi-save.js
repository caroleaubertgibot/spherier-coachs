// Integration rehearsal only: the real state composer, fictional members in memory.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const fs=require('node:fs');
const A='COM-02-01',B='COM-03-01';
(async()=>{
  const {startReprisePreview,member}=await import('../design/serve-reprise.mjs');
  const fixture=await startReprisePreview(0,{editable:true});let browser;
  const errors=[];
  try{
    browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch();
    const ctx=await browser.newContext(),device=await browser.newContext();
    async function open(context=ctx){
      const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
      await p.goto(fixture.url+'/suivi');await p.getByRole('heading',{name:'Mon suivi',exact:true}).waitFor();await card(p);return p;
    }
    async function card(p,code=A){
      if(await p.locator('#dialog').evaluate(el=>el.open))await p.getByRole('button',{name:'Fermer',exact:true}).click();
      await p.locator(`.priority-row [data-open=work][data-code="${code}"]`).click();
    }
    const field=(p,key)=>p.locator(`[data-field="${key}"]`);
    const status=(p,kind)=>p.locator(`[data-save-kind="${kind}"] .save-state`);
    const retry=(p,kind)=>p.locator(`[data-save-kind="${kind}"] [data-save-retry]`);
    async function saved(p,kind){try{await status(p,kind).getByText(kind==='note'?'Enregistrée':'Enregistré',{exact:true}).waitFor({timeout:12000});}catch(error){console.error({kind,status:await status(p,kind).innerText(),note:await field(p,'note').inputValue(),action:await field(p,'action').count()?await field(p,'action').inputValue():null,storedNote:fixture.notes.get(member)[A],events:fixture.events.slice(-4)});throw error;}}
    async function failed(p,kind){await status(p,kind).getByText(/Non enregistr/).waitFor();}
    async function reload(p){await p.reload();await p.getByRole('heading',{name:'Mon suivi',exact:true}).waitFor();await card(p);}
    const original=structuredClone(fixture.latest(member)),p=await open();
    assert.equal(fixture.events.length,0,'opening must not save');
    assert.equal(await field(p,'note').getAttribute('maxlength'),'4000');
    assert.equal(await field(p,'action').getAttribute('maxlength'),'2000');
    fixture.control.noteDelay=650;
    await field(p,'note').fill('Une première phrase');
    await status(p,'note').getByText('Enregistrement…',{exact:true}).waitFor();
    await field(p,'note').fill('Une première phrase, complétée pendant la sauvegarde.');
    await p.getByRole('button',{name:'Voir la compétence',exact:true}).click();
    assert.equal(await field(p,'note').inputValue(),'Une première phrase, complétée pendant la sauvegarde.');
    await saved(p,'note');
    assert.equal(fixture.notes.get(member)[A].texte,'Une première phrase, complétée pendant la sauvegarde.');
    assert.equal(fixture.snapshots.get(member).length,1,'a note never writes a snapshot');
    fixture.control.noteDelay=0;await reload(p);
    assert.equal(await field(p,'note').inputValue(),'Une première phrase, complétée pendant la sauvegarde.');
    await field(p,'note').fill('');await field(p,'note').press('Tab');await saved(p,'note');
    assert.equal(fixture.notes.get(member)[A].texte,'','clearing the note is saved');
    fixture.control.snapshotDelay=650;
    await field(p,'action').fill('Poser une question');
    await status(p,'practice').getByText('Enregistrement…',{exact:true}).waitFor();
    await field(p,'action').fill('Poser une question, puis attendre la réponse complète.');
    await saved(p,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,'Poser une question, puis attendre la réponse complète.');
    const preserved=fixture.latest(member).blob;
    for(const [code,level] of Object.entries(original.blob.levels))assert.equal(preserved.levels[code],level);
    assert.deepEqual(preserved.selections,original.blob.selections);
    assert.deepEqual(preserved.priorites.themes,original.blob.priorites.themes);
    assert.deepEqual(preserved.audit.passees,original.blob.audit.passees);
    assert.equal(preserved.audit.derniere,original.blob.audit.derniere);
    assert.equal(preserved.practice[A].observation,original.blob.practice[A].observation);
    assert.equal(preserved.practice[A].situation,original.blob.practice[A].situation);
    assert.equal(preserved.kind,'autosave');
    // Undoing while a request is pending is still a new intent to save.
    const beforeUndo=preserved.practice[A].action;
    await field(p,'action').fill('Texte temporaire');
    await status(p,'practice').getByText('Enregistrement…',{exact:true}).waitFor();
    await field(p,'action').fill(beforeUndo);await saved(p,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,beforeUndo);
    fixture.control.snapshotDelay=0;
    console.log('Sauvegarde lente, navigation et données existantes conservées : OK');

    fixture.control.offline=true;
    await field(p,'note').fill('Ma note pendant la coupure');await field(p,'note').press('Tab');
    await field(p,'action').fill('Mon action pendant la coupure');await field(p,'action').press('Tab');
    await failed(p,'note');await failed(p,'practice');
    await reload(p);
    assert.equal(await field(p,'note').inputValue(),'Ma note pendant la coupure');
    assert.equal(await field(p,'action').inputValue(),'Mon action pendant la coupure');
    await failed(p,'note');await failed(p,'practice');
    fixture.control.offline=false;
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await saved(p,'note');await saved(p,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,'Mon action pendant la coupure');
    const other=await open(device);
    assert.equal(await field(other,'note').inputValue(),'Ma note pendant la coupure');
    await field(p,'note').fill('Depuis mon ordinateur');await field(p,'note').press('Tab');await saved(p,'note');
    await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
    // textarea.value is intentionally checked, not its initial text node.
    await other.waitForFunction(()=>document.querySelector('[data-field=note]').value==='Depuis mon ordinateur').catch(async error=>{console.error({otherNote:await field(other,'note').inputValue(),otherStatus:await status(other,'note').innerText(),mainNote:await field(p,'note').inputValue(),mainStatus:await status(p,'note').innerText(),stored:fixture.notes.get(member)[A],last:fixture.events.filter(e=>e.path==='/api/note').slice(-5)});throw error;});
    fixture.control.offline=true;
    await field(p,'note').fill('Texte envoyé tard');await field(p,'note').press('Tab');await failed(p,'note');
    fixture.control.offline=false;
    await field(other,'note').fill('Depuis mon téléphone');await field(other,'note').press('Tab');await saved(other,'note');
    await retry(p,'note').click();await saved(p,'note');
    assert.equal(fixture.notes.get(member)[A].texte,'Texte envoyé tard','last received note wins');
    assert.equal(await p.getByText(/Récupérer la note/).count(),0);
    console.log('Coupure, reprise des brouillons et dernière sauvegarde de note entre appareils : OK');

    // Two clients changing different competencies retain both changes.
    await reload(p);await reload(other);await card(other,B);
    fixture.control.offline=true;
    await field(p,'action').fill('Action sur les questions');await field(p,'action').press('Tab');await failed(p,'practice');
    await field(other,'action').fill('Action sur les silences');await field(other,'action').press('Tab');await failed(other,'practice');
    fixture.control.offline=false;await retry(p,'practice').click();await saved(p,'practice');
    await retry(other,'practice').click();await saved(other,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,'Action sur les questions');
    assert.equal(fixture.latest(member).blob.practice[B].action,'Action sur les silences');
    // An overlapping edit is explicit, remains blocked through reload, then is resolved.
    await reload(p);await reload(other);fixture.control.offline=true;
    await field(p,'action').fill('Action depuis le premier appareil');await field(p,'action').press('Tab');await failed(p,'practice');
    await field(other,'action').fill('Action depuis le second appareil');await field(other,'action').press('Tab');await failed(other,'practice');
    fixture.control.offline=false;await retry(p,'practice').click();await saved(p,'practice');
    await retry(other,'practice').click();await other.locator('.practice-conflict').waitFor();
    assert.equal(fixture.latest(member).blob.practice[A].action,'Action depuis le premier appareil');
    await reload(other);await other.locator('.practice-conflict').waitFor();
    await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await other.getByText('Comparer les textes',{exact:true}).click();
    assert.match(await other.locator('.practice-conflict').innerText(),/Action depuis le premier appareil/);
    assert.equal(await field(other,'action').inputValue(),'Action depuis le second appareil');
    await other.getByRole('button',{name:'Garder mon texte',exact:true}).click();await saved(other,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,'Action depuis le second appareil');
    console.log('Deux appareils : fusion des actions distinctes, conflit conservé après rechargement et choix explicite : OK');

    // Lost response after commit, with newer words: recover without a false conflict.
    await reload(p);
    let drop=true;
    await p.route('**/api/snapshot',async route=>{
      if(drop){drop=false;await route.fetch();await route.abort('failed');}else await route.continue();
    });
    await field(p,'action').fill('Réponse perdue après enregistrement');await field(p,'action').press('Tab');await failed(p,'practice');
    await p.unroute('**/api/snapshot');
    await field(p,'action').fill('Réponse perdue après enregistrement, avec mes derniers mots');
    await reload(p);await saved(p,'practice');
    assert.equal(await p.locator('.practice-conflict').count(),0);
    assert.equal(fixture.latest(member).blob.practice[A].action,'Réponse perdue après enregistrement, avec mes derniers mots');

    const denied=await browser.newContext();
    await denied.addInitScript(()=>{Storage.prototype.setItem=()=>{throw new DOMException('QuotaExceededError');};});
    const noStorage=await open(denied);
    await noStorage.locator('#source-storage-warning').waitFor();fixture.control.offline=true;
    await field(noStorage,'note').fill('Note gardée dans la page');await field(noStorage,'note').press('Tab');
    await field(noStorage,'action').fill('Action gardée dans la page');await field(noStorage,'action').press('Tab');
    await failed(noStorage,'note');await failed(noStorage,'practice');
    assert.match(await status(noStorage,'note').innerText(),/Garde cette page ouverte/);
    assert.match(await status(noStorage,'practice').innerText(),/Garde cette page ouverte/);
    await card(noStorage,B);await card(noStorage);
    assert.equal(await field(noStorage,'note').inputValue(),'Note gardée dans la page');
    assert.equal(await field(noStorage,'action').inputValue(),'Action gardée dans la page');
    fixture.control.offline=false;
    await noStorage.evaluate(()=>window.dispatchEvent(new Event('online')));
    await saved(noStorage,'note');await saved(noStorage,'practice');
    console.log('Réponse perdue après écriture et stockage local refusé : OK');

    // Two tabs of the same browser keep separate pending drafts.
    await reload(p);const tab=await open(ctx);fixture.control.offline=true;
    await field(p,'note').fill('Note du premier onglet');await field(p,'note').press('Tab');
    await field(p,'action').fill('Action du premier onglet');await field(p,'action').press('Tab');
    await failed(p,'note');await failed(p,'practice');
    await field(tab,'note').fill('Note du second onglet');await field(tab,'note').press('Tab');
    await field(tab,'action').fill('Action du second onglet');await field(tab,'action').press('Tab');
    await failed(tab,'note');await failed(tab,'practice');
    await reload(p);await failed(p,'note');await failed(p,'practice');
    assert.equal(await field(p,'note').inputValue(),'Note du premier onglet');
    assert.equal(await field(p,'action').inputValue(),'Action du premier onglet');
    fixture.control.offline=false;await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await saved(p,'note');await saved(p,'practice');
    await retry(tab,'note').click();await saved(tab,'note');
    await retry(tab,'practice').click();await tab.locator('.practice-conflict').waitFor();
    await tab.getByRole('button',{name:'Utiliser le texte enregistré',exact:true}).click();await saved(tab,'practice');
    assert.equal(fixture.latest(member).blob.practice[A].action,'Action du premier onglet');
    assert.equal(fixture.notes.get(member)[A].texte,'Note du second onglet');
    console.log('Deux onglets : brouillons indépendants, choix de la version serveur sans écrasement : OK');

    // Narrow screen and accessible save feedback in both validated themes.
    await reload(p);await p.setViewportSize({width:390,height:844});
    await p.addScriptTag({content:fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')});
    for(const theme of ['light','dark']){
      if(!await p.locator('#dialog .appearance').evaluate(el=>el.open))await p.locator('#dialog .appearance summary').click();
      await p.locator(`[name=theme][value=${theme}]`).check();
      const overflow=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false);
      const violations=await p.evaluate(async()=> (await axe.run(document.querySelector('#dialog'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
      assert.deepEqual(violations,[]);
    }
    await reload(p);assert.equal(await p.locator('html').getAttribute('data-theme'),'dark','theme preference survives reload');
    assert.deepEqual(errors,[]);console.log('Mon suivi : notes et actions enregistrées, mobile et accessibilité clair/sombre : OK');
  }finally{await browser?.close();await new Promise(resolve=>fixture.server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
