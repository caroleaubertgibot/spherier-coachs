const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startJourney,member,beginner}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(0,{tourPreview:true});
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch(),errors=[];
  const data=()=>JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]});
  const before=data(),key=id=>`spherier-tour-completed:${id}`;
  const pageIn=async(context,id=member,suffix='')=>{
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${fixture.url}/suivi?c=${id}&vue=ensemble${suffix}`);
    await page.locator('body[data-pret=oui]').waitFor();await page.locator('.tour-launch').waitFor();return page;
  };
  const finish=async(page,id=member)=>{
    // The full 14-step navigation is covered by tour-ui; exercise the real final action here.
    await page.goto(`${fixture.url}/suivi?c=${id}&vue=journal&visite=14&visiteVue=contenu`);
    await page.locator('[data-tour=next]').waitFor();
    await page.getByRole('button',{name:'Terminer et revenir à l’accueil',exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/'&&!url.searchParams.has('visite'));
    await page.locator('body[data-pret=oui]').waitFor();await page.getByRole('button',{name:'Revoir la visite',exact:true}).waitFor();
    assert.equal(await page.locator('#spherier-tour').getAttribute('open'),null);
  };
  const assertNoWelcome=async page=>{
    await page.getByRole('button',{name:'Revoir la visite',exact:true}).waitFor();
    assert.equal(await page.locator('#spherier-tour').getAttribute('open'),null);
  };
  try{
    const desktop=await browser.newContext(),phone=await browser.newContext({viewport:{width:390,height:844}});
    const page=await pageIn(desktop),otherDevice=await pageIn(phone);
    await page.getByRole('button',{name:'Commencer la visite',exact:true}).waitFor();
    await otherDevice.getByRole('button',{name:'Commencer la visite',exact:true}).waitFor();
    const sameTab=await pageIn(desktop);await sameTab.getByRole('button',{name:'Commencer la visite',exact:true}).waitFor();
    await finish(page);assert.ok(fixture.tourCompletions.has(member));
    await assertNoWelcome(sameTab);
    await otherDevice.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await assertNoWelcome(otherDevice);
    await otherDevice.reload();await assertNoWelcome(otherDevice);
    const fresh=await browser.newContext();fixture.control.tourReadDelay=500;
    const clean=await pageIn(fresh);await assertNoWelcome(clean);fixture.control.tourReadDelay=0;
    assert.equal(await clean.evaluate(()=>localStorage.getItem('spherier-tour:2026-10:'+new URLSearchParams(location.search).get('c'))),'seen');
    await clean.getByRole('button',{name:'Revoir la visite',exact:true}).click();
    await clean.getByRole('button',{name:'Commencer la visite',exact:true}).click();
    await clean.locator('.tour-kicker').filter({hasText:'1 / 14'}).waitFor();
    await clean.keyboard.press('Escape');
    const completedAt=fixture.tourCompletions.get(member);await finish(clean);
    assert.equal(fixture.tourCompletions.get(member),completedAt,'revoir la visite garde la première date');

    // A write lost offline is kept locally, then resent after returning online.
    const pending=await pageIn(desktop,beginner);await pending.getByRole('button',{name:'Plus tard',exact:true}).click();
    assert.equal(fixture.tourCompletions.has(beginner),false,'Plus tard ne termine pas la visite');
    fixture.control.offline=true;await finish(pending,beginner);
    assert.equal(fixture.tourCompletions.has(beginner),false);
    assert.equal(await pending.evaluate(k=>localStorage.getItem(k),key(beginner)),'pending');
    await pending.reload();await assertNoWelcome(pending);
    fixture.control.offline=false;
    await pending.evaluate(()=>window.dispatchEvent(new Event('online')));
    await pending.waitForFunction(k=>localStorage.getItem(k)==='done',key(beginner));
    assert.ok(fixture.tourCompletions.has(beginner));
    const another=await browser.newContext();await assertNoWelcome(await pageIn(another,beginner));

    // Even without any device storage, account completion suppresses the welcome.
    const denied=await browser.newContext();await denied.addInitScript(()=>{for(const name of ['localStorage','sessionStorage'])Object.defineProperty(window,name,{get(){throw Error('Stockage refusé');}});});
    await assertNoWelcome(await pageIn(denied));

    // An account check that fails must not reopen a possibly completed invitation.
    const failure=await browser.newContext();fixture.control.tourReadFailure=true;
    const unavailable=await pageIn(failure);await unavailable.waitForLoadState('networkidle');
    assert.equal(await unavailable.locator('#spherier-tour').getAttribute('open'),null);
    await unavailable.getByRole('button',{name:'Visite guidée',exact:true}).click();
    await unavailable.getByRole('button',{name:'Commencer la visite',exact:true}).waitFor();
    fixture.control.tourReadFailure=false;await unavailable.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await unavailable.getByRole('button',{name:'Revoir la visite',exact:true}).waitFor();
    assert.equal(await unavailable.getByRole('button',{name:'Commencer la visite',exact:true}).isVisible(),true,'la synchronisation ne ferme pas une relance volontaire');
    assert.equal(data(),before);
    assert.equal(fixture.events.filter(e=>['/api/note','/api/snapshot','/api/journal'].includes(e.path)).length,0);
    assert.deepEqual(errors,[]);
    console.log('Visite terminée : appareils et onglets, relance volontaire, réseau coupé puis reprise, lecture en échec, stockage refusé et données intactes : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
