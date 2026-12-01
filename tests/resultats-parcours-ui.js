const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {startFixture}=require('./progression-fixture');
const {markersFirstPerson}=require('../markers-first-person');

(async()=>{
  const reference=structuredClone(require('../design/2026-10-23-couleurs/reference.json'));
  reference.competencies.forEach(c=>{c.markers=markersFirstPerson(c.id,c.markers);});
  const fixture=await startFixture(reference,{tour:false});
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const user='00000000-0000-4000-8000-000000000088';
  const theme=reference.themes.find(t=>t.id===reference.competencies.find(c=>c.id==='FON-01-01').theme);
  const dimension=reference.dimensions.find(d=>d.name===theme.dimension);
  const codes=reference.competencies.filter(c=>c.theme===theme.id).map(c=>c.id);
  const args={themeId:theme.id,dimensionId:dimension.id};
  const settled=()=>page.waitForFunction(()=>elVoile.classList.contains('visible')&&getComputedStyle(elVoile).opacity==='1');
  const result=async()=>{await page.evaluate(args=>ouvrirResultatTheme(args),args);await settled();};
  try{
    fixture.notes.set(user,{[codes[0]]:{texte:'Note personnelle à conserver.',revision:1,maj_le:'2026-10-27T09:00:00Z'}});
    await page.goto(`${fixture.url}/?c=${user}&vue=spherier`);
    await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(codes=>{
      brouillon.levels=Object.fromEntries(codes.map((c,i)=>[c,i===1?1:2]));
      brouillon.current=[];brouillon.later=[];brouillon.passees=[];
      brouillon.priorites={themes:{},dimensions:{},classement:[],initialized:true};
      brouillon.practice={[codes[0]]:{action:'Action déjà notée.'}};
    },codes);
    assert.equal(await page.evaluate(()=>enregistrer()),true);
    const before=structuredClone(fixture.latest(user).blob);
    await page.evaluate(args=>ouvrirTheme(args.themeId,args.dimensionId),args);await settled();
    assert.equal(await page.locator('body').getAttribute('data-panneau'),'resultat-theme','une thématique terminée ouvre directement son bilan');
    assert.deepEqual(fixture.latest(user).blob,before,'consulter le bilan ne change aucune réponse');
    await page.locator('#audit-voir-competences').click();
    await page.locator('#theme-evaluer').waitFor();
    await result();
    await page.locator('#audit-modifier-theme').click();
    await page.locator('#situer-reponses').waitFor();
    await result();
    assert.equal(await page.locator('[data-resultat-prioriser]').isVisible(),true);
    assert.equal(await page.locator('.priorite-ligne').first().getAttribute('data-prio-code'),codes[1]);
    assert.equal(await page.locator('.priorite-actions button').first().textContent(),'Ajouter au backlog de travail');
    assert.equal(await page.locator('.audit-bilan-suite').evaluate(el=>getComputedStyle(el).position),'sticky');
    const menu=await page.locator('#theme-menu-button').boundingBox(),reduce=await page.locator('#panneau-plein-ecran').boundingBox();
    assert.ok(menu.x+menu.width<=reduce.x,'Le menu ne recouvre pas Réduire');
    await page.screenshot({path:'/tmp/spherier-resultat-theme-20261027.png'});
    await page.locator('[data-resultat-prioriser]').click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'priorites-theme-titre');
    await page.locator(`[data-prio-action="later"][data-code="${codes[1]}"]`).click();
    await page.waitForFunction(()=>!estModifie());
    assert.deepEqual(fixture.latest(user).blob.selections,{current:[],later:[codes[1]]});
    assert.deepEqual(fixture.latest(user).blob.levels,before.levels);
    assert.deepEqual(fixture.latest(user).blob.practice,before.practice);
    await page.reload();await page.locator('body[data-pret="oui"]').waitFor();await result();
    assert.match(await page.locator(`[data-prio-code="${codes[1]}"]`).textContent(),/Dans mon backlog de travail/);
    await page.locator(`[data-prio-action="remove"][data-code="${codes[1]}"]`).click();
    await page.waitForFunction(()=>!estModifie());
    assert.deepEqual(fixture.latest(user).blob.selections,{current:[],later:[]});
    await page.locator('[data-suite="continuer"]').click();
    await page.locator('#situer-reponses').waitFor();
    assert.equal(await page.evaluate(()=>situer.contexte.dimensionId),dimension.id);
    assert.notEqual(await page.evaluate(()=>situer.contexte.themeId),theme.id);

    // Even a mastered item previously reserved remains visible and removable.
    await page.evaluate(codes=>{brouillon.levels[codes[0]]=3;brouillon.later=[codes[0]];},codes);
    await result();assert.equal(await page.locator(`[data-prio-code="${codes[0]}"]`).count(),1);
    await page.evaluate(codes=>{codes.forEach(c=>brouillon.levels[c]=3);brouillon.later=[];},codes);
    await result();assert.equal(await page.locator('[data-resultat-prioriser]').count(),0);
    assert.match(await page.locator('.priorites-vide').textContent(),/Aucune compétence à travailler/);

    // Completing the very last theme still offers its shortlist and the final handoff.
    await page.evaluate(args=>{
      brouillon.levels=Object.fromEntries(etat.referentiel.competencies.map(c=>[c.id,2]));brouillon.passees=[];
      situer={contexte:{...args,suite:'theme'}};
      return terminerTheme();
    },args);
    assert.equal(await page.locator('body').getAttribute('data-panneau'),'resultat-theme');
    assert.match(await page.locator('.audit-vers-suivi').textContent(),/Ton audit est terminé/);
    assert.equal(await page.locator('[data-suite="continuer"]').count(),0);
    assert.equal(await page.locator('#priorites-theme').count(),1);
    await page.locator(`[data-prio-action="later"][data-code="${codes[0]}"]`).click();
    // Navigation waits for the pending autosave, including the last shortlist choice.
    fixture.control.snapshotDelay=300;
    await page.locator('[data-suite="suivi"]').click();await page.waitForURL('**/suivi?**');
    await page.getByRole('heading',{name:'Organiser mes priorités',exact:true}).waitFor();
    assert.equal(await page.locator('[data-priority-tab=active]').getAttribute('aria-selected'),'true');
    assert.deepEqual(fixture.latest(user).blob.selections.later,[codes[0]]);
    assert.equal(Object.keys(fixture.latest(user).blob.levels).length,192);
    assert.equal(fixture.notes.get(user)[codes[0]].texte,'Note personnelle à conserver.');
    assert.deepEqual(fixture.latest(user).blob.practice,before.practice);

    await page.goto(`${fixture.url}/?c=${user}&vue=spherier`);await page.locator('body[data-pret="oui"]').waitFor();
    await page.evaluate(()=>ouvrirResultatAudit());
    await settled();
    assert.equal(await page.locator('[data-suite="suivi"]').isVisible(),true);
    await page.screenshot({path:'/tmp/spherier-fin-audit-20261027.png'});
    await page.evaluate(code=>{brouillon.levels[code]=0;brouillon.passees=[code];ouvrirResultatAudit();},codes[0]);
    assert.match(await page.locator('.audit-vers-suivi').textContent(),/1 compétence reste à évaluer/);
    assert.doesNotMatch(await page.locator('.audit-vers-suivi').textContent(),/Ton audit est terminé/);
    for(const theme of ['clair','sombre']){
      await page.locator('#theme-menu-button').click();
      await page.locator(`[data-theme-choice="${theme}"]`).click();
      await result();
      await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
      const accessibility=await page.evaluate(()=>axe.run({include:[['.resultat-choisir'],['.priorites-theme'],['.audit-bilan-suite']]},{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
      assert.deepEqual(accessibility.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],theme);
      for(const viewport of [{width:1280,height:800},{width:640,height:400},{width:390,height:844}]){
        await page.setViewportSize(viewport);await result();
        assert.equal(await page.locator('#panneau-corps').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        await page.locator('[data-suite="suivi"]').scrollIntoViewIfNeeded();
        assert.equal(await page.locator('[data-suite="suivi"]').isVisible(),true);
      }
    }
    await page.screenshot({path:'/tmp/spherier-resultat-mobile-20261027.png'});
    assert.deepEqual(errors,[]);
    console.log('Résultats : réserve retrouvée, retrait, poursuite, dernière thématique, suivi après sauvegarde, données préservées et écrans étroits : OK');
  }finally{await browser.close();await new Promise(resolve=>fixture.server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
