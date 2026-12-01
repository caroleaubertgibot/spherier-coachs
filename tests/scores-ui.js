// Same answers, same meaning in the map, theme result, synthesis and dimension.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startFixture } = require('./progression-fixture');

async function main() {
  const fixture = await startFixture(undefined,{tour:false});
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${fixture.url}/?c=00000000-0000-4000-8000-000000000099`);
    await page.locator('body[data-pret="oui"]').waitFor();
    const theme = fixture.referential.themes[0];
    const dimension = fixture.referential.dimensions[0];
    const codes = fixture.referential.competencies.filter(c => c.theme === theme.id).map(c => c.id);
    for (const sample of [
      { levels:[3,3,2,1], percent:50, evaluated:4, skipped:0 },
      { levels:[2,2,2,2], percent:0, evaluated:4, skipped:0 },
      { levels:[3,0,0,0], percent:100, evaluated:1, skipped:3 },
      { levels:[0,0,0,0], percent:null, evaluated:0, skipped:4 },
    ]) {
      const values = await page.evaluate(({codes,theme,dimension,sample}) => {
        brouillon.levels = Object.fromEntries(codes.map((code,index)=>[code,sample.levels[index]]));
        brouillon.passees = codes.filter((code,index)=>sample.levels[index] === 0);
        return {
          card:mentionScoreCiel(codes,[themeParId(theme)]).pct,
          theme:etatTheme(themeParId(theme)).score,
          dimension:etatDimension(dimensionParId(dimension)).score,
          synthesis:progressionCodes(codes).pourcentage,
          global:scoreGlobalPartiel().pct,
          suggested:scoreThemeAudit(themeParId(theme)).score,
          evaluated:scoreCodes(codes).evaluated,
          skipped:scoreCodes(codes).skipped,
        };
      }, {codes,theme:theme.id,dimension:dimension.id,sample});
      assert.deepEqual(values, {card:sample.percent,theme:sample.percent,dimension:sample.percent,synthesis:sample.percent,global:sample.percent,suggested:sample.percent,evaluated:sample.evaluated,skipped:sample.skipped});
      const label=await page.evaluate(codes=>mentionScoreCiel(codes).texte,codes);
      assert.equal(label,sample.percent===null?'Non évalué · 0 % évaluées':`${sample.percent} % maîtrisées sur ${Math.round(sample.evaluated/codes.length*100)} % évaluées`);
      await page.evaluate(({dimensionId,themeId})=>ouvrirResultatTheme({dimensionId,themeId}), {dimensionId:dimension.id,themeId:theme.id});
      assert.match(await page.locator('[data-resultat=maitrise]').textContent(), sample.percent === null ? /^Non évalué$/ : new RegExp(`${sample.percent} %`));
      if (sample.skipped) {
        assert.match(await page.locator('#panneau-corps').textContent(), /restent hors du calcul/);
        assert.doesNotMatch(await page.locator('#panneau-corps').textContent(), /comptent comme non maîtrisées/);
      }
      await page.evaluate(()=>ouvrirSynthese(false));
      const line = page.locator(`[data-cle="T:${theme.id}"] .syn-compte`).first();
      assert.match(await line.textContent(), sample.percent === null ? /Non évalué · 0\/4 évaluées/ : new RegExp(`${sample.percent} % maîtrisées · ${sample.evaluated}/4 évaluées`));
      if (sample.percent === null) {
        assert.equal(await page.locator('.syn-maitrise-barre[aria-valuenow="0"]').count(), 0);
        assert.equal(await page.locator('.syn-maitrise-barre[aria-valuetext="Non évalué"]').count(), 3);
      }
    }
    // An unanswered theme must not be ranked as a zero ahead of a theme with answers.
    const secondTheme = fixture.referential.themes.find(t=>t.dimension === dimension.name && t.id !== theme.id);
    await page.evaluate(({themeId,dimensionId})=>{
      brouillon.levels = {[codesDeTheme(themeId)[0]]:2};
      brouillon.passees = [];
      ouvrirResultatDimension(dimensionId);
    }, {themeId:secondTheme.id,dimensionId:dimension.id});
    assert.equal(await page.locator('[data-deplier]').first().getAttribute('data-deplier'), secondTheme.id);
    assert.deepEqual(errors, []);
    console.log('Résultats : maîtrise identique sur tous les écrans, couverture distincte et compétences passées exclues : OK');
  } finally {
    await browser?.close();
    await new Promise(resolve=>fixture.server.close(resolve));
  }
}
main().catch(error=>{ console.error(error); process.exitCode = 1; });
