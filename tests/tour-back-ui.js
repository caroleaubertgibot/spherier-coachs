const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startJourney,member}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(0,{tourPreview:true});
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const before=JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]});
  const hasAccess=n=>![1,5].includes(n);
  const lastRoute=n=>n===7?1:n===10?3:0;
  const state=(n,content=false,route=0)=>({step:n,content:content&&hasAccess(n),route:[7,10].includes(n)&&!content?route:null});
  const read=()=>page.evaluate(()=>{
    const q=new URLSearchParams(location.search);
    return {step:Number(q.get('visite')),content:q.get('visiteVue')==='contenu',route:q.has('visiteAcces')?Number(q.get('visiteAcces')):null};
  });
  const settled=()=>page.locator('[data-tour=next], .tour-actions [data-tour=open]').waitFor({state:'visible'});
  const assertState=async expected=>{
    await page.waitForURL(url=>Number(url.searchParams.get('visite'))===expected.step);
    await settled();
    assert.deepEqual(await read(),expected);
    assert.equal(await page.locator('.tour-kicker').innerText(),`${expected.step} / 14`);
    assert.equal(await page.locator('.tour-error').innerText(),'');
  };
  const open=async(n,content=false,route=0)=>{
    const path=n>=10||(n===9&&content)?'/suivi':'/';
    await page.goto(`${fixture.url}${path}?c=${member}&vue=spherier&visite=${n}${content?'&visiteVue=contenu':''}${[7,10].includes(n)&&!content?`&visiteAcces=${route}`:''}`);
    await assertState(state(n,content,route));
  };
  try{
    // Regression: 7 must return to the lexicon itself, not skip its content.
    await open(7);await page.getByRole('button',{name:'Précédent',exact:true}).click();
    await assertState(state(6,true));
    assert.equal(await page.locator('#spherier-lexique').isVisible(),true);

    // Every screen, including highlighted access controls, has an inverse route.
    for(let n=2;n<=14;n++){
      await open(n);await page.getByRole('button',{name:'Précédent',exact:true}).click();
      await assertState(state(n-1,true));
      await page.locator('[data-tour=next]').click();await assertState(state(n));
      if(!hasAccess(n))continue;
      await open(n,true);await page.getByRole('button',{name:'Précédent',exact:true}).click();
      await assertState(state(n,false,lastRoute(n)));
      await page.locator('.tour-actions [data-tour=open]').click();await assertState(state(n,true));
    }
    for(const n of [7,10])for(let route=lastRoute(n);route>0;route--){
      await open(n,false,route);await page.reload();await assertState(state(n,false,route));
      await page.getByRole('button',{name:'Précédent',exact:true}).click();await assertState(state(n,false,route-1));
    }
    // A double click must not turn 7 -> 6 into 7 -> 5 (or skip an access screen).
    await open(7);await page.getByRole('button',{name:'Précédent',exact:true}).dblclick();
    await assertState(state(6,true));
    await open(1);assert.equal(await page.getByRole('button',{name:'Précédent',exact:true}).isDisabled(),true);
    assert.deepEqual(errors,[]);
    assert.equal(JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]}),before);
    assert.equal(fixture.events.filter(e=>['/api/note','/api/snapshot','/api/journal'].includes(e.path)).length,0);
    console.log('Précédent : 14 étapes, accès et contenu, chemin du résultat, rechargement, double clic et données intactes : OK');
  }finally{await browser.close();await new Promise(resolve=>fixture.server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
