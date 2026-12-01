'use strict';

// Explicit integration test: two disposable local Docker containers, invented
// data only. Requires postgres:17-alpine already present; never pulls an image,
// opens a host port, mounts host data or contacts Supabase/SSH/secret managers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { command, restore, fingerprint } = require('../scripts/operations/backup-members');
const { createRestorer, safeEnvironment } = require('../scripts/operations/postgres-restore');
const { SCHEMA_SQL, canonicalSchema } = require('../scripts/operations/postgres-schema');

const env = safeEnvironment();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-docker-test-')));
fs.chmodSync(root, 0o700);
const containers = [];
let phase = 'fixture_setup', source, target;

async function run(binary, args, options = {}) {
  assert.equal(binary, 'docker');
  assert(!Object.keys(options.env || {}).some(key => /^(SPHERIER_|SUPABASE_|PGPASSWORD)/.test(key)));
  if (args[0] !== 'context') assert.match(options.env?.DOCKER_HOST || '', /^unix:\/\/\//);
  if (args[0] === 'run') {
    assert.equal(args[args.indexOf('--network') + 1], 'none');
    assert(args.includes('--pull=never') && args.includes('--tmpfs'));
    assert(args.includes('listen_addresses=') && args.includes('unix_socket_permissions=0700'));
    assert(!args.some(arg => ['-p', '-P', '--publish', '--publish-all', '-v', '--volume', '--mount'].includes(arg)));
    containers.push({ name: args[args.indexOf('--name') + 1], env: options.env });
  }
  return command(binary, args, options);
}

async function docker(container, args, options = {}) {
  return run('docker', args, { ...options, env: container.env });
}

async function verifyContainer(container) {
  // Independent of the helper's readiness check: PID 1 must own postmaster.pid
  // and the live container must have no network interface/host port publishing.
  await docker(container, ['exec', container.name, 'sh', '-ec',
    'test "$(head -n 1 "$PGDATA/postmaster.pid")" = 1']);
  const info = JSON.parse(await docker(container, ['inspect', container.name]));
  assert.equal(info.length, 1);
  assert.equal(info[0].HostConfig.NetworkMode, 'none');
  assert.equal(Object.keys(info[0].HostConfig.PortBindings || {}).length, 0);
  assert(!Object.values(info[0].NetworkSettings.Ports || {}).some(bindings => bindings?.length));
}

const fixtureSql = `
create role fixture_reader;
create schema spherier_members;
create table public.notes(id bigint primary key,texte text not null,recorded_at timestamptz not null);
insert into public.notes values(9007199254740993,E'Note fictive\\nUnicode : été, €','2026-01-03T10:00:00.123456Z');
create index fixture_note_date on public.notes(recorded_at);
alter table public.notes enable row level security;
create policy fixture_policy on public.notes for select to fixture_reader using (true);
grant select on public.notes to fixture_reader;
create table spherier_members.practice(id bigint generated always as identity primary key,progress jsonb);
insert into spherier_members.practice(progress) values('{"level":3,"large":9007199254740993}');
create view public.note_dates as select id,recorded_at from public.notes;
create materialized view public.note_count as select count(*) as count from public.notes;
create function public.fixture_label(input text) returns text language sql immutable as $$ select upper(input) $$;
`;

(async () => {
  const sourceWork = path.join(root, 'source'); fs.mkdirSync(sourceWork, { mode: 0o700 });
  source = await createRestorer({ backend: 'docker', env, run, work: sourceWork });
  await source.start();
  await verifyContainer(containers[0]);
  await source.sql(fixtureSql);
  const tables = [{ schema: 'public', name: 'notes' }, { schema: 'public', name: 'note_count' },
    { schema: 'spherier_members', name: 'practice' }];
  const fingerprints = {};
  for (const table of tables) {
    const text = await source.sql(`set time zone 'UTC'; select to_jsonb(t)::text from "${table.schema}"."${table.name}" t;`);
    fingerprints[table.schema + '.' + table.name] = fingerprint(text.trim().split('\n'));
  }
  const schema = canonicalSchema(JSON.parse(await source.sql("set time zone 'UTC'; set search_path = pg_catalog, public; " + SCHEMA_SQL + ';')));
  phase = 'fixture_dump';
  // The dump stays in the fixture container until Docker copies its bytes into
  // this private test directory. The generic runner handles textual output only.
  await docker(containers[0], ['exec', containers[0].name, 'pg_dump', '-U', 'postgres', '-d', 'postgres',
    '--format=custom', '--no-owner', '--schema=public', '--schema=spherier_members', '--file=/tmp/fixture.dump']);
  const archive = path.join(root, 'fixture.dump');
  await docker(containers[0], ['cp', containers[0].name + ':/tmp/fixture.dump', archive]);
  fs.chmodSync(archive, 0o600);
  assert(fs.statSync(archive).size > 0);

  phase = 'restore';
  const targetWork = path.join(root, 'target'); fs.mkdirSync(targetWork, { mode: 0o700 });
  target = await createRestorer({ backend: 'docker', env, run, work: targetWork });
  await target.start();
  await verifyContainer(containers[1]);
  await restore({ restorer: target, archive, source: { tables, fingerprints, schema,
    rights: { roles: [{ rolname: 'postgres' }, { rolname: 'fixture_reader' }] } } });
  assert.equal((await target.sql("select texte = E'Note fictive\\nUnicode : été, €' and id::text = '9007199254740993' from public.notes;")).trim(), 't');
  assert.equal((await target.sql("select current_setting('listen_addresses') = ''; ")).trim(), 't');
  assert.equal(target.metadata.restorationTcpDisabled, true);
  assert.equal(target.metadata.restorationBackend, 'docker');
  assert.equal(containers.length, 2);
  phase = 'cleanup';
  await target.cleanup(); target = undefined;
  await source.cleanup(); source = undefined;
  for (const container of containers) {
    const remaining = await docker(container, ['ps', '-a', '--filter', 'name=^/' + container.name + '$', '--format', '{{.Names}}']);
    assert.equal(remaining.trim(), '');
  }
  console.log(JSON.stringify({ ok: true, source: 'local_docker_fictitious_only', backend: 'docker',
    finalPostmasterVerified: true, tcpDisabled: true, publishedPorts: false, schemaVerified: true,
    rowFingerprintsVerified: true, containersRemoved: true, cloudDatabaseUsed: false, tables: tables.length }));
})().catch(error => {
  console.error(JSON.stringify({ ok: false, phase, code: error.safeCode || error.code || 'docker_integration_failed' }));
  process.exitCode = 1;
}).finally(async () => {
  let cleaned = true;
  for (const restorer of [target, source].filter(Boolean)) {
    try { await restorer.cleanup(); } catch { cleaned = false; process.exitCode = 1; }
  }
  if (cleaned) fs.rmSync(root, { recursive: true, force: true });
  else console.error(JSON.stringify({ ok: false, code: 'docker_fixture_cleanup_failed' }));
});
