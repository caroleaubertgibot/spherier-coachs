const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const axe=require('axe-core');
(async()=>{
 const {startJourney,member,beginner}=await import('../design/serve-parcours.mjs');
 const fixture=await startJourney(0,{tourPreview:true});
 const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
 const errors=[],context=await browser.newContext({viewport:{width:1280,height:900}});
 const ready=p=>p.locator('body[data-pret=oui]').waitFor();
 const newPage=async(ctx=context,id=member,path='/')=>{const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));await p.goto(`${fixture.url}${path}?c=${id}&vue=spherier`);await ready(p);return p;};
 const data=()=>JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]});
 const before=data();
 const entrances={
  2:['[data-explorer-categorie][data-tour-anchor]','.categorie-dimensions'],
  3:['[data-situer][data-tour-anchor]','.choix-ecran'],
  4:['[data-evaluer-theme][data-tour-anchor]','#situer-reponses'],
  7:['[data-theme][data-tour-anchor]','.resultat-mesures'],
  6:['[data-open-lexique]','.lexicon-search'],8:['#btn-synthese','.syn-outils'],
  9:['[data-destination="ensemble"]','.overview'],
  10:['[data-open="priorities"], [data-open="first-priorities"], [data-open="reserve"]','#dialog[open]'],
  11:['.priority-row [data-open="work"]','#dialog[open]'],
  12:['.sitebar [data-view="journal"]','.timeline'],
  13:['[data-open="bilan"]','#bilan-create'],
  14:['.sitebar [data-view="journal"]','.timeline']
 };
 const clickEntrance=async(p,origin,n)=>{
   assert.equal(await p.locator(origin).first().isVisible(),true,`accès visible avant écran ${n}`);
   await p.waitForFunction(selector=>{const entry=document.querySelector(selector).getBoundingClientRect(),card=document.querySelector('.tour-card').getBoundingClientRect();return entry.top>=0&&entry.bottom<card.top;},origin);
   const entry=await p.locator(origin).first().boundingBox(),card=await p.locator('.tour-card').boundingBox();
   assert.ok(entry.y>=0&&entry.y+entry.height<card.y,`accès à l’écran ${n} au-dessus du guide`);
   await p.locator('.tour-target').waitFor({state:'visible'});
   try{await p.waitForFunction(()=>{const a=document.querySelector('[data-tour-anchor]').getBoundingClientRect(),h=document.querySelector('.tour-target').getBoundingClientRect();return Math.abs((a.top+a.bottom-h.top-h.bottom)/2)<6&&Math.abs((a.left+a.right-h.left-h.right)/2)<6;});}
   catch(error){await p.screenshot({path:'/tmp/spherier-tour-alignment-failure.png'});throw new Error(`Alignement étape ${n} (${origin}), ${p.url()}: ${await p.evaluate(()=>JSON.stringify([...document.querySelectorAll('[data-tour-anchor],.tour-target')].map(el=>({tag:el.tagName,rect:el.getBoundingClientRect().toJSON()}))))}`,{cause:error});}
   assert.match(await p.locator('.tour-target').getAttribute('aria-label'),/Cliquer sur « .+ »/);
   // Try both the highlighted control and its keyboard activation.
   if(n%2)await p.locator('.tour-target').press('Enter');
   else await p.locator('.tour-target').click();
 };
 const openScreen=async(p,n,empty=false)=>{
  if(!entrances[n])return;
  if(n===10){
   const routeTargets=[entrances[10][0],'[data-priority-tab=backlog][data-tour-anchor]','[data-priority-tab=other][data-tour-anchor]','.priority-group-1 > summary[data-tour-anchor]'];
   const tabs=['active','active','backlog','other'];
   for(let route=0;route<4;route++){
    await p.waitForURL(url=>url.searchParams.get('visiteAcces')===String(route));
    if(route>0)assert.equal(await p.locator(`[data-priority-tab=${tabs[route]}]`).getAttribute('aria-selected'),'true');
    if(empty&&[0,3].includes(route)){
     assert.equal(await p.locator('.tour-target').isVisible(),false);
     await p.locator('.tour-actions [data-tour=open]').click();
    }else await clickEntrance(p,routeTargets[route],n);
   }
   await p.locator('[data-tour=next]').waitFor();
   if(!empty){
    assert.equal(await p.locator('.priority-group-1[open] .priority-group-2[open] .priority-group-3[open]').count(),1);
    assert.ok(await p.locator('[data-tour-anchor] [data-prio=later]').count()>0);
   }
   return;
  }
  if(n===7){
   // The result must be reached through the real map, not a sudden theme panel.
   assert.equal(await p.locator('#spherier-lexique').isVisible(),false);
   assert.equal(await p.locator('#ciel').isVisible(),true);
   assert.equal(await p.locator('.tour-route [aria-current]').innerText(),'Dimension');
   await clickEntrance(p,'.ciel-dimension[data-tour-anchor]',n);
   await p.waitForURL(url=>url.searchParams.get('visiteAcces')==='1');
   assert.equal(await p.locator('.tour-route [aria-current]').innerText(),'Thématique → bilan');
   await p.reload();await step(p,7);
   await p.locator('[data-theme][data-tour-anchor]').waitFor({state:'visible'});
   assert.equal(await p.locator('.tour-route [aria-current]').innerText(),'Thématique → bilan','reprise du chemin après rechargement');
   await p.locator('[data-tour=back]').click();
   await p.waitForURL(url=>url.searchParams.get('visiteAcces')==='0');
   await clickEntrance(p,'.ciel-dimension[data-tour-anchor]',n);
   await p.waitForURL(url=>url.searchParams.get('visiteAcces')==='1');
  }
  const [origin,panel]=entrances[n];
  if(empty&&[10,11].includes(n)){
   assert.equal(await p.locator('.tour-target').isVisible(),false);
   await p.getByRole('button',{name:'Voir un exemple',exact:true}).click();
  }else{
   await clickEntrance(p,origin,n);
  }
  await p.locator(panel).waitFor({state:'visible'});
  await p.locator('[data-tour=next]').waitFor();
  await p.waitForURL(url=>url.searchParams.get('visiteVue')==='contenu');
  assert.equal(await p.locator('.tour-target').isVisible(),false);
 };
 const atHome=async p=>{
  await p.waitForURL(url=>url.pathname==='/'&&!url.searchParams.has('visite'));await ready(p);
  await p.getByRole('button',{name:'Revoir la visite',exact:true}).waitFor();
  assert.equal(await p.locator('#spherier-tour').getAttribute('open'),null);
  assert.equal(await p.locator('#ciel').isVisible(),true,'fin sur l’accueil céleste');
 };
 const step=async(p,n)=>{await p.locator('#spherier-tour .tour-kicker').filter({hasText:new RegExp(`^${n} / 14$`)}).waitFor();await p.waitForURL(new RegExp(`[?&]visite=${n}($|&)`));};
 try{
  const page=await newPage();await page.locator('#spherier-tour[open]').waitFor();
  assert.equal(await page.getByRole('button',{name:'Plus tard',exact:true}).isVisible(),true);
  await page.getByRole('button',{name:'Plus tard',exact:true}).click();
  await page.reload();await ready(page);assert.equal(await page.locator('#spherier-tour').getAttribute('open'),null);
  await page.getByRole('button',{name:'Revoir la visite',exact:true}).click();
  await page.getByRole('button',{name:'Commencer la visite',exact:true}).click();await step(page,1);
  for(let n=1;n<=14;n++){
   await step(page,n);
   assert.equal(await page.locator('#spherier-tour .tour-error').innerText(),'');
   // Keyboard shortcuts cannot answer, pass, submit or change a hidden view.
   await page.keyboard.press('3');
   await openScreen(page,n);
   if(n===3)assert.equal(await page.locator('#tour-description').innerText(),'Pour t’évaluer, choisis de faire simplement une thématique ou d’enchaîner sur toute la dimension. Tu peux t’arrêter et reprendre à la compétence où tu en étais en tout temps.');
   if(n===4){assert.equal(await page.locator('#situer-reponses').count(),1);assert.doesNotMatch(await page.locator('#tour-description').innerText(),/difficulté est un repère/);}
   if(n===5){assert.equal(await page.locator('#note-bloc').count(),1);}
   if(n===1)assert.match(await page.locator('#tour-description').innerText(),/trace de ton évolution/);
   if(n===9){assert.equal(new URL(page.url()).pathname,'/suivi');}
   if([12,14].includes(n)){assert.equal(new URL(page.url()).searchParams.get('vue'),'journal');}

   if(n===14){
    await page.locator('.event-bilan').waitFor();assert.equal(await page.locator('.timeline .event').count(),3);
    await page.waitForFunction(()=>document.querySelector('[data-open="bilan-entry"]').getBoundingClientRect().bottom<document.querySelector('.tour-card').getBoundingClientRect().top);
   }
   if([1,4,5,7,10,12,13,14].includes(n)){
    await page.addScriptTag({content:axe.source});
    const audit=await page.evaluate(()=>axe.run('#spherier-tour',{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
    assert.deepEqual(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],`accessibilité étape ${n}`);
   }
   if(n===10){
    await page.locator('[data-tour=back]').click();await step(page,10);
    await page.locator('.tour-actions [data-tour=open]').waitFor();
    for(let route=2;route>=0;route--){
     await page.locator('[data-tour=back]').click();
     await page.waitForURL(url=>url.searchParams.get('visiteAcces')===String(route));
    }
    await page.locator('[data-tour=back]').click();await step(page,9);
    await page.locator('[data-tour=next]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('visiteVue'),'contenu');
    await page.locator('[data-tour=next]').click();await step(page,10);
    await openScreen(page,10);
    await page.reload();await step(page,10);
    await page.locator('[data-tour=next]').waitFor();
    assert.equal(await page.locator('.tour-target').isVisible(),false,'le rechargement conserve le panneau ouvert');
   }
   await page.locator('[data-tour=next]').click();
  }
  await atHome(page);
  assert.ok(fixture.tourCompletions.has(member),'la visite terminée est confirmée pour le membre');
  const home=await page.locator('body').innerText();
  assert.doesNotMatch(home,/Dernier point enregistré|33 thématiques à explorer|7 dimensions, 33 thématiques, 192 compétences/);
  for(const text of await page.locator('.ciel-categorie-meta,.ciel-dimension-compte').allTextContents())assert.match(text,/^\d+ % maîtrisées sur \d+ % évaluées$/);

  for(const width of [680,390,1280]){
   await page.setViewportSize({width,height:900});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`accueil sans débordement à ${width}px`);
  }
  assert.equal(new URL(page.url()).searchParams.has('visite'),false);
  assert.equal(data(),before,'la visite complète ne change pas les données du membre');
  assert.equal(fixture.events.filter(e=>['/api/note','/api/snapshot','/api/journal'].includes(e.path)).length,0);
  // A member without priorities can visit every screen without being assigned one.
  const phone=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await phone.addInitScript(()=>localStorage.setItem('spherier-theme','dark'));
  const mobile=await newPage(phone,beginner);await mobile.getByRole('button',{name:'Commencer la visite',exact:true}).click();
  for(let n=1;n<=14;n++){
   await step(mobile,n);
   assert.equal(await mobile.locator('.tour-error').innerText(),'');
   assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`largeur étape ${n}`);
   await openScreen(mobile,n,true);
   const rect=await mobile.locator('[data-tour=next]').boundingBox();assert.ok(rect.y>=0&&rect.y+rect.height<=844,`navigation visible étape ${n}`);
   if(n===4){
    const answers=await mobile.locator('#situer-reponses').boundingBox(),guide=await mobile.locator('.tour-card').boundingBox();
    assert.ok(answers.y>=0&&answers.y+answers.height<guide.y,'les trois réponses restent visibles au-dessus du guide');
   }
   if(n===5){
    const note=await mobile.locator('#note-bloc textarea').boundingBox(),guide=await mobile.locator('.tour-card').boundingBox();
    assert.ok(note.y>=0&&note.y<guide.y-80,'le champ de note reste visible au-dessus du guide');
    if(process.env.TOUR_SCREENSHOT)await mobile.screenshot({path:'/tmp/spherier-visite-notes-mobile-20261025.png'});
   }
   if([10,11,13].includes(n))assert.ok(await mobile.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),`panneau sans débordement étape ${n}`);
   if([1,5,11,14].includes(n)){
    await mobile.addScriptTag({content:axe.source});
    const audit=await mobile.evaluate(()=>axe.run('#spherier-tour',{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}}));
    assert.deepEqual(audit.violations.map(v=>v.id),[],`contraste sombre étape ${n}`);
   }
   await mobile.locator('[data-tour=next]').click();
  }
  await atHome(mobile);assert.equal(data(),before);await phone.close();
  const denied=await browser.newContext();await denied.addInitScript(()=>{for(const name of ['localStorage','sessionStorage'])Object.defineProperty(window,name,{get(){throw new Error('Stockage refusé pour la recette');}});});
  const blocked=await newPage(denied,beginner,'/suivi');await blocked.getByRole('button',{name:'Revoir la visite',exact:true}).click();await blocked.getByRole('button',{name:'Commencer la visite',exact:true}).click();await step(blocked,1);
  await blocked.keyboard.press('Escape');await blocked.locator('#spherier-tour').waitFor({state:'hidden'});assert.equal(await blocked.locator('#spherier-tour').getAttribute('open'),null);
  await denied.close();assert.equal(data(),before);assert.deepEqual(errors,[]);
  console.log('Visite guidée : 14 étapes réelles, navigation et reprise, clavier, mobile, confirmation séparée des données de travail, compte vierge et stockage refusé : OK');
 }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
