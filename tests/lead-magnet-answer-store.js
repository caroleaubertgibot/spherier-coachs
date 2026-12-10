'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {create} = require('../members/browser/lead-magnet-answers');
const drafts = require('../members/browser/lead-magnet-draft-core');
const core = require('../public/spherier-core');
const copy = core.clone;
const initial = () => ({levels: {}, current: [], later: [], priorites: {themes: {}, dimensions: {}, classement: []}, passees: [], derniere: null});
const clean = state => ({...state, levels: Object.fromEntries(Object.entries(state.levels).filter(([,n]) => n > 0))});
function fixture() {
  const id = randomUUID(), version = 1;
  let base = initial(), local = initial(), snapshotId = null, pending = null, row = null;
  const requests = [], phases = [], persisted = [], snapshots = [];
  const control = {beforeCommit: null, afterCommit: null, failure: false, malformed: false, status: null, timeout: false, late: null, expireBeforeCommit: false};
  const data = (ack = null) => ({snapshot: copy(row), acknowledged: copy(snapshots.find(s => s.blob.client_save_id === ack) || null), computed: {levels: {...row?.blob.levels}, themes: {}}, audit: row?.blob.audit || {passees: [], derniere: null}});
  function commit(body) {
    row = {id: randomUUID(), client_id: id, cree_le: new Date().toISOString(), libelle: body.label || null,
      blob: {referential_version: 1, client_save_id: body.client_save_id, levels: {...body.levels}, selections: copy(body.selections), priorites: copy(body.priorites), audit: copy(body.audit)}};
    snapshots.push(copy(row));
    return data();
  }
  const fetcher = async (url, options) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({url, body});
    if (control.timeout) return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(Error('Timeout'), {name: 'AbortError'})), {once: true}));
    if (control.failure) throw Error('Fixture offline');
    if (!body) return {ok: true, status: 200, json: async () => data(new URL(url, 'https://fixture.invalid').searchParams.get('ack'))};
    if (control.expireBeforeCommit) {
      control.expireBeforeCommit = false;
      control.late = () => body.base_snapshot_id === (row?.id || null) ? commit(body) : {status: 409};
      throw Object.assign(Error('Expired before server commit'), {name: 'AbortError'});
    }
    if (control.status) return {ok: false, status: control.status, json: async () => ({erreur: 'Fixture refusal'})};
    if (control.beforeCommit) await control.beforeCommit;
    if (body.base_snapshot_id !== (row?.id || null)) return {ok: false, status: 409, json: async () => ({code: 'snapshot_conflict'})};
    const saved = commit(body);
    if (control.afterCommit) await control.afterCommit;
    if (control.malformed) saved.snapshot.blob.client_save_id = randomUUID();
    return {ok: true, status: 201, json: async () => saved};
  };
  const dirty = () => !core.equal(clean(local), clean(base));
  const store = create({clientId: id, version, fetcher, makeId: randomUUID, timeoutMs: 30,
    capture: () => ({base, draft: local, snapshotId}), dirty, pending: () => pending,
    remember: value => { pending = copy(value); persisted.push(drafts.pack({draft: local, base, snapshotId, pending})); },
    apply: (response, intent) => {
      const remote = {...initial(), levels: {...response.computed.levels}, ...copy(response.audit)};
      const recovered = drafts.recover({stored: {...local, base: intent.base, baseSnapshotId: intent.baseSnapshotId, pending: intent},
        server: remote, serverAudit: response.audit, snapshotId: response.snapshot?.id || null, snapshotClientSaveId: response.snapshot?.blob.client_save_id,
        acknowledgedSaveId: response.acknowledged?.blob.client_save_id});
      base = remote; local = recovered.state; snapshotId = response.snapshot?.id || null;
    }, changed: (phase, message) => phases.push({phase, message})});
  return {store, control, requests, phases, persisted, dirty,
    set: (code, level) => { local.levels[code] = level; },
    remote: levels => commit({levels, selections: {current: [], later: []}, priorites: initial().priorites, audit: {passees: [], derniere: null}, client_save_id: randomUUID()}),
    get: () => ({base, local, pending, row, snapshotId}),
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  let f = fixture(), release;
  f.control.beforeCommit = new Promise(resolve => { release = resolve; });
  f.set('A', 1); const first = f.store.save(); await tick();
  f.set('B', 2); const second = f.store.save(); await tick();
  assert.equal(f.requests.length, 1, 'automatic and manual saves share one serial transport');
  release(); assert.equal(await first, true); assert.equal(await second, true);
  assert.deepEqual(f.get().row.blob.levels, {A: 1, B: 2});
  assert.equal(f.requests[1].body.base_snapshot_id, f.persisted.find(x => x.baseSnapshotId)?.baseSnapshotId);
  assert.equal(f.dirty(), false);

  f = fixture(); f.set('A', 2); f.control.afterCommit = Promise.reject(Error('Lost ACK')); f.control.afterCommit.catch(() => {});
  assert.equal(await f.store.save(), false); assert(f.get().pending); assert.equal(f.get().row.blob.levels.A, 2);
  f.set('A', 0); assert.equal(f.dirty(), false, 'local reset equals the old baseline, but an acknowledgement remains pending');
  f.control.afterCommit = null;
  assert.equal(await f.store.save(), true);
  assert.deepEqual(f.requests.map(r => r.body ? 'POST' : 'GET'), ['POST', 'GET', 'POST']);
  assert.equal(f.get().row.blob.levels.A, 0); assert.equal(f.get().pending, null);

  for (const remoteA of [2, 3]) {
    f = fixture(); f.set('A', 2); f.control.afterCommit = Promise.reject(Error('Lost ACK')); f.control.afterCommit.catch(() => {});
    assert.equal(await f.store.save(), false);
    f.set('A', 0); f.remote({A: remoteA, B: 3}); f.control.afterCommit = null;
    assert.equal(await f.store.save(), true);
    assert.equal(f.get().row.blob.levels.A, remoteA === 2 ? 0 : 3, 'historical proof preserves the independent reset, while true overlap remains server-authoritative');
    assert.equal(f.get().row.blob.levels.B, 3);
  }

  f = fixture(); f.control.failure = true; f.set('A', 2);
  assert.equal(await f.store.save(), false);
  f.control.failure = false; f.set('A', 0);
  assert.equal(await f.store.save(), true);
  assert.equal(f.get().row.blob.levels.A, 0, 'settle the uncertain intent through CAS, then persist its cancellation');

  f = fixture(); f.set('A', 1); f.control.expireBeforeCommit = true;
  assert.equal(await f.store.save(), false);
  f.set('A', 0);
  assert.equal(await f.store.save(), true);
  assert.equal(f.get().row.blob.levels.A, 0);
  assert.equal(f.requests[0].body.client_save_id, f.requests[2].body.client_save_id, 'replay the same uncertain intent');
  assert.deepEqual(f.requests.map(r => r.body ? 'POST' : 'GET'), ['POST', 'GET', 'POST', 'POST']);
  assert.equal(f.control.late().status, 409, 'the timed-out original cannot commit after its correction');
  assert.equal(f.get().row.blob.levels.A, 0);

  f = fixture(); f.set('A', 2); f.set('B', 1); f.remote({A: 3});
  assert.equal(await f.store.save(), true);
  assert.deepEqual(f.get().row.blob.levels, {A: 3, B: 1}, 'server wins overlap, independent edit survives');
  assert.equal(f.requests.filter(r => r.body).length, 2);

  f = fixture(); f.set('A', 2); f.control.malformed = true;
  assert.equal(await f.store.save(), false); assert(f.get().pending);
  f.control.malformed = false;
  assert.equal(await f.store.save(), true);
  assert.equal(f.requests.filter(r => r.body).length, 1, 'read-back reconciles a committed write despite malformed ACK');

  f = fixture(); f.set('A', 1); f.control.timeout = true;
  assert.equal(await f.store.save(), false); assert(f.get().pending);
  assert.equal(f.phases.at(-1).phase, 'waiting');
  f.control.timeout = false; assert.equal(await f.store.save(), true);

  for (const status of [400, 403, 428]) {
    f = fixture(); f.set('A', 1); f.control.status = status;
    assert.equal(await f.store.save(null, {automatic: true}), false);
    const count = f.requests.length;
    assert.equal(await f.store.save(null, {automatic: true}), false);
    assert.equal(f.requests.length, count, 'a permanent refusal must not loop automatically');
    assert.equal(f.phases.at(-1).phase, 'blocked');
  }
  // Reload after a lost response: the pending sent state, not the old baseline,
  // is the base of comparison when the server confirms our own save identifier.
  f = fixture(); f.set('A', 2); f.control.afterCommit = Promise.reject(Error('Lost ACK')); f.control.afterCommit.catch(() => {});
  await f.store.save(); f.set('A', 0);
  const current = f.get(), stored = drafts.pack({draft: current.local, base: current.base, snapshotId: current.snapshotId, pending: current.pending});
  const recovered = drafts.recover({stored, server: {...initial(), levels: current.row.blob.levels}, snapshotId: current.row.id, snapshotClientSaveId: current.row.blob.client_save_id});
  assert.equal(recovered.state.levels.A, 0);
  const invalid = drafts.recover({stored: {...stored, base: null}, server: {...initial(), levels: {A: 3}}, snapshotId: current.row.id, snapshotClientSaveId: current.row.blob.client_save_id});
  assert.equal(invalid.kind, 'invalid'); assert.equal(invalid.state.levels.A, 3);
  const skipped = drafts.recover({stored: {...initial(), passees: ['A'], base: initial(), baseSnapshotId: null},
    server: {...initial(), levels: {B: 3}}, snapshotId: randomUUID(), serverAudit: {passees: [], derniere: null}});
  assert.deepEqual(skipped.state.passees, ['A']);
  console.log('Réponses lead magnet : file unique, saisie en vol, perdu-ACK et retour à zéro, coupure, conflit serveur, confirmation invalide, délai maximal, refus permanent et reprise : OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
