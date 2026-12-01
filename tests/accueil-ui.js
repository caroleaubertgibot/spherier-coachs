const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
(async()=>{
  const {startJourney,member}=await import('../design/serve-parcours.mjs');
  const fixture=await startJourney(0);
  const browser=await(process.env.BROWSER==='webkit'?webkit:chromium).launch();
  try{
    const page=await browser.newPage({reducedMotion:'reduce'}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`${fixture.url}/?c=${member}&vue=spherier`);
    await page.locator('body[data-pret=oui]').waitFor();
    await require('./tour-helpers').dismissTour(page);
    await page.evaluate(()=>document.fonts.ready);
    for(const width of [320,390,680,900,1100,1280,1440]){
      await page.setViewportSize({width,height:900});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const defects=await page.evaluate(()=>{
        const failures=[],rect=el=>el.getBoundingClientRect();
        const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
        if(document.documentElement.scrollWidth>innerWidth+1)failures.push('page plus large que l’écran');
        if(rect(document.querySelector('#comprendre-spherier')).top-rect(document.querySelector('#audit-depart')).bottom<20)failures.push('mode d’emploi trop proche de l’audit');
        const labels=[...document.querySelectorAll('#ciel .ciel-dimension')];
        for(let i=0;i<labels.length;i++)for(let j=i+1;j<labels.length;j++)if(overlap(rect(labels[i]),rect(labels[j])))failures.push(`dimensions superposées : ${labels[i].innerText} / ${labels[j].innerText}`);
        document.querySelectorAll('#ciel .ciel-categorie').forEach(category=>{
          const nodes=[...category.querySelectorAll('.ciel-dimension')];
          const definition=rect(category.querySelector('.ciel-categorie-def'));
          const action=rect(category.querySelector('.ciel-categorie-cta'));
          if(nodes.some(n=>rect(n).top-definition.bottom<20))failures.push('dimension trop proche de la description');
          if(nodes.some(n=>action.top-rect(n).bottom<20))failures.push('bouton trop proche des dimensions');
          const group=rect(category.querySelector('.ciel-categorie-dims'));
          category.querySelectorAll('.ciel-lien').forEach((line,i)=>{
            [nodes[0],nodes[i+1]].forEach((node,point)=>{
              const circle=rect(node.querySelector('.ciel-dimension-astre'));
              const x=group.left+Number(line.getAttribute(`x${point+1}`))*group.width/100;
              const y=group.top+Number(line.getAttribute(`y${point+1}`))*group.height/100;
              if(Math.abs(x-(circle.left+circle.width/2))>2||Math.abs(y-(circle.top+circle.height/2))>2)failures.push('liaison décentrée');
            });
          });
        });
        return failures;
      });
      assert.deepEqual(defects,[],`espacement et centres à ${width}px`);
    }
    // Expanded help stays in the flow and pushes the constellation down.
    await page.locator('#comprendre-spherier').click();
    assert.ok(await page.evaluate(()=>document.querySelector('#ciel').getBoundingClientRect().top>=document.querySelector('#presentation').getBoundingClientRect().bottom));
    assert.deepEqual(errors,[]);
    console.log('Accueil : aucun chevauchement, mode d’emploi espacé et liaisons de centre à centre de 320 à 1440 px : OK');
  }finally{await browser.close();await new Promise(r=>fixture.server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
