const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startJourney,member,beginner}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(),browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  const before=JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]}),errors=[];
  try{
    for(const width of [1280,390])for(const user of [member,beginner]){
      const page=await browser.newPage({viewport:{width,height:844}});page.on('pageerror',e=>errors.push(e.message));
      await page.goto(`${fixture.url}/suivi?c=${user}&visite=10`);
      for(let route=0;route<4;route++){
        await page.waitForURL(url=>url.searchParams.get('visiteAcces')===String(route));
        await page.locator('.tour-actions [data-tour=open]').waitFor();
        assert.equal(await page.locator('.tour-error').innerText(),'');
        assert.equal(await page.locator('.tour-kicker').innerText(),'10 / 14');
        if(route>0){
          assert.equal(await page.locator(`[data-priority-tab=${['','active','backlog','other'][route]}]`).getAttribute('aria-selected'),'true');
          assert.equal(await page.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        }
        if(user===member||[1,2].includes(route)){
          try{await page.locator('.tour-target:not([hidden])').waitFor({timeout:10000});}
          catch(error){await page.screenshot({path:'/tmp/spherier-guide-priorites-failure.png'});throw new Error(JSON.stringify({width,route,empty:user===beginner,screen:await page.locator('#tour-description').innerText(),targets:await page.locator('[data-tour-anchor],.tour-target').evaluateAll(els=>els.map(el=>({tag:el.tagName,text:el.textContent,hidden:el.hidden,rect:el.getBoundingClientRect().toJSON()})))}),{cause:error});}
          try{await page.waitForFunction(()=>{
            const target=document.querySelector('.tour-target').getBoundingClientRect(),card=document.querySelector('.tour-card').getBoundingClientRect();
            return target.top>=0&&target.bottom<card.top&&target.height>=42;
          },null,{timeout:5000});}catch(error){await page.screenshot({path:'/tmp/spherier-guide-priorites-size-failure.png'});throw new Error(JSON.stringify({width,route,empty:user===beginner,rects:await page.locator('.tour-target,.tour-card,[data-tour-anchor]').evaluateAll(els=>els.map(el=>({class:el.className,rect:el.getBoundingClientRect().toJSON()})))}),{cause:error});}
          if(user===member)await page.screenshot({path:`/tmp/spherier-guide-priorites-${width}-${route}.png`});
          await page.locator('.tour-target').press('Enter');
        }else await page.locator('.tour-actions [data-tour=open]').click();
      }
      await page.locator('[data-tour=next]').waitFor();
      assert.match(await page.locator('#tour-description').innerText(),/catégorie.*dimension.*thématique/);
      if(user===member){
        await page.locator('[data-tour-anchor] [data-prio=later]').waitFor();
        await page.screenshot({path:`/tmp/spherier-guide-priorites-${width}-actions.png`});
      }
      await page.locator('[data-tour=quit]').click();
      assert.equal(await page.locator('[data-priority-tab=other]').getAttribute('aria-selected'),'true');
      // The normal organizer is restored, so its tabs and search work after quitting.
      await page.locator('[data-priority-tab=backlog]').click();
      await page.locator('[data-priority-query]').fill('silence');
      assert.equal(await page.locator('[data-priority-query]').inputValue(),'silence');
      assert.equal(await page.locator('.tour-launch').isVisible(),true);
      await page.close();
    }
    assert.deepEqual(errors,[]);
    assert.equal(JSON.stringify({snapshots:[...fixture.snapshots],notes:[...fixture.notes],journal:[...fixture.journal]}),before);
    assert.equal(fixture.events.filter(e=>['/api/snapshot','/api/note','/api/journal','/api/tour'].includes(e.path)).length,0);
    console.log('Visite des priorités : accès, trois onglets, hiérarchie, actions, clavier, mobile, sortie normale et aucune écriture : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
