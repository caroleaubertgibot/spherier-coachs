'use strict';

// Opt-in adapter for the historical product. No navigation, API or storage change.
// The caller must already supply the SpherierCore asset used by reliability.
const fs = require('node:fs');
const path = require('node:path');
const binding = fs.readFileSync(path.join(__dirname, 'browser/lead-magnet-scores-binding.js'), 'utf8');
const functionNames = ['progressionCodes', 'etatTheme', 'etatDimension', 'mentionScoreCiel',
  'scoreGlobalPartiel', 'scoreThemeAudit', 'pctHtml', 'contenuNiveauxAccueil'];
const helpers = ['scoreCodes', 'scoreTexte', 'scoreHtml'];
function section(source, name) {
  const found = [...source.matchAll(new RegExp('^  function ' + name + '\\([^]*?^  }', 'gm'))];
  if (found.length !== 1) throw Error('Fonction historique de score à vérifier : ' + name);
  return found[0][0];
}
const replacements = functionNames.map(name => ({ name,
  content: (name === 'progressionCodes' ? helpers.map(helper => section(binding, helper)).join('\n\n') + '\n\n' : '') + section(binding, name) }));
// Exact strings, with explicit occurrence counts. Keep surrounding markup intact.
const literals = [
  ['${progression.pourcentage} % maîtrisées', "${scoreTexte(progression.pourcentage, 'maîtrisées')}", 2],
  ['${pctHtml(info.score)} de maîtrise', '${scoreHtml(info.score)}', 3],
  ['${pctHtml(item.score)} de maîtrise', '${scoreHtml(item.score)}', 1],
  ['${pctHtml(infoDim.score)} de maîtrise', '${scoreHtml(infoDim.score)}', 1],
  ['${etatTheme(theme).score} % de maîtrise', '${scoreTexte(etatTheme(theme).score)}', 2],
  ['${etatDimension(dimension).score} % de maîtrise', '${scoreTexte(etatDimension(dimension).score)}', 1],
  ['${scoreGlobalPartiel().pct} % de maîtrise', '${scoreTexte(scoreGlobalPartiel().pct)}', 1],
  ['${pctHtml(global.pct)} maîtrisées sur ', "${scoreHtml(global.pct, 'maîtrisées')} · ", 1],
  ['${pctHtml(pct)} maîtrisées', "${scoreHtml(pct, 'maîtrisées')}", 1],
  ['${pctHtml(progression.pourcentage)} maîtrisées', "${scoreHtml(progression.pourcentage, 'maîtrisées')}", 2],
  ['${pctHtml(progressionDim.pourcentage)} maîtrisées', "${scoreHtml(progressionDim.pourcentage, 'maîtrisées')}", 1],
  ['const pct = comps.length ? Math.round((maitrisees / comps.length) * 100) : 0;',
    'const mesure = scoreCodes(comps.map(competence => competence.id));\n      const pct = mesure.percent;', 1],
  ['aria-label="${echapper(d.nom)} maîtrisé à ${pct} %" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"',
    'aria-label="${echapper(d.nom)} · ${scoreTexte(pct)}" aria-valuemin="0" aria-valuemax="100" ${pct === null ? \'aria-valuetext="Non évalué"\' : `aria-valuenow="${pct}"`}><i style="width:${pct ?? 0}%"', 1],
  ['aria-label="${echapper(categorie.name)} maîtrisé à ${progression.pourcentage} %" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progression.pourcentage}"><i style="width:${progression.pourcentage}%"',
    'aria-label="${echapper(categorie.name)} · ${scoreTexte(progression.pourcentage)}" aria-valuemin="0" aria-valuemax="100" ${progression.pourcentage === null ? \'aria-valuetext="Non évalué"\' : `aria-valuenow="${progression.pourcentage}"`}><i style="width:${progression.pourcentage ?? 0}%"', 1],
  ['style="width:${item.score}%"', 'style="width:${item.score ?? 0}%"', 1],
  ['${evaluees}/${comps.length} évaluées</p>', '${evaluees}/${comps.length} évaluées${mesure.skipped ? ` · ${mesure.skipped} passées` : \'\'}</p>', 1],
  ['${evaluees}/${codes.length} évaluées</span>', '${evaluees}/${codes.length} évaluées${progression.passees ? ` · ${progression.passees} passées` : \'\'}</span>', 1],
  ['${situees}/${codes.length} évaluées</span>', '${situees}/${codes.length} évaluées${progression.passees ? ` · ${progression.passees} passées` : \'\'}</span>', 1],
  ['${situeesDim}/${codesDim.length} évaluées</span>', '${situeesDim}/${codesDim.length} évaluées${progressionDim.passees ? ` · ${progressionDim.passees} passées` : \'\'}</span>', 1],
  ['a.score - b.score', '(a.score ?? Infinity) - (b.score ?? Infinity)', 2],
  ['scoreThemeAudit(a).score - scoreThemeAudit(b).score', '(scoreThemeAudit(a).score ?? Infinity) - (scoreThemeAudit(b).score ?? Infinity)', 1],
  ['(ta ? scoreThemeAudit(ta).score : 100) - (tb ? scoreThemeAudit(tb).score : 100)',
    '(ta ? scoreThemeAudit(ta).score ?? Infinity : Infinity) - (tb ? scoreThemeAudit(tb).score ?? Infinity : Infinity)', 1],
  ['Tu les as mises de côté. Elles comptent comme non maîtrisées dans le score tant que tu ne les as pas situées.',
    'Tu les as mises de côté. Elles restent hors du calcul de maîtrise tant que tu ne les as pas évaluées.', 1],
  ['Les pourcentages portent sur ce que tu as déjà évalué, et chaque territoire dit sur combien de ses thématiques il repose.',
    'La maîtrise indique la part de réponses « Je maîtrise » parmi les compétences évaluées. La couverture indique la part du référentiel déjà évaluée.', 1],
  ['// Le score se lit sur TOUTES les compétences de la thématique : une passée y pèse\n      // comme un zéro. Repartir sur elles avant le résultat, c\'est la différence entre\n      // un score subi et un score choisi. Proposé une fois, jamais en boucle.',
    '// Les compétences passées restent hors du calcul de maîtrise. Ce retour permet\n      // de les évaluer avant le résultat. Proposé une fois, jamais en boucle.', 1],
];
function replaceStrict(source, before, after, count) {
  if (source.split(before).length - 1 !== count) throw Error('Rendu historique de score à vérifier : ' + before.slice(0, 100));
  return source.split(before).join(after);
}
function applyScores(html, baseline) {
  if (helpers.some(name => html.includes('  function ' + name + '('))) throw Error('Correction de scores déjà installée ou source incompatible');
  for (const patch of replacements) {
    const original = section(baseline, patch.name);
    if (section(html, patch.name) !== original) throw Error('Fonction historique de score modifiée : ' + patch.name);
    html = html.replace(original, patch.content);
  }
  for (const edit of literals) html = replaceStrict(html, ...edit);
  return html;
}
function restoreScores(html, baseline) {
  for (const [before, after, count] of [...literals].reverse()) html = replaceStrict(html, after, before, count);
  for (const patch of [...replacements].reverse()) html = replaceStrict(html, patch.content, section(baseline, patch.name), 1);
  return html;
}
module.exports = { applyScores, restoreScores };
