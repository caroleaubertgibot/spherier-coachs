'use strict';
// Test the real historical validator and the new transport with fixture-only IO.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {createStore} = require('../members/legacy-snapshot-store');
const {createHandler} = require('../members/legacy-snapshot-handler');
const {createHandler: createStateHandler} = require('../members/legacy-state-handler');
const {applySnapshotStore} = require('../members/lead-magnet-snapshot');
const historical = name => execFileSync('git', ['show', 'a335e91:' + name], {encoding: 'utf8'});
class FixtureDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-12-10T10:00:00.000Z'])); }
  static now() { return Date.parse('2026-12-10T10:00:00.000Z'); }
}
function compile(source, dependencies) {
  const module = {exports: {}};
  vm.runInNewContext(source, {module, exports: module.exports, Date: FixtureDate, console, process: {env: {}},
    require: name => {
      if (!Object.hasOwn(dependencies, name)) throw Error('Unexpected dependency: ' + name);
      return dependencies[name];
    }});
  return module.exports;
}
const clean = value => JSON.parse(JSON.stringify(value));
(async () => {
  const config = compile(historical('club.config.js'), {});
  const opening = compile(historical('ouverture-v2.js'), {'./club.config.js': config});
  const baseline = historical('snapshot-v2.js');
  const patched = require('../members/lead-magnet-priorities').applySnapshot(applySnapshotStore(baseline, baseline), baseline);
  assert.throws(() => applySnapshotStore(baseline.replace('.limit(50)', '.limit(10)'), baseline), /modifiée/);
  assert.throws(() => applySnapshotStore(patched, baseline), /modifiée|vérifier/);
  const queries = [], stored = [];
  let nextError = null, nextData = null;
  const client = {
    from(table) {
      queries.push(['from', table]);
      const q = {};
      for (const method of ['select', 'eq', 'order', 'limit']) q[method] = (...args) => { queries.push([method, ...args]); return q; };
      q.maybeSingle = async () => ({data: stored.at(-1) || null, error: nextError});
      return q;
    },
    async rpc(name, args) {
      queries.push(['rpc', name, clean(args)]);
      if (nextError || nextData) return {error: nextError, data: nextData};
      if (name === 'read_spherier_legacy_snapshot') return {data: {snapshot: stored.at(-1) || null,
        acknowledged: stored.find(s => s.blob.client_save_id === args.p_client_save_id) || null}};
      const current = stored.at(-1) || null;
      if ((current?.id || null) !== args.p_base_snapshot_id) return {data: {conflict: true, current}};
      const snapshot = {id: randomUUID(), client_id: args.p_client_id, libelle: args.p_libelle, cree_le: new Date().toISOString(), blob: clean(args.p_blob)};
      stored.push(snapshot);
      return {data: {conflict: false, snapshot}};
    },
  };
  const dependencies = {'./club.config.js': config, './ouverture-v2.js': opening,
    './supabase-client.js': {creerClientServeur: () => client, TABLE_SNAPSHOTS: 'snapshots'},
    './members/legacy-snapshot-store': {createStore}};
  const model = compile(patched, dependencies), original = compile(baseline, dependencies);
  assert.equal(await model.lireDernierSnapshotV2(randomUUID()), null);
  assert.deepEqual(queries.slice(2), [
    ['eq', 'client_id', queries[2][2]], ['eq', 'blob->>referential_version', String(config.VERSION_REFERENTIEL)],
    ['order', 'cree_le', {ascending: false}], ['order', 'id', {ascending: false}], ['limit', 1],
  ]);
  assert(!queries.some(q => q[0] === 'insert'));
  const reference = JSON.parse(fs.readFileSync(require.resolve('../design/2026-10-23-couleurs/reference.json')));
  const id = randomUUID(), saveId = randomUUID();
  const body = {uuid: id, base_snapshot_id: null, client_save_id: saveId,
    referential_version: reference.version, levels: {[reference.competencies[0].id]: 2},
    selections: {current: [], later: []}, audit: {passees: [], derniere: null}};
  const before = clean(body);
  assert.deepEqual(clean(model.validerEtNormaliser({referentiel: reference, corps: body})), clean(original.validerEtNormaliser({referentiel: reference, corps: body})));
  assert.deepEqual(body, before);
  let references = 0, rateLimited = false;
  const handler = createHandler({getReferential: async () => { references++; return reference; }, model,
    limiter: {depasse: () => rateLimited}, clientIp: () => '127.0.0.1'});
  const post = data => handler({httpMethod: 'POST', body: JSON.stringify(data)});
  for (const bad of [null, [], false, 'text', 1]) assert.equal((await post(bad)).statusCode, 400);
  const old = {...body}; delete old.base_snapshot_id;
  assert.equal((await post(old)).statusCode, 428);
  assert.equal(JSON.parse((await post(old)).body).code, 'legacy_snapshot_update_required');
  for (const data of [{...body, base_snapshot_id: ''}, {...body, client_save_id: null}, {...body, client_save_id: undefined}]) assert.equal((await post(data)).statusCode, 400);
  assert.equal(references, 0);
  assert.equal((await handler({httpMethod: 'GET'})).statusCode, 405);
  assert.equal((await handler({httpMethod: 'POST', body: 'x'.repeat(64001)})).statusCode, 413);
  rateLimited = true; assert.equal((await post(body)).statusCode, 429); rateLimited = false;
  const saved = await post(body);
  assert.equal(saved.statusCode, 201);
  assert.equal(saved.headers['Cache-Control'], 'no-store');
  assert.equal(stored.length, 1);
  assert.equal(JSON.parse(saved.body).snapshot.blob.client_save_id, saveId);
  assert.deepEqual(stored[0].blob.levels, body.levels);
  const conflict = await post(body);
  assert.equal(conflict.statusCode, 409);
  assert.equal(stored.length, 1, 'a retried request after a lost response must not duplicate the snapshot');
  assert.deepEqual(JSON.parse(conflict.body), {code: 'snapshot_conflict', erreur: 'Ton Sphérier a changé sur un autre appareil.'});
  const updated = await post({...body, base_snapshot_id: ' ' + stored[0].id.toUpperCase() + ' ', client_save_id: ' ' + saveId.toUpperCase() + ' '});
  assert.equal(updated.statusCode, 201);
  assert.equal(stored.length, 2);
  const stateHandler = createStateHandler({getReferential: async () => reference, model,
    readNotes: async clientId => { assert.equal(clientId, id); return {TEST: {texte: 'Note fictive préservée'}}; },
    store: createStore({getClient: () => client, version: reference.version})});
  const readState = query => stateHandler({httpMethod: 'GET', queryStringParameters: query});
  const acknowledged = await readState({uuid: id, ack: saveId});
  assert.equal(acknowledged.statusCode, 200);
  assert.equal(JSON.parse(acknowledged.body).snapshot.id, stored.at(-1).id);
  assert.equal(JSON.parse(acknowledged.body).acknowledged.id, stored[0].id);
  assert.equal(JSON.parse(acknowledged.body).notes.TEST.texte, 'Note fictive préservée');
  assert.equal(JSON.parse((await readState({uuid: id})).body).acknowledged, null);
  assert.equal((await readState({uuid: id, ack: 'bad'})).statusCode, 400);
  assert.equal((await readState({uuid: 'bad'})).statusCode, 400);
  assert.equal((await stateHandler({httpMethod: 'POST'})).statusCode, 405);
  const sqlError = 'do not expose private database details';
  nextError = {message: sqlError};
  assert.equal((await post(body)).statusCode, 502);
  assert(!(await post(body)).body.includes(sqlError));
  await assert.rejects(model.lireDernierSnapshotV2(id), /legacy_snapshot_read_failed/);
  assert.equal((await readState({uuid: id, ack: saveId})).statusCode, 502);
  nextError = {message: 'legacy_snapshot_clock_invalid'};
  const clockError = await post(body);
  assert.equal(clockError.statusCode, 503);
  assert.equal(JSON.parse(clockError.body).code, 'legacy_snapshot_clock_invalid');
  nextError = null;
  for (const wrong of [{}, {snapshot: null, acknowledged: stored[0]}, {snapshot: {...stored[0], client_id: randomUUID()}, acknowledged: null}]) {
    const isolated = createStore({getClient: () => ({rpc: async () => ({data: wrong})}), version: reference.version});
    await assert.rejects(isolated.readWithAck(id, saveId), /legacy_snapshot_(read|ack)_/);
  }
  for (const fake of [null, {}, {conflict: false},
    ...[{client_id: randomUUID()}, {id: 'invalid'}, {cree_le: 'infinity'},
      {blob: {client_save_id: saveId}}, {blob: {...stored[0].blob, levels: {}}}]
      .map(change => ({conflict: false, snapshot: {...stored[0], ...change}}))]) {
    const isolated = createStore({getClient: () => ({rpc: async () => ({data: fake})}), version: reference.version});
    await assert.rejects(isolated.write({clientId: id, baseSnapshotId: null, blob: {...stored[0].blob}}), /legacy_snapshot_ack_invalid/);
  }
  await assert.rejects(createStore({getClient: () => { throw Error('No external call'); }, version: reference.version}).write({blob: {referential_version: reference.version}}), /contract_invalid/);
  console.log('API snapshots lead magnet : contrat 400/428/409/201, référence filtrée avant limite, validation historique conservée, confirmation liée à la sauvegarde, erreur sans contenu privé : OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
