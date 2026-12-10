const assert = require('node:assert/strict');
const {pack, recover} = require('../members/browser/lead-magnet-draft-core');
const clone = value => JSON.parse(JSON.stringify(value));
const empty = {levels: {}, current: [], later: [], priorites: {themes: {}, dimensions: {}, classement: []}};
const before = {...clone(empty), levels: {'FON-01-01': 0, 'FON-01-02': 1}};
const navigation = {...clone(before), passees: ['FON-01-01'], derniere: {dimension: 'FON', theme: 'FON-01', code: 'FON-01-01', mode: 'dimension'}};
const remote = {...clone(before), levels: {'FON-01-01': 3, 'FON-01-02': 1}};
const stored = pack({draft: navigation, base: before, snapshotId: 'old', now: 1});
assert.equal(stored.navigationOnly, true);
const resumed = recover({stored, server: remote, snapshotId: 'new', serverAudit: {passees: [], derniere: null}});
assert.equal(resumed.kind, 'server');
assert.equal(resumed.state.levels['FON-01-01'], 3, 'un repère de navigation ne restaure pas une ancienne réponse');
assert.deepEqual(resumed.state.passees, []);
const same = recover({stored, server: before, snapshotId: 'old'});
assert.equal(same.state.derniere.mode, 'dimension');
assert.deepEqual(same.state.passees, ['FON-01-01']);

const localEdit = pack({draft: {...clone(navigation), levels: {'FON-01-01': 0, 'FON-01-02': 2}}, base: before, snapshotId: 'old'});
assert.equal(localEdit.navigationOnly, false);
const merged = recover({stored: localEdit, server: remote, snapshotId: 'new'});
assert.equal(merged.kind, 'merged');
assert.deepEqual(merged.state.levels, {'FON-01-01': 3, 'FON-01-02': 2}, 'fusion des réponses modifiées indépendamment');
const collision = recover({stored: localEdit, server: {...remote, levels: {...remote.levels, 'FON-01-02': 3}}, snapshotId: 'new'});
assert.equal(collision.kind, 'server');
assert.deepEqual(collision.conflicts, ['levels.FON-01-02']);
assert.equal(collision.state.levels['FON-01-02'], 3, 'la réponse déjà enregistrée gagne sans dialogue');
assert.equal(localEdit.levels['FON-01-02'], 2, 'le calcul ne modifie pas son argument');

const old = {...clone(navigation), le: Date.now() + 100000000};
const uncertain = recover({stored: old, server: remote, snapshotId: 'new'});
assert.equal(uncertain.kind, 'server');
assert.equal(uncertain.reason, 'unversioned', 'l’horloge du navigateur ne détermine pas la version à garder');
assert.deepEqual(old, {...navigation, le: old.le}, 'aucune mutation du brouillon ancien');
const zeroAbsent = recover({stored: {...clone(empty), levels: {'FON-01-01': 0}}, server: empty});
assert.equal(zeroAbsent.kind, 'server', 'zéro et absent ne créent pas un faux conflit');
const emptyRanking = pack({draft: {...clone(empty)}, base: {...clone(empty), current: ['FON-01-01']}, snapshotId: 'old'});
assert.equal(recover({stored: emptyRanking, server: {...clone(empty), current: ['FON-01-01']}, snapshotId: 'old'}).state.current.length, 0);
const invalid = recover({stored: {levels: null}, server: remote});
assert.equal(invalid.kind, 'invalid');
assert.deepEqual(invalid.local, {levels: null});
const reset = recover({stored: pack({draft: {...clone(before), levels: {'FON-01-02': 0}}, base: before, snapshotId: 'old'}), server: before, snapshotId: 'old'});
assert.equal(reset.state.levels['FON-01-02'], 0, 'un effacement local devient un zéro explicite pour le rendu');
const mixed = pack({draft: {...clone(before), levels: {'FON-01-01': 2, 'FON-01-02': 2}}, base: before, snapshotId: 'old'});
const resolved = recover({stored: mixed, server: remote, snapshotId: 'new'});
assert.equal(resolved.kind, 'merged');
assert.equal(resolved.state.levels['FON-01-01'], 3);
assert.equal(resolved.state.levels['FON-01-02'], 2, 'le conflit sur C1 conserve la modification indépendante de C2');

const priorityBase = {levels: {A: 2, B: 0, C: 0}, current: ['A'], later: [], passees: [], derniere: null,
  priorites: {themes: {T1: ['A']}, dimensions: {}, classement: ['A'], initialized: true}};
const priorityRemoval = {...clone(priorityBase), current: [],
  priorites: {themes: {T1: []}, dimensions: {}, classement: [], initialized: true}};
const priorityRemote = {...clone(priorityBase), later: ['B'],
  priorites: {themes: {T1: ['A', 'B']}, dimensions: {D1: ['A']}, classement: ['A'], initialized: true}};
const selection = state => ({current: state.current, later: state.later, priorites: state.priorites});
const snapshotBaseId = '00000000-0000-4000-8000-000000000001';
const snapshotNewId = '00000000-0000-4000-8000-000000000002';
// Exact regression: field-wise merge used to produce current [], ranking [A],
// later [B]. The next server normalization then brought A back unexpectedly.
const priorityStored = pack({draft: priorityRemoval, base: priorityBase, snapshotId: snapshotBaseId});
const priorityResolved = recover({stored: priorityStored, server: priorityRemote, snapshotId: snapshotNewId});
assert.deepEqual(selection(priorityResolved.state), selection(priorityRemote));
assert.deepEqual(priorityResolved.conflicts, ['priorites']);
assert.equal(priorityResolved.kind, 'server');
assert.deepEqual(priorityStored.current, [], 'la résolution ne modifie pas le brouillon en entrée');
assert.deepEqual(priorityRemote.current, ['A']);
// Changes to different fields of the selection are still one structural conflict.
const splitStored = pack({draft: {...clone(empty), current: ['A']}, base: empty, snapshotId: snapshotBaseId});
const splitRemote = {...clone(empty), later: ['B']};
const splitResolved = recover({stored: splitStored, server: splitRemote, snapshotId: snapshotNewId});
assert.deepEqual(selection(splitResolved.state), selection(splitRemote));
assert.deepEqual(splitResolved.conflicts, ['priorites']);
// Editing priorities and an answer on different devices has no priority conflict.
const remoteAnswer = {...clone(priorityBase), levels: {A: 2, B: 3, C: 0}};
const localPriorityKept = recover({stored: priorityStored, server: remoteAnswer, snapshotId: snapshotNewId});
assert.deepEqual(selection(localPriorityKept.state), selection(priorityRemoval));
assert.deepEqual(localPriorityKept.state.levels, {A: 2, B: 3, C: 0});
assert.deepEqual(localPriorityKept.conflicts, []);
assert.equal(localPriorityKept.kind, 'merged');
const localAnswer = {...clone(priorityBase), levels: {A: 2, B: 0, C: 1}, passees: ['B']};
const answerStored = pack({draft: localAnswer, base: priorityBase, snapshotId: snapshotBaseId});
const remotePriorityKept = recover({stored: answerStored, server: priorityRemote, snapshotId: snapshotNewId});
assert.deepEqual(selection(remotePriorityKept.state), selection(priorityRemote));
assert.equal(remotePriorityKept.state.levels.C, 1);
assert.deepEqual(remotePriorityKept.state.passees, ['B']);
assert.deepEqual(remotePriorityKept.conflicts, []);
// A priority conflict does not suppress independently edited answers or skips.
const mixedPriorities = {...clone(priorityRemoval), levels: {A: 2, B: 0, C: 2}, passees: ['B']};
const mixedPriorityStored = pack({draft: mixedPriorities, base: priorityBase, snapshotId: snapshotBaseId});
const mixedPriorityResult = recover({stored: mixedPriorityStored, server: priorityRemote, snapshotId: snapshotNewId});
assert.deepEqual(selection(mixedPriorityResult.state), selection(priorityRemote));
assert.equal(mixedPriorityResult.state.levels.C, 2);
assert.deepEqual(mixedPriorityResult.state.passees, ['B']);
assert.deepEqual(mixedPriorityResult.conflicts, ['priorites']);
assert.equal(mixedPriorityResult.kind, 'merged');
const samePriorityResult = recover({stored: priorityStored, server: priorityRemoval, snapshotId: snapshotNewId});
assert.deepEqual(selection(samePriorityResult.state), selection(priorityRemoval));
assert.deepEqual(samePriorityResult.conflicts, []);
// A lost ACK used as the current head preserves removal after the sent selection.
const saveId = '00000000-0000-4000-8000-000000000003';
const pending = {id: saveId, state: clone(priorityBase)};
const inFlightStored = pack({draft: mixedPriorities, base: empty, snapshotId: null, pending});
const ownAck = recover({stored: inFlightStored, server: priorityBase, snapshotId: snapshotNewId, snapshotClientSaveId: saveId});
assert.deepEqual(selection(ownAck.state), selection(priorityRemoval));
assert.equal(ownAck.state.levels.C, 2);
assert.deepEqual(ownAck.state.passees, ['B']);
// Normalization of our pending snapshot must not override a newer local choice.
const ownNormalizedAck = recover({stored: inFlightStored, server: priorityRemote,
  snapshotId: snapshotNewId, snapshotClientSaveId: saveId});
assert.deepEqual(selection(ownNormalizedAck.state), selection(priorityRemoval));
// When that ACK is behind another head, only unrelated edits remain local.
const historicalAck = recover({stored: inFlightStored, server: remoteAnswer,
  snapshotId: snapshotNewId, acknowledgedSaveId: saveId});
assert.deepEqual(selection(historicalAck.state), selection(priorityRemoval));
assert.deepEqual(historicalAck.state.levels, {A: 2, B: 3, C: 2});
assert.deepEqual(historicalAck.state.passees, [], 'une réponse distante évaluée retire le statut passé');
const historicalAckConflict = recover({stored: inFlightStored, server: priorityRemote,
  snapshotId: snapshotNewId, acknowledgedSaveId: saveId});
assert.deepEqual(selection(historicalAckConflict.state), selection(priorityRemote));
assert.equal(historicalAckConflict.state.levels.C, 2);
assert.deepEqual(historicalAckConflict.state.passees, ['B']);
assert.deepEqual(historicalAckConflict.conflicts, ['priorites']);
console.log('Reprise lead magnet : navigation distincte, fusion indépendante, priorités cohérentes et serveur prioritaire, ACK courant/historique, passées, ancien brouillon et zéro/absent : OK');
