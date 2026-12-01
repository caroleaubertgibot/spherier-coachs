'use strict';

// Opt-in integration test. Everything, including the source database, is a
// disposable local fixture. No Supabase connection or secret manager is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { Client } = require('pg');
const { backup, restore, command, TARGET } = require('../scripts/operations/backup-members');
const { createRestorer, safeEnvironment } = require('../scripts/operations/postgres-restore');

const env = { ...safeEnvironment(), SPHERIER_BACKUP_PG_BIN: process.env.SPHERIER_BACKUP_PG_BIN,
  SPHERIER_BACKUP_PG_SHARE: process.env.SPHERIER_BACKUP_PG_SHARE };
const tempRoot = process.platform === 'darwin' ? '/private/tmp' : os.tmpdir();
const root = fs.realpathSync(fs.mkdtempSync(path.join(tempRoot, 'spherier-local-test-')));
fs.chmodSync(root, 0o700);
const sourceWork = path.join(root, 'source'); fs.mkdirSync(sourceWork, { mode: 0o700 });
const sourceSocket = path.join(sourceWork, 'postgres-socket');
const sourceConnection = { host: sourceSocket, port: 54327, user: 'postgres', database: 'postgres' };
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let phase = 'fixture_setup', source, negative;
const observedQueries = [], binaries = [];

const fixtureSql = `
create role service_role;
create role authenticated;
grant authenticated to service_role;
create schema spherier_members;
create table spherier_members.identity(singleton boolean primary key default true,environment_id uuid,project_ref text);
insert into spherier_members.identity values(true,'${TARGET.environmentId}','${TARGET.projectRef}');
create table spherier_members.imports(migration_id uuid primary key,target_id uuid,imported_at timestamptz default now());
create table public.member_access(client_id uuid primary key,status text check(status in ('active','pending','suspended')),activated_at timestamptz);
insert into public.member_access values('00000000-0000-4000-8000-000000000001','active','2026-01-01T10:00:00.123456Z');
create table public.snapshots(id uuid primary key,client_id uuid,blob jsonb,cree_le timestamptz default now());
insert into public.snapshots values('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','{"level":3,"large":9007199254740993}','2026-01-02T10:00:00.123456Z');
create table public.notes(id uuid primary key,client_id uuid,code text not null,texte text not null,cree_le timestamptz default now());
insert into public.notes values('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','TEST-01',E'Note entièrement fictive\\nUnicode : été, €','2026-01-03T10:00:00.123456Z');
create index notes_lookup on public.notes(client_id,code);
alter table public.notes enable row level security;
create policy fixture_policy on public.notes for select to authenticated, service_role using (true);
grant select on public.notes to service_role;
create table public.journal_entries(id uuid primary key,client_id uuid,texte text);
create table public.tour_completions(client_id uuid primary key,completed_at timestamptz);
create type public.practice_kind as enum('action','observation');
create domain public.practice_label as text check(length(value)<1000);
create table public.future_table(id bigint generated always as identity primary key,label public.practice_label,amount numeric(30,0),kind public.practice_kind,recorded_at timestamptz default '2025-12-01T03:00:00+00'::timestamptz);
insert into public.future_table(label,amount,kind) values('fictif',9007199254740993,'action');
create function public.fixture_label(input text) returns text language sql immutable as $$ select upper(input) $$;
create function public.fixture_trigger() returns trigger language plpgsql as $$ begin NEW.label:=trim(NEW.label); return NEW; end $$;
create trigger fixture_trim before insert or update on public.future_table for each row execute function public.fixture_trigger();
create view public.note_codes as select code from public.notes;
create materialized view public.note_count as select count(*) as count from public.notes;
`;

(async () => {
  if (!env.SPHERIER_BACKUP_PG_BIN || !env.SPHERIER_BACKUP_PG_SHARE) throw Object.assign(new Error('local_pg_configuration_required'), { safeCode: 'local_pg_configuration_required' });
  source = await createRestorer({ backend: 'local', env, run: command, work: sourceWork });
  await source.start();
  await source.sql(fixtureSql);
  const ca = path.join(root, 'fixture-ca.pem'); fs.writeFileSync(ca, '-----BEGIN CERTIFICATE-----\nFICTION ONLY\n-----END CERTIFICATE-----\n');
  const backupEnv = { ...env, SPHERIER_BACKUP_DATABASE_URL: 'postgresql://postgres.' + TARGET.projectRef + ':FICTITIOUS@aws-1-eu-west-1.pooler.supabase.com:5432/postgres',
    SPHERIER_BACKUP_CA_FILE: ca, SPHERIER_BACKUP_PASSPHRASE: randomBytes(32).toString('hex') };
  let concurrentWrite = false;
  const run = async (binary, args, options = {}) => {
    const name = path.basename(binary); binaries.push(name);
    assert(!['ssh', 'docker', 'curl', 'wget'].includes(name));
    if (name === 'pg_dump' && !args.includes('--version')) {
      assert(args.some(arg => arg.startsWith('--snapshot=')));
      // The exporter stays on its snapshot while another fixture connection
      // saves a note. The archive must contain the earlier, coherent state.
      if (!concurrentWrite) {
        concurrentWrite = true;
        await source.sql("insert into public.notes values('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000001','TEST-02','Nouvelle note fictive après snapshot','2026-01-04T10:00:00.123456Z');");
      }
      // No source URL/password/TLS configuration is passed to the subprocess.
      return command(binary, args, { ...options, env: { ...safeEnvironment(env), PGHOST: sourceSocket,
        PGPORT: '54327', PGUSER: 'postgres', PGDATABASE: 'postgres', PGSSLMODE: 'disable',
        PGOPTIONS: '-c default_transaction_read_only=on -c timezone=UTC' } });
    }
    return command(binary, args, options);
  };
  const createClient = () => {
    const client = new Client({ ...sourceConnection, options: '-c default_transaction_read_only=on' });
    const original = client.query.bind(client);
    client.query = (...args) => { observedQueries.push(args[0]); return original(...args); };
    return client;
  };
  phase = 'full_backup';
  const output = path.join(root, 'fixture.tar.gpg');
  const result = await backup({ output, env: backupEnv, backend: 'local', run, createClient });
  assert(result.ok && result.restorationVerified && result.schemaVerified);
  assert.equal(result.restorationBackend, 'local'); assert.equal(result.offsiteCopyVerified, false);
  assert(observedQueries.every(sql => !/^(insert|update|delete|create|alter|drop)\b/i.test(sql)));
  assert.equal((await source.sql('select count(*) from public.notes;')).trim(), '2');
  const receipt = JSON.parse(fs.readFileSync(output + '.json'));
  assert.equal(receipt.format, 2); assert(receipt.schemaVerified && receipt.restorationTcpDisabled);
  assert.equal(receipt.fingerprints['public.notes'].count, 1);
  assert.equal(receipt.fingerprints['public.future_table'].count, 1);
  assert.equal(receipt.fingerprints['public.note_count'].count, 1);
  assert(receipt.membershipsCaptured >= 1);
  assert.equal(digest(output), receipt.encryptedSha256);
  assert(!fs.readFileSync(output).includes(Buffer.from('Note entièrement fictive')));
  phase = 'payload_verification';
  const gpgHome = path.join(root, 'gnupg'); fs.mkdirSync(gpgHome, { mode: 0o700 });
  const tar = path.join(root, 'payload.tar'), extracted = path.join(root, 'payload'); fs.mkdirSync(extracted, { mode: 0o700 });
  try {
    await command('gpg', ['--no-options', '--homedir', gpgHome, '--batch', '--yes', '--pinentry-mode', 'loopback', '--no-symkey-cache',
      '--passphrase-fd', '3', '--decrypt', '--output', tar, output], { passphrase: backupEnv.SPHERIER_BACKUP_PASSPHRASE });
  } finally { await command('gpgconf', ['--homedir', gpgHome, '--kill', 'all']).catch(() => {}); }
  assert.equal(digest(tar), receipt.payloadSha256);
  await command('tar', ['-xf', tar, '-C', extracted]);
  assert.equal(digest(path.join(extracted, 'application.dump')), receipt.dumpSha256);
  assert.equal(digest(path.join(extracted, 'schema.sql')), receipt.schemaSqlSha256);
  const inventory = JSON.parse(fs.readFileSync(path.join(extracted, 'schema-inventory.json')));
  assert(inventory.policies.length && inventory.triggers.length && inventory.views.length && inventory.types.length);
  const rights = JSON.parse(fs.readFileSync(path.join(extracted, 'rights.json')));
  assert(rights.memberships.some(row => row.role_name === 'authenticated' && row.member_name === 'service_role'));
  phase = 'schema_regression';
  const negativeWork = path.join(root, 'negative'); fs.mkdirSync(negativeWork, { mode: 0o700 });
  negative = await createRestorer({ backend: 'local', env, run: command, work: negativeWork });
  await negative.start();
  const alteredRestorer = { sql: sql => negative.sql(sql), restoreArchive: async archive => {
    await negative.restoreArchive(archive); await negative.sql('drop index public.notes_lookup;');
  } };
  await assert.rejects(restore({ restorer: alteredRestorer, archive: path.join(extracted, 'application.dump'),
    source: { tables: Object.keys(receipt.fingerprints).map(key => ({ schema: key.split('.')[0], name: key.split('.')[1] })),
      fingerprints: receipt.fingerprints, rights, schema: inventory } }), /restoration_schema_mismatch/);
  await negative.cleanup(); negative = undefined;
  console.log(JSON.stringify({ ok: true, source: 'local_fictitious_only', backend: 'local', schemaVerified: true,
    snapshotConsistencyVerified: true, schemaRegressionRejected: true, encryptionRoundTripVerified: true,
    offsiteCopy: false, cloudDatabaseUsed: false, tables: result.tables }));
})().catch(error => {
  console.error(JSON.stringify({ ok: false, phase, code: error.safeCode || error.code || 'local_integration_failed' }));
  process.exitCode = 1;
}).finally(async () => {
  let cleaned = true;
  for (const restorer of [negative, source].filter(Boolean)) {
    try { await restorer.cleanup(); } catch { cleaned = false; process.exitCode = 1; }
  }
  if (cleaned) fs.rmSync(root, { recursive: true, force: true });
  else console.error(JSON.stringify({ ok: false, code: 'local_fixture_cleanup_failed' }));
});
