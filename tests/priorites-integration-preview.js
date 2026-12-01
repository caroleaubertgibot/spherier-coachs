// Exercise the actual priority controller with the previously approved visual layers.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
async function main(){
  process.env.SPHERIER_INTEGRATION_PORT='0';
  const {instance}=await import('../design/serve-integration.mjs');
  let browser;
  try {
    browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:1280,height:800}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(instance.url+'/priorites');
    const frame=page.frameLocator('#preview');
    await frame.getByRole('heading',{name:'Mes priorités',exact:true}).waitFor();
    await page.getByRole('button',{name:'Bilan de thématique',exact:true}).click();
    await frame.getByRole('heading',{name:'Bilan de la thématique'}).waitFor();
    assert.equal(await frame.locator('#priorites-theme .priorite-ligne').count(),4);
    await frame.getByRole('button',{name:'Choisir comme priorité',exact:true}).first().click();
    await frame.getByRole('heading',{name:'Quelle priorité remplacer ?'}).waitFor();
    await frame.getByRole('button',{name:'Garder la nouvelle pour plus tard',exact:true}).click();
    await frame.getByText('Priorités enregistrées.',{exact:true}).waitFor();
    assert.equal(await frame.locator('.priorite-rang').count(),3);
    await frame.locator('[data-prio-code="COM-02-01"] summary').click();
    await frame.getByRole('button',{name:'Ouvrir la compétence et ma note'}).click();
    assert.match(await frame.locator('#note-champ').inputValue(),/laisser le client répondre/);
    await frame.getByRole('button',{name:'← Mes priorités',exact:true}).click();
    await frame.getByRole('heading',{name:'Mes priorités',exact:true}).waitFor();
    await page.getByRole('button',{name:'Bilan de thématique',exact:true}).click();
    await frame.locator('#audit-modifier-theme').click();
    await frame.locator('.evaluation-preview').waitFor();
    const question=await frame.locator('.situer-nom').textContent();
    await frame.locator('#situer-reponses [data-niveau="3"]').click();
    assert.equal(await frame.locator('.situer-nom').textContent(),question,'la réponse laisse la note accessible sur la même compétence');
    assert.equal(await frame.locator('#note-champ').count(),1);
    assert.equal(await frame.locator('.marqueurs-details').count(),0,'un seul dépliage des marqueurs');
    for(const width of [390,1280]) {
      await page.setViewportSize({width,height:844});
      for(const theme of ['Sombre','Clair']) {
        await frame.locator('#theme-menu-button').click();
        await frame.getByRole('button',{name:theme,exact:true}).click();
        const box=await frame.locator('#situer-reponses').boundingBox();
        assert.ok(box.y>=0 && box.y+box.height<=844);
        assert.ok(await frame.locator('.evaluation-markers summary').isVisible());
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Assemblage local : thématique, priorités, note, évaluation explicite, clair/sombre et mobile : OK');
  } finally {await browser?.close();await new Promise(resolve=>instance.server.close(resolve));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
