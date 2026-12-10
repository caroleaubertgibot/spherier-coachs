'use strict';

// Real concurrent PostgreSQL 17 sessions, using a disposable local cluster.
// This test never accepts a database URL, password, remote host or real audit.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { command } = require('../scripts/operations/backup-members');
const { createRestorer, safeEnvironment } = require('../scripts/operations/postgres-restore');

const ROOT = path.resolve(__dirname, '..');
const sqlFile = process.env.SPHERIER_LEGACY_CAS_SQL || path.join(ROOT, 'members/sql/lead-magnet-snapshot-cas.sql');
const env = { ...safeEnvironment(), SPHERIER_BACKUP_PG_BIN: process.env.SPHERIER_BACKUP_PG_BIN,
  SPHERIER_BACKUP_PG_SHARE: process.env.SPHERIER_BACKUP_PG_SHARE };
const blob = (level, version = 1) => ({ referential_version: version, levels: { 'FON-01-01': level }, selections: { current: [], later: [] } });
const callSql = 'select public.save_spherier_legacy_snapshot($1,$2,$3,$4::jsonb) as result';
const readSql = 'select public.read_spherier_legacy_snapshot($1,$2,$3) as result';
const fingerprint = rows => createHash('sha256').update(rows.join('\n')).digest('hex');
let restorer, work;
const clients = [];
let phase = 'configuration';

(async () => {
  assert(env.SPHERIER_BACKUP_PG_BIN && env.SPHERIER_BACKUP_PG_SHARE, 'local_pg_configuration_required');
  assert(path.isAbsolute(sqlFile) && fs.statSync(sqlFile).isFile(), 'local_sql_candidate_required');
  const migration = fs.readFileSync(sqlFile, 'utf8');
  work = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(), 'spherier-cas-')));
  fs.chmodSync(work, 0o700);
  const run = (binary, args, options) => {
    assert(!['ssh', 'docker', 'curl', 'wget'].includes(path.basename(binary)), 'only local PostgreSQL programs are allowed');
    return command(binary, args, options);
  };
  restorer = await createRestorer({ backend: 'local', env, run, work });
  await restorer.start();
  const socket = path.join(work, 'postgres-socket');
  const connection = { host: socket, port: 54327, user: 'postgres', database: 'postgres', password: 'local-fixture-only', ssl: false,
    connectionTimeoutMillis: 3000, statement_timeout: 10000, query_timeout: 12000 };
  const connect = async name => {
    const client = new Client({ ...connection, application_name: 'lead-cas-' + name });
    await client.connect(); clients.push(client); return client;
  };
  const admin = await connect('observer'), a = await connect('writer-a'), b = await connect('writer-b');
  const count = async clientId => Number((await admin.query('select count(*) as n from public.snapshots where client_id=$1', [clientId])).rows[0].n);
  const snapshots = async () => (await admin.query('select to_jsonb(t)::text as row from public.snapshots t order by id')).rows.map(row => row.row);
  const notes = async () => (await admin.query('select to_jsonb(t)::text as row from public.notes t order by id')).rows.map(row => row.row);
  const rpc = async (client, id, base, data = blob(2)) => (await client.query(callSql, [id, base, 'Fixture CAS', JSON.stringify(data)])).rows[0].result;
  const read = async (client, id, version = 1, saveId = null) => (await client.query(readSql, [id, version, saveId])).rows[0].result;
  const insert = async (id, value, date, snapshotId = randomUUID(), version = 1) => {
    await admin.query('insert into public.snapshots(id,client_id,cree_le,libelle,blob) values($1,$2,$3,$4,$5)',
      [snapshotId, id, date, 'Historique fictif', JSON.stringify(blob(value, version))]);
    return snapshotId;
  };
  const blockedBy = async (waiter, blocker) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const blocked = (await admin.query('select $2::integer=any(pg_blocking_pids($1::integer)) as blocked', [waiter.processID, blocker.processID])).rows[0].blocked;
      if (blocked) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('concurrent_writer_did_not_wait_for_lock');
  };
  const reject = async (operation, message, code = 'P0001') => {
    await assert.rejects(operation, error => error.code === code && (!message || error.message.includes(message)));
  };

  phase = 'historical_schema';
  await admin.query('create role service_role bypassrls; create role anon; create role authenticated;');
  await admin.query(execFileSync('git', ['show', 'a335e91e5db5dfdab2f0620aa4aed9ef6849997a:supabase/schema.sql'], { cwd: ROOT, encoding: 'utf8' }));
  await admin.query('grant all on public.snapshots,public.notes to service_role; grant insert(blob),update(blob),references(id) on public.snapshots to service_role;');
  const historical = randomUUID();
  await insert(historical, 1, '2026-01-01T10:00:00.123456Z');
  await insert(historical, 3, '2026-01-02T10:00:00.654321Z', randomUUID(), 2);
  await admin.query("insert into public.notes(client_id,code,texte,cree_le,maj_le) values($1,'FON-01-01',$2,'2026-01-01T10:00:00.123456Z','2026-01-02T10:00:00.654321Z')", [historical, 'Note fictive préservée\navec accents.']);
  const beforeSnapshots = await snapshots(), beforeNotes = await notes();
  const beforeRights = (await admin.query("select grantee,privilege_type,is_grantable from information_schema.role_table_grants where table_schema='public' and table_name='notes' order by grantee,privilege_type")).rows;

  phase = 'migration_inherited_grant_rollback';
  await admin.query('create role legacy_snapshot_writer_fixture; grant insert on public.snapshots to legacy_snapshot_writer_fixture; grant legacy_snapshot_writer_fixture to service_role;');
  const snapshotGrants = async () => ({
    table: (await admin.query("select relacl::text as acl from pg_class where oid='public.snapshots'::regclass")).rows,
    columns: (await admin.query("select attname,attacl::text as acl from pg_attribute where attrelid='public.snapshots'::regclass and attnum>0 and not attisdropped order by attnum")).rows
  });
  const grantsBeforeFailure = await snapshotGrants();
  await reject(admin.query(migration), 'legacy_snapshot_direct_write_still_allowed');
  await admin.query('rollback');
  assert.deepEqual(await snapshotGrants(), grantsBeforeFailure, 'an inherited grant aborts all table and column revocations');
  assert.deepEqual((await admin.query("select to_regprocedure('public.save_spherier_legacy_snapshot(uuid,uuid,text,jsonb)')::text as rpc,to_regclass('public.legacy_snapshots_client_version_recent')::text as index,to_regprocedure('public.read_spherier_legacy_snapshot(uuid,integer,uuid)')::text as read_rpc,to_regclass('public.legacy_snapshots_client_version_save_recent')::text as read_index")).rows[0],
    { rpc: null, index: null, read_rpc: null, read_index: null }, 'the failed migration installs neither function nor either index');
  assert.equal((await admin.query("select has_table_privilege('legacy_snapshot_writer_fixture','public.snapshots','INSERT') as inherited_insert,pg_has_role('service_role','legacy_snapshot_writer_fixture','USAGE') as inherited_role")).rows[0].inherited_insert, true);
  assert.equal((await admin.query("select pg_has_role('service_role','legacy_snapshot_writer_fixture','USAGE') as inherited_role")).rows[0].inherited_role, true);
  assert.deepEqual(await snapshots(), beforeSnapshots);
  assert.deepEqual(await notes(), beforeNotes);
  // Remove only the extra fixture grant. Keep role membership and original rights.
  await admin.query('revoke insert on public.snapshots from legacy_snapshot_writer_fixture');
  assert.equal((await admin.query("select has_table_privilege('legacy_snapshot_writer_fixture','public.snapshots','INSERT') as allowed")).rows[0].allowed, false);

  phase = 'migration_waits_for_legacy_insert';
  await a.query('set role service_role');
  await a.query('begin isolation level read committed');
  const pendingId = randomUUID(), pendingClient = randomUUID();
  const pendingRow = (await a.query('insert into public.snapshots(id,client_id,cree_le,libelle,blob) values($1,$2,$3,$4,$5) returning to_jsonb(snapshots)::text as row',
    [pendingId, pendingClient, '2026-01-03T10:00:00.987654Z', 'Écriture fictive déjà engagée', JSON.stringify(blob(3))])).rows[0].row;
  let migrationSettled = false;
  const installing = b.query(migration);
  installing.then(() => { migrationSettled = true; }, () => { migrationSettled = true; });
  await blockedBy(b, a);
  assert.equal(migrationSettled, false, 'the migration must wait for the earlier INSERT transaction');
  assert.equal((await admin.query("select exists(select 1 from pg_locks where pid=$1 and relation='public.snapshots'::regclass and mode='AccessExclusiveLock' and not granted) as waiting", [b.processID])).rows[0].waiting, true);
  await a.query('commit');
  await installing;
  const afterInstallation = await snapshots();
  assert.deepEqual(afterInstallation.filter(row => JSON.parse(row).id !== pendingId), beforeSnapshots, 'all historical rows, texts, dates and IDs remain exact');
  assert.equal(afterInstallation.find(row => JSON.parse(row).id === pendingId), pendingRow, 'the earlier committed INSERT survives the migration exactly');
  assert.equal(await count(pendingClient), 1);
  console.log('CAS lead : droit INSERT hérité refusé avec rollback complet, installation en attente d’une ancienne écriture puis ligne commise conservée : OK');

  phase = 'migration_preservation';
  assert.deepEqual(await notes(), beforeNotes);
  assert.deepEqual((await admin.query("select grantee,privilege_type,is_grantable from information_schema.role_table_grants where table_schema='public' and table_name='notes' order by grantee,privilege_type")).rows, beforeRights);
  await a.query('set role service_role'); await b.query('set role service_role');
  await reject(a.query('insert into public.snapshots(client_id,blob) values($1,$2)', [historical, JSON.stringify(blob(1))]), null, '42501');
  await reject(a.query("update public.snapshots set libelle='Ancien serveur' where client_id=$1", [historical]), null, '42501');
  await reject(a.query('delete from public.snapshots where client_id=$1', [historical]), null, '42501');
  await reject(a.query('truncate public.snapshots'), null, '42501');
  // The legacy notes handler uses both direct UPSERT and direct DELETE.
  const noteUser = randomUUID();
  await a.query("insert into public.notes(client_id,code,texte) values($1,'FON-01-01','Première note fictive') on conflict(client_id,code) do update set texte=excluded.texte returning texte", [noteUser]);
  const changedNote = await a.query("insert into public.notes(client_id,code,texte) values($1,'FON-01-01','Note fictive complétée') on conflict(client_id,code) do update set texte=excluded.texte returning texte", [noteUser]);
  assert.equal(changedNote.rows[0].texte, 'Note fictive complétée');
  await a.query('delete from public.notes where client_id=$1', [noteUser]);
  assert.equal((await admin.query('select count(*)::int as n from public.notes where client_id=$1', [noteUser])).rows[0].n, 0);
  for (const role of ['anon', 'authenticated']) {
    await a.query('reset role'); await a.query('set role ' + role);
    await reject(rpc(a, historical, null), null, '42501');
    await reject(read(a, historical), null, '42501');
  }
  await a.query('reset role'); await a.query('set role service_role');
  const emptyAudit = randomUUID();
  assert.deepEqual(await rpc(a, emptyAudit, randomUUID()), { conflict: true, current: null }, 'an obsolete base on an empty audit returns current:null');
  assert.equal(await count(emptyAudit), 0);
  assert.deepEqual(await read(a, emptyAudit, 1, randomUUID()), {snapshot: null, acknowledged: null});
  console.log('CAS lead : historique et notes inchangés, INSERT ancien refusé, UPSERT/DELETE notes conservés, RPC réservée au serveur : OK');

  phase = 'historical_acknowledgement_proof';
  const proofUser = randomUUID(), proofSave = randomUUID(), laterSave = randomUUID();
  const proof = await rpc(a, proofUser, null, {...blob(1), client_save_id: proofSave});
  const later = await rpc(a, proofUser, proof.snapshot.id, {...blob(1), levels: {'FON-01-01': 1, 'FON-01-02': 2}, client_save_id: laterSave});
  // The same save ID in another account or referential version must not leak
  // into the proof for this account/version.
  const foreignUser = randomUUID();
  const foreign = await rpc(a, foreignUser, null, {...blob(3), client_save_id: proofSave});
  const otherVersion = await rpc(a, proofUser, null, {...blob(3, 2), client_save_id: proofSave});
  const rowsBeforeRead = await snapshots();
  const recovered = await read(a, proofUser, 1, proofSave);
  assert.equal(recovered.snapshot.id, later.snapshot.id);
  assert.equal(recovered.acknowledged.id, proof.snapshot.id, 'find our committed intent behind a later head');
  assert.equal(recovered.acknowledged.blob.levels['FON-01-01'], 1);
  assert.equal((await read(a, foreignUser, 1, proofSave)).acknowledged.id, foreign.snapshot.id);
  const versionTwo = await read(a, proofUser, 2, proofSave);
  assert.equal(versionTwo.snapshot.id, otherVersion.snapshot.id);
  assert.equal(versionTwo.acknowledged.id, otherVersion.snapshot.id);
  assert.equal((await read(a, proofUser, 1, randomUUID())).acknowledged, null);
  assert.deepEqual((await a.query('select public.read_spherier_legacy_snapshot($1,$2) as result', [proofUser, 1])).rows[0].result,
    {snapshot: recovered.snapshot, acknowledged: null}, 'omitted proof ID uses the default null');
  assert.deepEqual(await snapshots(), rowsBeforeRead, 'reading a head and acknowledgement changes no row');
  const readerProperties = (await admin.query("select p.provolatile,p.prosecdef,l.lanname,p.proconfig from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='public.read_spherier_legacy_snapshot(uuid,integer,uuid)'::regprocedure")).rows[0];
  assert.equal(readerProperties.provolatile, 's');
  assert.equal(readerProperties.prosecdef, true);
  assert.equal(readerProperties.lanname, 'sql');
  assert.deepEqual(readerProperties.proconfig, ['search_path=pg_catalog, pg_temp']);
  console.log('CAS lead : preuve d’envoi retrouvée derrière un autre snapshot, isolée par audit/référentiel, lecture sans écriture et RPC SQL STABLE privée : OK');

  phase = 'coherent_reader_during_commit';
  const readUser = randomUUID(), readBase = await rpc(a, readUser, null, {...blob(1), client_save_id: randomUUID()});
  const committedSave = randomUUID();
  // The reader's statement starts before the writer commits, then waits on
  // a fixture-only gate. The STABLE function must retain that statement's old
  // MVCC snapshot when it executes after the gate opens.
  const gate = '7616405334901181';
  await a.query('begin isolation level read committed');
  await a.query('select pg_advisory_xact_lock($1::bigint)', [gate]);
  const gatedRead = b.query('with gate as materialized (select pg_advisory_xact_lock($1::bigint)) select public.read_spherier_legacy_snapshot($2,$3,$4) as result from gate',
    [gate, readUser, 1, committedSave]);
  gatedRead.catch(() => {});
  await blockedBy(b, a);
  const committed = await rpc(a, readUser, readBase.snapshot.id, {...blob(2), client_save_id: committedSave});
  await a.query('commit');
  const stableRead = (await gatedRead).rows[0].result;
  assert.equal(stableRead.snapshot.id, readBase.snapshot.id, 'head uses the calling statement snapshot from before the concurrent commit');
  assert.equal(stableRead.acknowledged, null, 'proof uses that same snapshot and cannot see the concurrent commit alone');
  const followingRead = await read(b, readUser, 1, committedSave);
  assert.equal(followingRead.snapshot.id, committed.snapshot.id);
  assert.equal(followingRead.acknowledged.id, committed.snapshot.id, 'the following statement sees the committed head and proof together');
  console.log('CAS lead : COMMIT pendant une lecture en attente, tête et preuve cohérentes dans la même vue MVCC, lecture suivante à jour : OK');

  phase = 'concurrent_writers';
  async function race({ initiallyEmpty = false, rollback = false } = {}) {
    const id = randomUUID();
    const base = initiallyEmpty ? null : await insert(id, 1, '2026-01-01T00:00:00Z');
    await a.query('begin isolation level read committed');
    const first = await rpc(a, id, base, blob(2));
    assert.equal(first.conflict, false); assert(first.snapshot?.id);
    await b.query('begin isolation level read committed');
    const waiting = rpc(b, id, base, blob(3)); waiting.catch(() => {});
    await blockedBy(b, a);
    // Another audit and the same audit's note remain available while CAS waits.
    const other = await rpc(admin, randomUUID(), null, blob(1)); assert.equal(other.conflict, false);
    await admin.query("insert into public.notes(client_id,code,texte) values($1,'FON-01-01','Note pendant CAS')", [id]);
    await a.query(rollback ? 'rollback' : 'commit');
    const second = await waiting;
    await b.query('commit');
    if (rollback) {
      assert.equal(second.conflict, false);
      assert.equal(second.snapshot.blob.levels['FON-01-01'], 3);
      assert.equal(await count(id), initiallyEmpty ? 1 : 2);
    } else {
      assert.equal(second.conflict, true);
      assert.equal(second.current.id, first.snapshot.id);
      assert.equal(second.current.blob.levels['FON-01-01'], 2);
      assert.equal(await count(id), initiallyEmpty ? 1 : 2, 'the loser creates no snapshot');
    }
  }
  await race();
  await race({ initiallyEmpty: true });
  await race({ rollback: true });
  console.log('CAS lead : deux sessions sur même base, première sauvegarde concurrente, seconde refusée sans ligne, rollback libérant la suivante, autre audit disponible : OK');

  phase = 'equal_dates_and_versions';
  const equalUser = randomUUID();
  const smaller = '00000000-0000-4000-8000-000000000001', larger = '00000000-0000-4000-8000-000000000002';
  await insert(equalUser, 1, '2026-01-01T00:00:00.123456Z', smaller);
  await insert(equalUser, 2, '2026-01-01T00:00:00.123456Z', larger);
  await insert(equalUser, 3, '2026-01-02T00:00:00Z', randomUUID(), 2);
  const oldTie = await rpc(a, equalUser, smaller);
  assert.equal(oldTie.conflict, true); assert.equal(oldTie.current.id, larger);
  const acceptedTie = await rpc(a, equalUser, larger);
  assert.equal(acceptedTie.conflict, false, 'a newer other referential version must not be used as the CAS base');
  const afterTie = (await admin.query("select id from public.snapshots where client_id=$1 and blob->>'referential_version'='1' order by cree_le desc,id desc limit 1", [equalUser])).rows[0].id;
  assert.equal(afterTie, acceptedTie.snapshot.id);

  phase = 'clock_dates';
  const minorUser = randomUUID();
  const minorDate = (await admin.query("select (clock_timestamp()+interval '4 minutes')::text as t")).rows[0].t;
  const minorBase = await insert(minorUser, 1, minorDate);
  const minorSave = await rpc(a, minorUser, minorBase);
  assert.equal(minorSave.conflict, false);
  const delta = (await admin.query('select (n.cree_le-o.cree_le)::text as delta from public.snapshots n,public.snapshots o where n.id=$1 and o.id=$2', [minorSave.snapshot.id, minorBase])).rows[0].delta;
  assert.equal(delta, '00:00:00.000001', 'minor future skew advances exactly one microsecond');
  assert.equal((await rpc(a, minorUser, minorSave.snapshot.id, blob(3))).conflict, false, 'the newly saved row remains the next CAS base');
  for (const date of ['infinity', '-infinity', (await admin.query("select (clock_timestamp()+interval '10 minutes')::text as t")).rows[0].t]) {
    const id = randomUUID(), base = await insert(id, 1, date);
    const before = await count(id);
    await reject(rpc(a, id, base), 'legacy_snapshot_clock_invalid');
    assert.equal(await count(id), before, 'invalid clocks produce no new row');
  }
  const otherVersionUser = randomUUID();
  const regularBase = await insert(otherVersionUser, 1, '2026-01-01T00:00:00Z');
  await insert(otherVersionUser, 3, 'infinity', randomUUID(), 2);
  await reject(rpc(a, otherVersionUser, regularBase), 'legacy_snapshot_clock_invalid');
  assert.equal(await count(otherVersionUser), 2);
  console.log('CAS lead : tri stable à dates égales, filtre du référentiel, décalage mineur +1µs, dates lointaines/non finies refusées sans écriture : OK');

  phase = 'isolation_and_validation';
  await a.query('begin isolation level repeatable read');
  await reject(rpc(a, randomUUID(), null), 'legacy_snapshot_isolation_invalid');
  await a.query('rollback');
  for (const data of [null, [], {}, { referential_version: '1' }, { referential_version: -1 }]) {
    await reject(a.query(callSql, [randomUUID(), null, null, JSON.stringify(data)]), 'legacy_snapshot_payload_invalid');
  }
  const historicalAfter = (await admin.query('select to_jsonb(t)::text as row from public.snapshots t where client_id=$1 order by id', [historical])).rows.map(row => row.row);
  assert.equal(fingerprint(historicalAfter), fingerprint(beforeSnapshots));
  assert.deepEqual((await admin.query('select to_jsonb(t)::text as row from public.notes t where client_id=$1 order by id', [historical])).rows.map(row => row.row), beforeNotes);
  console.log(JSON.stringify({ ok: true, source: 'local_fictitious_only', backend: 'local', postgres: restorer.metadata.restorationPostgresVersion,
    tcpDisabled: true, concurrentCasVerified: true, oldInsertRefused: true, notesLegacyWritesPreserved: true,
    inheritedGrantRollbackVerified: true, pendingLegacyInsertPreserved: true, emptyAuditConflictVerified: true,
    historicalAcknowledgementVerified: true, coherentReadSnapshotVerified: true,
    equalAndFutureDatesVerified: true, historicalRowsPreserved: true, sqlSha256: createHash('sha256').update(migration).digest('hex') }));
})().catch(error => {
  console.error(JSON.stringify({ ok: false, phase, code: error.safeCode || error.code || error.message || 'lead_cas_test_failed' }));
  process.exitCode = 1;
}).finally(async () => {
  // End connections first so a failed assertion cannot leave an advisory lock.
  for (const client of clients) {
    try { await client.query('rollback'); } catch {}
    try { await client.end(); } catch {}
  }
  let cleaned = true;
  if (restorer) try { await restorer.cleanup(); } catch { cleaned = false; process.exitCode = 1; console.error('local_cas_cleanup_failed'); }
  if (work && cleaned) fs.rmSync(work, { recursive: true, force: true });
});
