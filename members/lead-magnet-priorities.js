'use strict';

// Package-time adapters, composed by lead-magnet-client.js in prepare.js.
// The historical ranking and its pedagogical limits remain in use. As in the
// members model, an initialized empty ranking is distinct from a legacy account.
function deriveSelections({priorites, maxMaintenant, currentExistant = [], laterExistant = [], estOuverte = () => true}) {
  const classement = priorites?.classement ?? [];
  if (!classement.length && priorites?.initialized !== true) return null;
  const tete = classement.slice(0, maxMaintenant);
  const current = tete.filter(estOuverte);
  const later = [...new Set([
    ...tete.filter(code => !estOuverte(code)),
    ...classement.slice(maxMaintenant),
    ...Object.values(priorites?.themes ?? {}).flat(),
    ...(classement.length ? currentExistant : []),
    ...laterExistant,
  ])].filter(code => !current.includes(code));
  return {current, later};
}

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw Error('legacy_priorities_anchor_changed');
  return source.replace(before, () => after);
}
function range(source, start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  if (from < 0 || to < from || source.indexOf(start, from + start.length) >= 0)
    throw Error('legacy_priorities_anchor_changed');
  return source.slice(from, to);
}
const functionPatch = (start, end, transform) => ({start, end, transform});
const literalPatch = (before, after) => ({before, transform: () => after});
function adapt(source, baseline, patches, restore = false) {
  for (const patch of (restore ? [...patches].reverse() : patches)) {
    const before = patch.before || range(baseline, patch.start, patch.end);
    if (baseline.split(before).length !== 2) throw Error('legacy_priorities_baseline_changed');
    const after = patch.transform(before);
    if (!restore && patch.start && range(source, patch.start, patch.end) !== before)
      throw Error('legacy_priorities_source_changed');
    source = replaceOnce(source, restore ? after : before, restore ? before : after);
  }
  return source;
}
const derivation = name => deriveSelections.toString().replace('function deriveSelections(', 'function ' + name + '(');

const gestures = `  function basculerPlusTard(code) {
    initialiserClassementLead();
    const retirer = brouillon.later.includes(code);
    retirerCodePrioritesLead(code);
    if (!retirer) brouillon.later.push(code);
    memoriserPriorites();
  }

  function basculerMaintenant(code) {
    if (brouillon.current.includes(code)) { retirerDuClassement(code); return; }
    if (brouillon.current.length >= MAX_MAINTENANT || !estOuverte(competenceParCode(code)?.theme)) return;
    initialiserClassementLead();
    deplacerDansClassement(code, Math.min(brouillon.current.length, MAX_MAINTENANT - 1));
    brouillon.later = brouillon.later.filter(item => item !== code);
    memoriserPriorites();
  }

  function remplacerMaintenant(sortant, entrant) {
    if (!brouillon.current.includes(sortant) || brouillon.current.includes(entrant)
      || !estOuverte(competenceParCode(entrant)?.theme)) return;
    initialiserClassementLead();
    const position = etatPriorites().classement.indexOf(sortant);
    retirerCodePrioritesLead(sortant);
    deplacerDansClassement(entrant, Math.max(0, position));
    brouillon.later = [...new Set([...brouillon.later.filter(item => item !== entrant), sortant])];
    memoriserPriorites();
  }
`;
const helpers = `  // Materialize only when the member changes a selection. Reading an old audit
  // must not change its choices or turn an absent ranking into an explicit reset.
  function initialiserClassementLead() {
    const p = etatPriorites();
    if (p.initialized !== true) {
      if (!p.classement.length) p.classement = [...new Set(brouillon.current)];
      p.initialized = true;
    }
    return p;
  }

  function retirerCodePrioritesLead(code) {
    const p = initialiserClassementLead();
    p.classement = p.classement.filter(item => item !== code);
    for (const groupe of [p.themes, p.dimensions]) {
      for (const cle of Object.keys(groupe)) groupe[cle] = groupe[cle].filter(item => item !== code);
    }
    brouillon.current = brouillon.current.filter(item => item !== code);
    brouillon.later = brouillon.later.filter(item => item !== code);
  }

`;
function patchPriorityFunctions(before) {
  let result = replaceOnce(before, '  function recomposerClassement() {\n    const p = etatPriorites();',
    helpers + derivation('deriverPrioritesLead') + '\n\n  function recomposerClassement() {\n    const p = initialiserClassementLead();');
  const oldDerive = range(result, '  function deriverSelectionsLocales() {', '\n  function memoriserPriorites()');
  result = replaceOnce(result, oldDerive, `  function deriverSelectionsLocales() {
    const selections = deriverPrioritesLead({
      priorites: etatPriorites(), maxMaintenant: MAX_MAINTENANT,
      currentExistant: brouillon.current, laterExistant: brouillon.later,
      estOuverte: code => estOuverte(competenceParCode(code)?.theme),
    });
    if (selections) { brouillon.current = selections.current; brouillon.later = selections.later; }
  }
`);
  result = replaceOnce(result, '  function deplacerDansClassement(code, position) {\n    const p = etatPriorites();',
    '  function deplacerDansClassement(code, position) {\n    const p = initialiserClassementLead();');
  const oldRemove = range(result, '  function retirerDuClassement(code) {', '\n  // Signature canonique');
  result = replaceOnce(result, oldRemove, `  function retirerDuClassement(code) {
    retirerCodePrioritesLead(code);
    memoriserPriorites();
  }
`);
  return replaceOnce(result, "#${(q.classement || []).join(',')}`;", "#${(q.classement || []).join(',')}#${q.initialized === true ? '1' : '0'}`;");
}
const htmlPatches = [
  functionPatch('  function basculerPlusTard(code) {', '\n  // Une cible « maintenant »', () => gestures),
  functionPatch('  function etatPriorites() {', "\n  // L'accueil porte", patchPriorityFunctions),
  functionPatch('  function brancherSectionPrioritesTheme(themeId) {', '\n  function brancherPrioritesTheme(', before => {
    let result = replaceOnce(before, "        if (alerte) alerte.textContent = '';", "        initialiserClassementLead();\n        if (alerte) alerte.textContent = '';");
    result = replaceOnce(result,
      '          p.classement = p.classement.filter((item) => item !== code);\n          brouillon.later = brouillon.later.filter((item) => item !== code);',
      '          p.classement = p.classement.filter((item) => item !== code);\n          brouillon.current = brouillon.current.filter((item) => item !== code);\n          brouillon.later = brouillon.later.filter((item) => item !== code);');
    return result;
  }),
  functionPatch('  function validerPrioritesDimension(dimensionId) {', '\n  function brancherPrioritesDimension(', before =>
    replaceOnce(before, '    const p = etatPriorites();', '    const p = initialiserClassementLead();')),
  literalPatch(`      valider.disabled = true;
      validerPrioritesDimension(dimensionId);
      clearTimeout(minuteurPriorites);
      minuteurPriorites = null;
      await enregistrer();
      ouvrirRecapDimension(dimensionId);`,
    `      valider.disabled = true;
      const choixValides = [...(consolidation?.codes || [])];
      validerPrioritesDimension(dimensionId);
      clearTimeout(minuteurPriorites);
      minuteurPriorites = null;
      const enregistre = await enregistrer();
      // Respect navigation and any new choices made while this save was pending.
      if (!section.isConnected) return;
      valider.disabled = false;
      if (!enregistre) return;
      if (consolidation?.dimensionId !== dimensionId || !SpherierCore.equal(choixValides, consolidation.codes)) {
        if (alerte) alerte.textContent = 'Tes derniers choix restent à valider.';
        return;
      }
      ouvrirRecapDimension(dimensionId);`),
  functionPatch('  function basculerPrioriteAudit(code) {', '\n  function ouvrirSelectionAudit()', () => `  function basculerPrioriteAudit(code) {
    basculerMaintenant(code);
    ouvrirSelectionAudit();
  }
`),
];

const snapshotPatches = [
  functionPatch('function validerPriorites({', '\n// Dérive « maintenant »', before => replaceOnce(before,
    '  return { themes, dimensions, classement };',
    `  if (brut.initialized !== undefined && typeof brut.initialized !== 'boolean') {
    erreurs.push('priorites.initialized doit être un booléen.');
  }
  return { themes, dimensions, classement,
    ...(brut.initialized === true ? { initialized: true } : {}) };
`)),
  functionPatch('function deriverSelections({', "\n// Assemble l'état", () => derivation('deriverSelections') + '\n'),
  literalPatch('    laterExistant: [...(selectionsBlob.current ?? []), ...(selectionsBlob.later ?? [])],',
    '    currentExistant: selectionsBlob.current ?? [],\n    laterExistant: selectionsBlob.later ?? [],'),
  literalPatch('    laterExistant: [...currentBrut, ...laterBrut],',
    '    currentExistant: currentBrut,\n    laterExistant: laterBrut,'),
];

module.exports = {
  applyHtml: (source, baseline) => adapt(source, baseline, htmlPatches),
  restoreHtml: (source, baseline) => adapt(source, baseline, htmlPatches, true),
  applySnapshot: (source, baseline) => adapt(source, baseline, snapshotPatches),
  restoreSnapshot: (source, baseline) => adapt(source, baseline, snapshotPatches, true),
  deriveSelections,
};
