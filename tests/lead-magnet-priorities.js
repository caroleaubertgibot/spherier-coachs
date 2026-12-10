'use strict';
// Fictional state only. Execute the actual historical handlers and validator after
// adapting their source, so no alternate test implementation can conceal a bug.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const adapter = require('../members/lead-magnet-priorities');
const {applySnapshotStore} = require('../members/lead-magnet-snapshot');
const {applyReliability, restoreBaseline} = require('../members/lead-magnet-reliability');
const draftCore = require('../members/browser/lead-magnet-draft-core');
const historical = file => execFileSync('git', ['show', 'a335e91:' + file], {encoding: 'utf8'});
const plain = value => JSON.parse(JSON.stringify(value));
const html = historical('public/spherier-v2.html'), snapshot = historical('snapshot-v2.js');
const patchedHtml = adapter.applyHtml(html, html), patchedSnapshot = adapter.applySnapshot(snapshot, snapshot);
assert.equal(adapter.restoreHtml(patchedHtml, html), html);
assert.equal(adapter.restoreSnapshot(patchedSnapshot, snapshot), snapshot);
assert.throws(() => adapter.applyHtml(patchedHtml, html), /legacy_priorities_/);
assert.throws(() => adapter.applySnapshot(patchedSnapshot, snapshot), /legacy_priorities_/);
assert.throws(() => adapter.applyHtml(html.replace('p.classement.length > 0', 'p.classement.length > 1'), html), /legacy_priorities_/);
assert.throws(() => adapter.applySnapshot(snapshot.replace('if (classement.length === 0)', 'if (classement.length <= 0)'), snapshot), /legacy_priorities_/);
assert.throws(() => adapter.restoreHtml(patchedHtml.replace('const retirer = brouillon.later.includes(code)', 'const retirer = false'), html), /legacy_priorities_/);
assert.throws(() => adapter.restoreSnapshot(patchedSnapshot.replace('priorites?.initialized !== true', 'priorites?.initialized === false'), snapshot), /legacy_priorities_/);
// CAS/reliability adapters operate on disjoint sections, in either order.
assert.equal(adapter.applyHtml(applyReliability(html, html), html), applyReliability(patchedHtml, html));
assert.equal(restoreBaseline(adapter.restoreHtml(applyReliability(patchedHtml, html), html), html), html);
assert.equal(adapter.applySnapshot(applySnapshotStore(snapshot, snapshot), snapshot), applySnapshotStore(patchedSnapshot, snapshot));

const reference = {
  version: 1,
  dimensions: [{id: 'D1', name: 'Dimension une'}, {id: 'D2', name: 'Dimension deux'}],
  themes: [{id: 'T1', dimension: 'Dimension une', feeds: ['T2']},
    {id: 'T2', dimension: 'Dimension une', feeds: []}, {id: 'T3', dimension: 'Dimension deux', feeds: []}],
  competencies: ['A', 'B', 'C', 'D', 'E', 'F'].map((id, i) => ({id, theme: i < 4 ? 'T1' : i === 4 ? 'T2' : 'T3'})),
};
class FixtureDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-12-10T12:00:00.000Z'])); }
}
function compile(source, dependencies) {
  const module = {exports: {}};
  vm.runInNewContext(source, {module, exports: module.exports, Date: FixtureDate, process: {env: {}},
    require: name => {
      assert(Object.hasOwn(dependencies, name), 'Unexpected dependency ' + name);
      return dependencies[name];
    }});
  return module.exports;
}
const config = compile(historical('club.config.js'), {});
const opening = compile(historical('ouverture-v2.js'), {'./club.config.js': config});
const dependencies = {'./club.config.js': config, './ouverture-v2.js': opening,
  './supabase-client.js': {creerClientServeur: () => { throw Error('No database allowed'); }, TABLE_SNAPSHOTS: 'snapshots'}};
const oldModel = compile(snapshot, dependencies), model = compile(patchedSnapshot, dependencies);
const body = state => ({uuid: '00000000-0000-4000-8000-000000000001', referential_version: 1,
  levels: state.levels || {A: 2}, selections: {current: state.current, later: state.later},
  priorites: state.priorites, audit: {passees: [], derniere: null}});
const validate = (state, target = model) => plain(target.validerEtNormaliser({referentiel: reference, corps: body(state)}));
const empty = () => ({levels: {A: 2}, current: [], later: [], priorites: {themes: {}, dimensions: {}, classement: []}});
const ranked = (codes, themes = {T1: codes.filter(code => ['A', 'B', 'C'].includes(code))}) => ({...empty(),
  current: codes.slice(0, 3), later: codes.slice(3), priorites: {themes, dimensions: {}, classement: [...codes]}});
function between(source, start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert(from >= 0 && to > from, start);
  return source.slice(from, to);
}
function browser(state, source = patchedHtml, isOpen = () => true) {
  const controls = new Map(), effects = {changed: 0, persisted: 0, scheduled: 0, auditOpened: 0};
  const count = {textContent: ''}, alert = {textContent: ''};
  const section = {
    querySelectorAll: selector => selector === '[data-priorite-theme]' ? [...controls.values()] : [],
    querySelector: () => ({classList: {toggle() {}}}),
  };
  for (const code of ['A', 'B', 'C', 'D']) controls.set(code, {
    dataset: {prioriteTheme: code}, checked: !!state.priorites?.themes?.T1?.includes(code),
    addEventListener(name, fn) { this[name] = fn; },
  });
  const ctx = vm.createContext({brouillon: plain(state), etat: {referentiel: reference}, MAX_MAINTENANT: 3, PRIORITES_MAX: 3,
    consolidation: null, CSS: {escape: value => value},
    estOuverte: isOpen, competenceParCode: code => reference.competencies.find(item => item.id === code),
    themesDeDimension: dim => reference.themes.filter(theme => theme.dimension === dim.name),
    appliquerChangement: fn => { fn(); effects.changed++; }, persisterAudit: () => effects.persisted++,
    planifierEnregistrementPriorites: () => effects.scheduled++, ouvrirSelectionAudit: () => effects.auditOpened++,
    protegerMotsLexique() {}, prioritesRepliees: new Set(), rafraichirSectionPrioritesTheme() {},
    candidatesPrioritesDimension: () => ({codes: ['A', 'B', 'C']}),
    document: {getElementById: id => id === 'priorites-theme' ? section : id === 'priorites-theme-compteur' ? count : alert},
  });
  for (const [start, end] of [
    ['  function basculerPlusTard(code) {', '\n  // Une cible « maintenant »'],
    ['  function etatPriorites() {', "\n  // L'accueil porte"],
    ['  function brancherSectionPrioritesTheme(themeId) {', '\n  function brancherPrioritesTheme('],
    ['  function validerPrioritesDimension(dimensionId) {', '\n  function brancherPrioritesDimension('],
    ['  function basculerPrioriteAudit(code) {', '\n  function ouvrirSelectionAudit()'],
  ]) vm.runInContext(between(source, start, end), ctx);
  return {ctx, effects, count, alert,
    state: () => plain(ctx.brouillon),
    toggle(code, checked) {
      ctx.brancherSectionPrioritesTheme('T1');
      const control = controls.get(code); control.checked = checked; control.change();
      return control;
    },
    roundtrip() {
      const normalized = validate(this.state()); assert.deepEqual(normalized.erreurs, []);
      const snapshot = {id: '00000000-0000-4000-8000-000000000002', blob: normalized.blob};
      const restored = plain(model.composerEtat({referentiel: reference, snapshot}));
      assert.deepEqual(restored.snapshot.blob.selections, normalized.blob.selections);
      const {current, later} = restored.snapshot.blob.selections;
      assert.deepEqual(current, this.state().current); assert.deepEqual(later, this.state().later);
      ctx.brouillon = {...this.state(), current, later, priorites: restored.priorites};
      return normalized;
    },
  };
}

// These are real reproductions against the untouched historical source.
const beforeTheme = browser(ranked(['A']), html); beforeTheme.toggle('A', false);
assert.deepEqual(beforeTheme.state().current, ['A']);
const beforeCard = browser(ranked(['A']), html); beforeCard.ctx.basculerMaintenant('A');
assert.deepEqual(beforeCard.state().current, ['A']);
assert.equal(oldModel.deriverSelections({priorites: {...empty().priorites, initialized: true}, maxMaintenant: 3}), null);

for (const size of [1, 2, 3, 5]) {
  const codes = ['A', 'B', 'C', 'E', 'F'].slice(0, size);
  for (const action of ['card', 'ranking', 'audit']) {
    const b = browser(ranked(codes));
    if (action === 'card') b.ctx.basculerMaintenant('A');
    if (action === 'ranking') b.ctx.retirerDuClassement('A');
    if (action === 'audit') b.ctx.basculerPrioriteAudit('A');
    assert(!b.state().current.includes('A')); assert(!b.state().later.includes('A'));
    assert(!b.state().priorites.classement.includes('A'));
    assert(!Object.values(b.state().priorites.themes).flat().includes('A'));
    assert.equal(b.state().priorites.initialized, true);
    b.ctx.memoriserPriorites(); b.roundtrip();
    assert(!b.state().current.includes('A')); assert(!b.state().later.includes('A'));
    assert(b.state().current.length <= 3);
  }
}
for (const size of [1, 2, 3]) {
  const codes = ['A', 'B', 'C'].slice(0, size), b = browser(ranked(codes));
  b.toggle('A', false); b.roundtrip();
  assert.deepEqual(b.state().current, codes.slice(1)); assert(!b.state().later.includes('A'));
  assert.equal(b.effects.scheduled, 1);
  b.ctx.memoriserPriorites(); b.roundtrip();
}
// Explicitly empty means no current selection, even if an old current array remains.
const explicit = {...empty(), current: ['A'], later: ['B'], priorites: {...empty().priorites, initialized: true}};
assert.deepEqual(validate(explicit).blob.selections, {current: [], later: ['B']});
assert.equal(validate(explicit).blob.priorites.initialized, true);
const explicitUi = browser(explicit); explicitUi.ctx.deriverSelectionsLocales(); explicitUi.roundtrip();
assert.deepEqual(explicitUi.state().current, []); assert.deepEqual(explicitUi.state().later, ['B']);
// Old accounts are unchanged on read/write. Materialization preserves unrelated choices.
for (const priorites of [undefined, {...empty().priorites}, {...empty().priorites, initialized: false}]) {
  const state = {...empty(), current: ['A', 'B'], later: ['F'], priorites};
  assert.deepEqual(validate(state), validate(state, oldModel));
  const b = browser(state); b.ctx.basculerMaintenant('A'); b.roundtrip();
  assert.deepEqual(b.state().current, ['B']); assert.deepEqual(b.state().later, ['F']);
}
const legacySelection = browser({...empty(), current: ['A'], later: ['F']});
legacySelection.toggle('B', true); legacySelection.roundtrip();
assert.deepEqual(legacySelection.state().current, ['A', 'B']);
assert.deepEqual(legacySelection.state().later, ['F']);
const legacyLater = browser({...empty(), current: ['A'], later: ['F']});
legacyLater.ctx.basculerPlusTard('B'); legacyLater.roundtrip();
assert.deepEqual(legacyLater.state().current, ['A']); assert.deepEqual(legacyLater.state().later, ['F', 'B']);
// The explicit marker survives a reload, including removal while a save is in flight.
const pendingState = {...ranked(['A']), priorites: {...ranked(['A']).priorites, initialized: true}};
const removedDuringSave = browser(pendingState); removedDuringSave.ctx.retirerDuClassement('A');
const pending = {id: '00000000-0000-4000-8000-000000000003', state: pendingState};
const packed = draftCore.pack({draft: removedDuringSave.state(), base: ranked(['A']),
  snapshotId: '00000000-0000-4000-8000-000000000002', pending, now: 1});
assert.equal(packed.navigationOnly, false); assert.equal(packed.priorites.initialized, true);
const recovered = draftCore.recover({stored: packed, server: pendingState,
  snapshotId: '00000000-0000-4000-8000-000000000004', snapshotClientSaveId: pending.id});
assert.deepEqual(recovered.state.current, []); assert.deepEqual(recovered.state.later, []);
assert.equal(recovered.state.priorites.initialized, true);
assert.deepEqual(validate(recovered.state).blob.selections, {current: [], later: []});
// Saving for later and removing it there cannot regenerate the theme selection.
const later = browser(ranked(['A'])); later.ctx.basculerPlusTard('A'); later.roundtrip();
assert.deepEqual(later.state().current, []); assert.deepEqual(later.state().later, ['A']);
later.ctx.basculerPlusTard('A'); later.roundtrip();
assert.deepEqual(later.state().current, []); assert.deepEqual(later.state().later, []);
later.ctx.basculerMaintenant('A'); later.roundtrip();
assert.deepEqual(later.state().current, ['A']);
const full = browser(ranked(['A', 'B', 'C']));
const fullBefore = full.state(); full.ctx.basculerMaintenant('F'); assert.deepEqual(full.state(), fullBefore);
full.ctx.remplacerMaintenant('B', 'F'); full.roundtrip();
assert.deepEqual(full.state().current, ['A', 'F', 'C']); assert.deepEqual(full.state().later, ['B']);
full.ctx.basculerMaintenant('F'); full.roundtrip(); assert(!full.state().current.includes('F'));
// An explicit consolidated dimension still controls its ranking. No implicit reset.
const consolidated = browser({...ranked(['A']), priorites: {themes: {T1: ['A']}, dimensions: {D1: ['A']}, classement: ['A']}});
consolidated.toggle('A', false); consolidated.roundtrip(); assert.deepEqual(consolidated.state().current, ['A']);
consolidated.ctx.retirerDuClassement('A'); consolidated.roundtrip(); assert.deepEqual(consolidated.state().current, []);
assert.deepEqual(consolidated.state().priorites.dimensions.D1, []);
const dimension = browser(ranked(['A', 'B']));
dimension.ctx.consolidation = {dimensionId: 'D1', codes: []};
dimension.ctx.validerPrioritesDimension('D1'); dimension.roundtrip();
assert.deepEqual(dimension.state().current, []); assert.deepEqual(dimension.state().later, ['A', 'B', 'C']);
assert.deepEqual(dimension.state().priorites.dimensions.D1, []);
// Same derivation in the browser and server, including closed themes and queue order.
for (const initialized of [undefined, false, true]) for (const ranking of [[], ['A'], ['E', 'B', 'C', 'F']]) {
  const state = {...empty(), current: ['A'], later: ['F'], priorites: {themes: {T1: ['A', 'C']}, dimensions: {}, classement: ranking, ...(initialized === undefined ? {} : {initialized})}};
  const b = browser(state, patchedHtml, theme => theme !== 'T2'); b.ctx.deriverSelectionsLocales();
  const derived = plain(model.deriverSelections({priorites: state.priorites, maxMaintenant: 3,
    currentExistant: state.current, laterExistant: state.later, estOuverte: code => code !== 'E'}));
  if (derived) assert.deepEqual({current: b.state().current, later: b.state().later}, derived);
  else assert.deepEqual(b.state(), state);
}
const closed = browser(empty(), patchedHtml, theme => theme !== 'T2');
closed.ctx.basculerMaintenant('E'); assert.deepEqual(closed.state(), empty());
closed.ctx.basculerPlusTard('E'); assert.deepEqual(closed.state().later, ['E']);
// Initialized state participates in dirty detection even when both lists are empty.
assert.notEqual(later.ctx.signaturePriorites(empty().priorites), later.ctx.signaturePriorites({...empty().priorites, initialized: true}));
// Existing server limits and semantic validation are unchanged.
for (const priorites of [
  {themes: {T1: ['A', 'B', 'C', 'D']}, dimensions: {}, classement: []},
  {themes: {}, dimensions: {D1: ['A', 'B', 'C', 'E']}, classement: []},
  {themes: {T1: ['F']}, dimensions: {}, classement: []},
  {themes: {missing: []}, dimensions: {}, classement: []},
  {themes: {}, dimensions: {D1: ['F']}, classement: []},
  {themes: {}, dimensions: {}, classement: ['missing']},
  {themes: {}, dimensions: {}, classement: Array(101).fill('A')},
]) {
  const state = {...empty(), priorites};
  assert(validate(state).erreurs.length > 0); assert.deepEqual(validate(state).erreurs, validate(state, oldModel).erreurs);
}
for (const initialized of ['true', 1, null, [], {}]) assert(validate({...empty(), priorites: {...empty().priorites, initialized}}).erreurs.length > 0);
const tooMany = {...empty(), current: ['A', 'B', 'C', 'D']};
assert(validate(tooMany).erreurs.some(error => error.includes('selections.current est limité')));
assert.deepEqual(validate(tooMany).erreurs, validate(tooMany, oldModel).erreurs);
const lockedConfig = {...config, THEME_LOCKING: true};
const lockedOpening = compile(historical('ouverture-v2.js'), {'./club.config.js': lockedConfig});
const lockedDependencies = {...dependencies, './club.config.js': lockedConfig, './ouverture-v2.js': lockedOpening};
const lockedModel = compile(patchedSnapshot, lockedDependencies), lockedOriginal = compile(snapshot, lockedDependencies);
const lockedState = {...empty(), current: ['E']};
assert(validate(lockedState, lockedModel).erreurs.some(error => error.includes('thématiques ouvertes')));
assert.deepEqual(validate(lockedState, lockedModel).erreurs, validate(lockedState, lockedOriginal).erreurs);
assert.deepEqual(validate({...ranked(['E'], {}), levels: {}}, lockedModel).blob.selections, {current: [], later: ['E']});
const beforeFourth = browser(ranked(['A', 'B', 'C']));
const beforeRejected = beforeFourth.state(); assert.equal(beforeFourth.toggle('D', true).checked, false);
assert.deepEqual(beforeFourth.state(), beforeRejected); assert.match(beforeFourth.alert.textContent, /Trois priorités/);
assert.equal(beforeFourth.effects.changed, 0); assert.equal(beforeFourth.effects.scheduled, 0);
console.log('Priorités lead magnet : défauts historiques reproduits, retrait thème/fiche/synthèse/classement, compatibilité anciens audits, vide explicite, aller-retour serveur, plafonds pédagogiques, adaptateurs stricts et composables : OK');
