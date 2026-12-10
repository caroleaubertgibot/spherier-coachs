'use strict';

// Test the opt-in score adapter against the historical HTML and the real public
// reference. Only loopback fixtures, fictional answers and in-memory APIs are used.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const { chromium, webkit } = require('playwright');
const { applyDesign } = require('../members/lead-magnet-design');
const { applyReliability } = require('../members/lead-magnet-reliability');
const { applyScores, restoreScores } = require('../members/lead-magnet-scores');
const { startPreview } = require('../design/serve-lead-magnet');
const baseline = execFileSync('git', ['show', 'a335e91:public/spherier-v2.html'], {
  cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8',
});

function verifyAdapter() {
  for (const html of [baseline, applyReliability(applyDesign(baseline), baseline)]) {
    const patched = applyScores(html, baseline);
    assert.equal(restoreScores(patched, baseline), html, 'removing only this adapter restores every byte');
    assert.throws(() => applyScores(patched, baseline), /déjà installée|incompatible/);
    assert.throws(() => restoreScores(html, baseline), /à vérifier/);
    for (const [, attributes, content] of patched.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (!/\bsrc=/.test(attributes) && content.trim()) new vm.Script(content);
    }
  }
  assert.throws(() => applyScores(baseline.replace('function progressionCodes(codes)', 'function progressionCodes(changed)'), baseline), /modifiée/);
  assert.throws(() => applyScores(baseline.replace('Elles comptent comme non maîtrisées', 'Elles sont exclues'), baseline), /à vérifier/);
  console.log('Scores lead magnet : transformation contrôlée, JavaScript valide et retrait exact : OK');
}

// Independent oracle: do not call the production score function to calculate
// what the page should display.
function expected(codes, levels, passed) {
  const evaluated = codes.filter(code => (levels[code] || 0) > 0).length;
  const mastered = codes.filter(code => levels[code] === 3).length;
  const skipped = codes.filter(code => !levels[code] && passed.includes(code)).length;
  return { total: codes.length, evaluated, mastered, skipped,
    percent: evaluated ? Math.round(mastered * 100 / evaluated) : null };
}
const label = (value, suffix = 'maîtrisées') => value === null ? 'Non évalué' : `${value} % ${suffix}`;
const coverage = score => `${score.evaluated}/${score.total} évaluées${score.skipped ? ` · ${score.skipped} passées` : ''}`;
const cardLabel = score => score.percent === null ? 'Non évalué · 0 % évaluées'
  : `${score.percent} % maîtrisées sur ${Math.round(score.evaluated * 100 / score.total)} % évaluées`;
const normalized = text => text.replace(/\s+/g, ' ').trim();

async function browserChecks() {
  const fixture = await startPreview();
  const engineName = process.env.BROWSER || 'chromium';
  assert(['chromium', 'webkit'].includes(engineName));
  let browser;
  try {
    browser = await (engineName === 'webkit' ? webkit : chromium).launch();
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
    const errors = [], dialogs = [];
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.url) return route.abort();
      // Serve the assembled client unchanged, including the score adapter and
      // shipped SpherierCore. The route only prevents external browser requests.
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => { dialogs.push(dialog.type()); await dialog.dismiss(); });
    const response = await page.goto(`${fixture.url}/?c=${fixture.user}`);
    assert.match(await response.text(), /function scoreCodes\(codes\)\s*\{\s*return SpherierCore\.score\(/,
      'the fixture must serve the integrated score adapter');
    await page.locator('body[data-pret="oui"]').waitFor();
    const ref = fixture.reference;
    const allCodes = ref.competencies.map(item => item.id);
    const themeGroups = ref.themes.map(item => ({ id: item.id, name: item.name,
      dimension: ref.dimensions.find(dimension => dimension.name === item.dimension),
      codes: ref.competencies.filter(competence => competence.theme === item.id).map(competence => competence.id) }));
    const dimensionGroups = ref.dimensions.map(item => ({ id: item.id, name: item.name,
      codes: themeGroups.filter(theme => theme.dimension.id === item.id).flatMap(theme => theme.codes) }));
    const categories = await page.evaluate(() => CATEGORIES.map(item => ({ id: item.id, name: item.name })));
    const categoryGroups = categories.map(item => ({ ...item, codes: dimensionGroups
      .filter(dimension => ref.dimensions.find(d => d.id === dimension.id).category === item.id).flatMap(dimension => dimension.codes) }));
    const difficulties = await page.evaluate(() => DIFFICULTES_ORDRE.map(item => item.nom));
    const difficultyGroups = difficulties.map(name => ({ name,
      codes: ref.competencies.filter(item => item.difficulty === name).map(item => item.id) }));
    assert.deepEqual([allCodes.length, themeGroups.length, dimensionGroups.length, categoryGroups.length, difficultyGroups.length], [192, 33, 7, 3, 3]);

    // The exact four-competency reproductions are checked first, before extending
    // the same samples to all categories, dimensions, themes and difficulties.
    const four = themeGroups.find(group => group.codes.length === 4);
    assert(four, 'the real reference has a theme with four competencies');
    for (const sample of [
      { levels: [3, 3, 2, 1], percent: 50, evaluated: 4, skipped: 0 },
      { levels: [2, 2, 2, 2], percent: 0, evaluated: 4, skipped: 0 },
      { levels: [3, 0, 0, 0], percent: 100, evaluated: 1, skipped: 3 },
      { levels: [0, 0, 0, 0], percent: null, evaluated: 0, skipped: 4 },
      { levels: [3, 0, 0, 0], percent: 100, evaluated: 1, skipped: 0, unfinished: true },
    ]) {
      const actual = await page.evaluate(({ four, sample }) => {
        brouillon.levels = Object.fromEntries(four.codes.map((code, index) => [code, sample.levels[index]]));
        brouillon.passees = sample.unfinished ? [] : four.codes.filter((code, index) => sample.levels[index] === 0);
        return { theme: etatTheme(themeParId(four.id)).score,
          dimension: etatDimension(dimensionParId(four.dimension.id)).score,
          card: mentionScoreCiel(four.codes, [themeParId(four.id)]).pct,
          synthesis: progressionCodes(four.codes).pourcentage,
          suggested: scoreThemeAudit(themeParId(four.id)).score, global: scoreGlobalPartiel().pct,
          evaluated: scoreCodes(four.codes).evaluated, skipped: scoreCodes(four.codes).skipped };
      }, { four, sample });
      assert.deepEqual(actual, { theme: sample.percent, dimension: sample.percent, card: sample.percent,
        synthesis: sample.percent, suggested: sample.percent, global: sample.percent,
        evaluated: sample.evaluated, skipped: sample.skipped });
    }

    const samples = [
      { name: 'tout à améliorer', levels: Object.fromEntries(allCodes.map(code => [code, 2])), passed: [] },
      { name: 'une maîtrise par thématique, les autres passées',
        levels: Object.fromEntries(themeGroups.map(theme => [theme.codes[0], 3])),
        passed: themeGroups.flatMap(theme => theme.codes.slice(1)) },
      { name: 'tout passé, aucune réponse', levels: {}, passed: allCodes },
    ];
    for (const sample of samples) {
      const global = expected(allCodes, sample.levels, sample.passed);
      const measures = await page.evaluate(sample => {
        brouillon.levels = sample.levels;
        brouillon.passees = sample.passed;
        brouillon.current = []; brouillon.later = [];
        brouillon.priorites = { themes: {}, dimensions: {}, classement: [] };
        etat.computed.levels = { ...brouillon.levels };
        etat.computed.themes = calculerOuvertureLocale(brouillon.levels);
        const measures = (codes, themes) => ({ core: scoreCodes(codes), progression: progressionCodes(codes),
          card: mentionScoreCiel(codes, themes).pct });
        return {
          themes: etat.referentiel.themes.map(theme => ({ id: theme.id, ...measures(codesDeTheme(theme.id), [theme]),
            result: etatTheme(theme).score, suggested: scoreThemeAudit(theme).score })),
          dimensions: etat.referentiel.dimensions.map(dimension => ({ id: dimension.id,
            ...measures(codesDeDimension(dimension), themesDeDimension(dimension)), result: etatDimension(dimension).score })),
          categories: CATEGORIES.map(category => ({ id: category.id,
            ...measures(codesDeCategorie(category.id), themesDeCategorie(category.id)) })),
          global: scoreGlobalPartiel(),
        };
      }, sample);
      for (const [groups, actuals] of [[themeGroups, measures.themes], [dimensionGroups, measures.dimensions], [categoryGroups, measures.categories]]) {
        for (const group of groups) {
          const want = expected(group.codes, sample.levels, sample.passed);
          const actual = actuals.find(item => item.id === group.id);
          assert.deepEqual(actual.core, want, sample.name + ' ' + group.name);
          assert.deepEqual(actual.progression, { maitrisees: want.mastered, total: want.total,
            evaluees: want.evaluated, passees: want.skipped, pourcentage: want.percent });
          assert.equal(actual.card, want.percent);
          if ('result' in actual) assert.equal(actual.result, want.percent);
          if ('suggested' in actual) assert.equal(actual.suggested, want.percent);
        }
      }
      assert.deepEqual(measures.global, { total: global.total, evaluees: global.evaluated, pct: global.percent });

      await page.evaluate(() => { synScope = null; synFiltres = new Set(['tout']); ouvrirSynthese(false); });
      for (const group of categoryGroups) {
        const score = expected(group.codes, sample.levels, sample.passed);
        assert.equal(normalized(await page.locator(`[data-scope-categorie="${group.id}"] .syn-categorie-score`).textContent()), `${label(score.percent)} · ${coverage(score)}`);
      }
      for (const [prefix, groups] of [['T', themeGroups], ['D', dimensionGroups]]) {
        for (const group of groups) {
          const score = expected(group.codes, sample.levels, sample.passed);
          assert.equal(normalized(await page.locator(`[data-cle="${prefix}:${group.id}"] > .syn-ligne > .syn-compte`).textContent()), `${label(score.percent)} · ${coverage(score)}`);
        }
      }
      for (const group of difficultyGroups) {
        const score = expected(group.codes, sample.levels, sample.passed);
        const item = page.locator(`[data-scope-difficulte="${group.name}"]`);
        assert.equal(normalized(await item.locator('.syn-maitrise-score').textContent()), label(score.percent));
        assert.equal(normalized(await item.locator('.syn-maitrise-detail').textContent()), coverage(score));
      }
      const bars = await page.locator('[role="progressbar"]').evaluateAll(elements => elements.map(element => ({
        value: element.getAttribute('aria-valuenow'), text: element.getAttribute('aria-valuetext'),
      })));
      assert.equal(bars.length, 6);
      if (global.percent === null) assert(bars.every(item => item.value === null && item.text === 'Non évalué'));
      assert.doesNotMatch(await page.locator('#panneau-corps').textContent(), /null %|undefined %|NaN|Non évalué maîtrisées/);

      // All 33 theme result screens and the seven dimension result screens.
      for (const group of themeGroups) {
        const score = expected(group.codes, sample.levels, sample.passed);
        await page.evaluate(group => ouvrirResultatTheme({ dimensionId: group.dimension.id, themeId: group.id }), group);
        assert.equal(normalized(await page.locator('.audit-bilan-score').textContent()), label(score.percent, 'de maîtrise'));
        const numbers = await page.locator('.audit-bilan-chiffres > div').evaluateAll(elements => Object.fromEntries(elements.map(element => [element.querySelector('dt').textContent, Number(element.querySelector('dd').textContent)])));
        assert.equal(numbers['Évaluées'], score.evaluated);
        assert.equal(numbers['Maîtrisées'], score.mastered);
        assert.equal(numbers['Passées'] || 0, score.skipped);
        if (score.skipped) assert.match(await page.locator('#panneau-corps').textContent(), /restent hors du calcul de maîtrise/);
        assert.doesNotMatch(await page.locator('#panneau-corps').textContent(), /comptent comme non maîtrisées/);
      }
      for (const group of dimensionGroups) {
        const score = expected(group.codes, sample.levels, sample.passed);
        await page.evaluate(id => ouvrirResultatDimension(id), group.id);
        assert.equal(normalized(await page.locator('.audit-bilan-score').textContent()), label(score.percent, 'de maîtrise'));
        assert.match(await page.locator('.audit-sous-compteur').textContent(), new RegExp(`${score.evaluated} / ${score.total} compétence`));
      }
      await page.evaluate(() => ouvrirRecapDimension());
      const plural = global.evaluated > 1 ? 's' : '';
      assert.equal(normalized(await page.locator('.audit-bilan-score').textContent()), `${label(global.percent)} · ${global.evaluated} compétence${plural} évaluée${plural} sur ${global.total}`);

      await page.evaluate(() => ouvrirResultatAudit());
      for (const group of categoryGroups) {
        assert.equal(normalized(await page.locator(`[data-resultat-categorie="${group.id}"] .ciel-categorie-meta`).textContent()), cardLabel(expected(group.codes, sample.levels, sample.passed)));
      }
      for (const group of dimensionGroups) {
        assert.equal(normalized(await page.locator(`#panneau-corps [data-ouvrir="${group.id}"] .ciel-dimension-compte`).textContent()), cardLabel(expected(group.codes, sample.levels, sample.passed)));
      }
      assert.equal(normalized(await page.locator('.carte-resultat-complet').textContent()), `Audit complet · ${label(global.percent, 'de maîtrise')}`);
      for (const group of difficultyGroups) {
        const score = expected(group.codes, sample.levels, sample.passed);
        const item = page.locator(`#panneau-corps [data-niveau-accueil="${group.name}"]`);
        assert.equal(normalized(await item.locator('.niveau-accueil-score').textContent()), label(score.percent));
        assert.equal(normalized(await item.locator('.niveau-accueil-meta').textContent()), coverage(score) + (score.evaluated ? ' · ouvrir le détail' : ''));
      }

      // The historical constellation switches between SVG and small cards.
      // Exercise both representations without introducing another page or route.
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
        for (const category of categoryGroups) {
          await page.evaluate(id => { fermerPanneau(); ouvrirCategorie(id); }, category.id);
          for (const group of themeGroups.filter(theme => ref.dimensions.find(d => d.id === theme.dimension.id).category === category.id)) {
            const score = expected(group.codes, sample.levels, sample.passed);
            const zone = page.locator(`[data-constellation="${group.dimension.id}"]`);
            if (width === 390) {
              const article = zone.locator('.amas-mobile').filter({ has: page.locator(`.amas-mobile-titre[data-theme="${group.id}"]`) });
              assert.equal(normalized(await article.locator('.amas-mobile-meta').textContent()), `${group.codes.length} compétences · ${label(score.percent)}`);
            } else {
              assert.equal(normalized(await zone.locator(`[data-theme="${group.id}"] .theme-progression`).textContent()), label(score.percent));
            }
          }
        }
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      console.log(`Scores lead magnet ${engineName} : ${sample.name}, 3 catégories, 7 dimensions, 33 thématiques, carte et synthèse : OK`);
    }
    // A non-assessed theme must not sort as a zero before an assessed theme.
    const dimension = dimensionGroups.find(group => themeGroups.filter(theme => theme.dimension.id === group.id).length > 1);
    const lastTheme = themeGroups.filter(theme => theme.dimension.id === dimension.id).at(-1);
    await page.evaluate(({ dimension, lastTheme }) => {
      brouillon.levels = { [lastTheme.codes[0]]: 3 }; brouillon.passees = [];
      ouvrirResultatDimension(dimension.id);
    }, { dimension, lastTheme });
    assert.equal(await page.locator('[data-deplier]').first().getAttribute('data-deplier'), lastTheme.id);
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    assert.deepEqual(fixture.events, [], 'reading scores never writes answers or notes');
    console.log(`Scores lead magnet ${engineName} : thématiques non évaluées en fin de classement, aucun appel d’écriture : OK`);
    await context.close();
  } finally {
    await browser?.close();
    await fixture.close();
  }
}

verifyAdapter();
browserChecks().catch(error => { console.error(error); process.exitCode = 1; });
