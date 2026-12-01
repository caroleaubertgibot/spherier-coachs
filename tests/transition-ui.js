// Exact deployed HTML, disposable browsers and in-memory member data only.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {startFixture}=require('./progression-fixture');
const {handler:saveNote}=require('../netlify/functions/note');
const {handler:saveSnapshot}=require('../netlify/functions/snapshot');
const productionRef='a335e91e5db5dfdab2f0620aa4aed9ef6849997a';
const legacyHTML=execFileSync('git',['show',`${productionRef}:public/spherier-v2.html`],{encoding:'utf8'});
(async()=>{
  let oldPage=true;
  const fixture=await startFixture(undefined,{tour:false,serve:(req,res,url)=>{
    if(oldPage&&['/','/spherier-v2.html'].includes(url.pathname)){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(legacyHTML);return true;
    }
    return false;
  }});
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const errors=[],uuid=randomUUID(),[a,b,c]=fixture.referential.competencies.map(c=>c.id);
  const before={id:randomUUID(),cree_le:'2026-09-14T09:00:00Z',libelle:'Audit commencé avant la mise à jour',blob:{
    referential_version:1,levels:{[a]:1,[b]:2},selections:{current:[b],later:[a]},
    audit:{passees:[c],derniere:{dimensionId:fixture.referential.dimensions[0].id,themeId:fixture.referential.themes[0].id,code:c}},
    priorites:{themes:{},dimensions:{},classement:[]},
  }};
  fixture.snapshots.set(uuid,[structuredClone(before)]);
  fixture.notes.set(uuid,{[a]:{texte:'Note déjà enregistrée',cree_le:'2026-09-14T09:00:00Z',maj_le:'2026-09-14T09:00:00Z',revision:1}});
  const ready=page=>page.locator('body[data-pret=oui]').waitFor();
  const openNote=async page=>{await page.evaluate(code=>allerVersCompetence(code),a);if(!await page.locator('#note-champ').isVisible())await page.locator('#note-entete').click();};
  try{
    const context=await browser.newContext();
    // Exercise the real production-boundary responses; never invoke a valid write
    // through these handlers (the actual writes stay in the fixture).
    await context.route(/\/api\/(note|snapshot)$/,async route=>{
      const body=route.request().postDataJSON(),isNote=route.request().url().endsWith('/note');
      const versionKey=isNote?'base_revision':'base_snapshot_id';
      if(Object.hasOwn(body,versionKey))return route.continue();
      const response=await(isNote?saveNote:saveSnapshot)({httpMethod:'POST',body:JSON.stringify(body),headers:{'x-forwarded-for':'127.0.0.96'}});
      assert.equal(response.statusCode,428);
      if(isNote)await new Promise(r=>setTimeout(r,600));
      return route.fulfill({status:response.statusCode,headers:response.headers,body:response.body});
    });
    const old=await context.newPage();old.on('pageerror',e=>errors.push(e.message));
    await old.goto(`${fixture.url}/?c=${uuid}`);await ready(old);await openNote(old);
    assert.equal(await old.locator('#note-champ').inputValue(),'Note déjà enregistrée');
    await old.locator('#note-champ').fill('Une note commencée sur l’ancienne page');
    await old.waitForRequest(req=>req.url().endsWith('/api/note'));
    await old.locator('#note-champ').fill('Une note commencée sur l’ancienne page, avec les derniers mots');
    await old.waitForFunction(()=>document.querySelector('#note-etat').textContent.includes('Non enregistrée'));
    assert.match(await old.locator('#note-etat').innerText(),/nouvel onglet/);
    assert.equal(await old.evaluate(code=>localStorage.getItem(cleNote(code)),a),'Une note commencée sur l’ancienne page, avec les derniers mots');
    assert.equal(fixture.notes.get(uuid)[a].texte,'Note déjà enregistrée','une ancienne page ne remplace pas la note commune');
    await old.evaluate(({a,b})=>{brouillon.levels[a]=2;brouillon.current=[b];enregistrerBrouillon();},{a,b});
    assert.equal(await old.evaluate(()=>enregistrer()),false);
    const legacyDraft=await old.evaluate(()=>JSON.parse(localStorage.getItem(cleBrouillon())));
    assert.equal(legacyDraft.levels[a],2);assert.deepEqual(fixture.latest(uuid),before);

    // Another device worked meanwhile. An unversioned local copy must not win silently.
    const newer=structuredClone(before);newer.id=randomUUID();newer.cree_le='2026-10-25T09:00:00Z';newer.blob.levels[b]=3;
    fixture.snapshots.get(uuid).push(newer);oldPage=false;
    const current=await context.newPage();current.on('pageerror',e=>errors.push(e.message));
    await current.goto(`${fixture.url}/?c=${uuid}&vue=spherier`);await ready(current);
    assert.equal(await current.locator('#conflit-notice').count(),0);
    assert.equal(fixture.snapshots.get(uuid).length,2,'la lecture ne réécrit aucun snapshot');
    assert.equal(await current.evaluate(({b})=>brouillon.levels[b],{b}),3,'le nouvel appareil garde la réponse serveur');
    assert.equal((await current.evaluate(()=>JSON.parse(localStorage.getItem(cleBrouillon())).levels))[a],2);
    assert.equal(fixture.snapshots.get(uuid).length,2,'choisir la version enregistrée n’écrit rien');
    assert.equal((await current.evaluate(id=>JSON.parse(localStorage.getItem('spherier-recuperation-'+id)).local.levels,uuid))[a],2,'une copie du brouillon écarté reste conservée');
    await openNote(current);
    assert.equal(await current.locator('#note-champ').inputValue(),'Une note commencée sur l’ancienne page, avec les derniers mots');
    await current.waitForFunction(()=>document.querySelector('#note-etat').textContent==='Enregistrée');
    assert.equal(fixture.notes.get(uuid)[a].texte,'Une note commencée sur l’ancienne page, avec les derniers mots');
    assert.deepEqual(fixture.snapshots.get(uuid)[0],before,'le snapshot historique est inchangé');

    // Returning to the still-open legacy page cannot revert the newer state.
    await old.evaluate(()=>enregistrer());
    assert.equal(fixture.snapshots.get(uuid).length,2);
    assert.equal(fixture.latest(uuid).blob.levels[b],3);

    // An old unversioned draft is retained privately but cannot overwrite the server.
    const choice=await browser.newContext();
    const local={...legacyDraft,passees:[c],derniere:{dimensionId:fixture.referential.dimensions[0].id,themeId:fixture.referential.themes[0].id,code:c}};
    await choice.addInitScript(({uuid,local})=>localStorage.setItem('spherier-v2-brouillon-'+uuid,JSON.stringify(local)),{uuid,local});
    const recovered=await choice.newPage();
    await recovered.goto(`${fixture.url}/?c=${uuid}&vue=spherier`);await ready(recovered);
    assert.equal(await recovered.locator('#conflit-notice').count(),0);
    assert.equal(fixture.latest(uuid).blob.levels[a],1);
    assert.equal(fixture.snapshots.get(uuid).length,2);
    assert.ok(fixture.latest(uuid).blob.audit.passees.includes(c));
    assert.equal(fixture.latest(uuid).blob.audit.derniere.code,c);
    assert.deepEqual(fixture.snapshots.get(uuid)[0],before);
    assert.deepEqual(fixture.snapshots.get(uuid)[1],newer);
    await choice.close();
    assert.deepEqual(errors,[]);
    console.log('Transition : anciennes écritures refusées, notes conservées, priorité aux réponses enregistrées et archive locale des brouillons écartés : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
