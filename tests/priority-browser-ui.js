const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const Browser=require('../public/spherier-priority-browser');
const {dismissTour}=require('./tour-helpers');

(async()=>{
  const {startJourney,member}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney();
  const reference=fixture.referential,initial=structuredClone(fixture.latest(member).blob);
  const selection=require('../public/spherier-priorities-core').read({...initial.selections,priorites:initial.priorites});
  const lists=Browser.lists(reference,selection,initial.levels);
  assert.deepEqual(lists.active,selection.current);
  assert.deepEqual(lists.backlog,selection.later);
  assert.ok(lists.other.length>12,'le catalogue ne doit pas être tronqué');
  for(const code of lists.other){assert.ok([1,2].includes(initial.levels[code]));assert.ok(![...selection.current,...selection.later].includes(code));}
  assert.ok(lists.active.some(code=>initial.levels[code]===3),'une priorité devenue maîtrisée reste conservée');
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const ready=async()=>{await page.locator('body[data-pret="oui"]').waitFor();await dismissTour(page);};
  const tab=key=>page.locator(`[data-priority-tab=${key}]`);
  const row=code=>page.locator(`#dialog [data-priority-code="${code}"]`);
  const title=code=>reference.competencies.find(c=>c.id===code).name;
  const search=()=>page.locator('[data-priority-query]');
  const saved=async()=>{await page.waitForFunction(()=>!document.querySelector('#dialog [data-save-status]')?.textContent.includes('Enregistrement…'));await expectSaved();};
  const expectSaved=async()=>{for(let i=0;i<150;i++){if(!await page.locator('#dialog').innerText().then(t=>/Enregistrement…/.test(t)))return;await page.waitForTimeout(40);}throw Error('Enregistrement non terminé');};
  try{
    const before=JSON.stringify(fixture.latest(member));
    await page.goto(`${fixture.url}/suivi?c=${member}&action=priorites`);await ready();
    await page.getByRole('heading',{name:'Organiser mes priorités',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.has('action'),false);
    assert.equal(await tab('active').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('.priority-browser-help').innerText(),Browser.explanations.active);
    await tab('active').focus();await page.keyboard.press('ArrowRight');
    assert.equal(await tab('backlog').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('.priority-browser-help').innerText(),Browser.explanations.backlog);
    await tab('other').click();
    assert.equal(await page.locator('.priority-browser-help').innerText(),Browser.explanations.other);
    assert.equal(await page.locator('#dialog [data-priority-code]').count(),lists.other.length);
    for(const depth of [1,2,3])assert.ok(await page.locator(`.priority-group-${depth}`).count()>0);
    await page.locator('[data-priority-level]').selectOption('1');
    assert.equal(await page.locator('#dialog [data-priority-code]').count(),lists.other.filter(c=>initial.levels[c]===1).length);
    await page.locator('[data-priority-level]').selectOption('all');
    await search().fill(title(lists.other[0]));
    await row(lists.other[0]).locator('[data-prio=fiche]').click();
    await page.getByRole('button',{name:'Revenir à mes priorités',exact:true}).click();
    assert.equal(await tab('other').getAttribute('aria-selected'),'true');
    assert.equal(await search().inputValue(),title(lists.other[0]));
    assert.equal(await row(lists.other[0]).isVisible(),true);
    assert.equal(JSON.stringify(fixture.latest(member)),before,'les consultations et filtres ne sauvegardent aucune réponse');
    await row(lists.other[0]).locator('[data-prio=later]').click();
    await page.waitForFunction(n=>document.querySelector('[data-priority-tab=backlog]').textContent.includes(String(n)),selection.later.length+1);
    await tab('backlog').click();await search().fill(title(lists.other[0]));
    await row(lists.other[0]).locator('[data-prio=add]').click();
    await page.getByRole('heading',{name:'Quelle priorité remplacer ?',exact:true}).waitFor();
    await page.getByRole('button',{name:'Annuler',exact:true}).click();
    assert.equal(await tab('backlog').getAttribute('aria-selected'),'true');
    await row(lists.other[0]).locator('[data-prio=add]').click();
    await page.locator(`[data-prio=replace][data-other="${selection.current[0]}"]`).click();
    await tab('active').click();
    assert.equal(await row(lists.other[0]).count(),1);
    assert.equal(await page.locator('#dialog [data-priority-code]').count(),3);
    // Shared notes remain available, and returning keeps the organization screen.
    await tab('backlog').click();await search().fill(title(selection.current[0]));
    await row(selection.current[0]).locator('[data-prio=fiche]').click();
    assert.match(await page.locator('[data-field=note]').inputValue(),/Ma note existante/);
    await page.getByRole('button',{name:'Revenir à mes priorités',exact:true}).click();
    assert.equal(await search().inputValue(),title(selection.current[0]));
    await search().fill('');
    const group=page.locator('.priority-group-1').first();await group.locator(':scope > summary').click();
    const key=await group.getAttribute('data-priority-group');
    await tab('active').click();await tab('backlog').click();
    assert.equal(await page.locator(`[data-priority-group="${key}"]`).evaluate(el=>el.open),true);
    await saved();
    await page.locator('[data-close]').click();
    await page.reload();await ready();
    const after=fixture.latest(member).blob;
    for(const c of reference.competencies)assert.equal(after.levels[c.id]||0,initial.levels[c.id]||0,c.id);
    assert.deepEqual(after.practice,initial.practice);
    assert.equal(fixture.notes.get(member)['COM-02-01'].revision,4);
    assert.deepEqual(after.selections.current,[lists.other[0],...selection.current.slice(1)]);
    assert.deepEqual(new Set(after.selections.later),new Set([...selection.later,selection.current[0]]));
    await page.locator('[data-open=priorities]').click();await tab('other').click();
    await search().fill(title(lists.other[1]));
    await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
    for(const theme of ['light','dark']){
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      const audit=await page.evaluate(()=>axe.run('#dialog',{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
      assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[],theme);
      for(const viewport of [{width:1280,height:800},{width:640,height:400},{width:390,height:844}]){
        await page.setViewportSize(viewport);
        assert.ok(await page.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),JSON.stringify({theme,viewport}));
        await page.screenshot({path:`/tmp/spherier-priority-${theme}-${viewport.width}.png`});
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Priorités : trois niveaux, filtres, hiérarchie, accès aux notes, remplacement, conservation, clavier et contrastes : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
