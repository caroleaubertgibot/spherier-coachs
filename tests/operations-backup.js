'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { command, connection, preflight, fingerprint, sourceSnapshot, backup, TARGET, REQUIRED_TABLES } = require('../scripts/operations/backup-members');
const { QUERIES, SCHEMA_SQL, canonicalSchema, sameSchema } = require('../scripts/operations/postgres-schema');

const root = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(), 'spherier-operations-test-')));
fs.chmodSync(root, 0o700);
const caFile = path.join(root, 'test-ca.pem');
fs.writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nfake fixture only\n-----END CERTIFICATE-----\n');
const share = path.join(root, 'pg-share'); fs.mkdirSync(share); fs.writeFileSync(path.join(share, 'postgres.bki'), 'FAKE');
const env = { PATH: process.env.PATH, HOME: process.env.HOME,
  SPHERIER_BACKUP_DATABASE_URL: 'postgresql://postgres.' + TARGET.projectRef + ':FAKE_DATABASE_SECRET@aws-1-eu-west-1.pooler.supabase.com:5432/postgres',
  SPHERIER_BACKUP_CA_FILE: caFile, SPHERIER_BACKUP_PASSPHRASE: 'FAKE_ENCRYPTION_SECRET_FOR_TESTS_ONLY' };
const row = '{"number": 9007199254740993, "text": "PRIVATE_FIXTURE_DO_NOT_LOG\\nSeconde ligne"}';
const tables = REQUIRED_TABLES.map(key => ({ schema: key.split('.')[0], name: key.split('.')[1] }));
const imageId = 'sha256:' + 'a'.repeat(64);
const schema = Object.fromEntries(Object.keys(QUERIES).map(name => [name, []]));
schema.functions = [{ schema: 'public', proname: 'test_a', arguments: '', definition: 'select 1' }, { schema: 'public', proname: 'test_b', arguments: '', definition: 'select 2' }];
const localEnv = { ...env, SPHERIER_BACKUP_PG_BIN: path.join(root, 'pg-bin'), SPHERIER_BACKUP_PG_SHARE: share };

function clientFixture({ wrongIdentity = false, extraTable = false } = {}) {
  const queries = [];
  const client = {
    queries, connect: async () => {}, end: async () => {},
    query: async sql => {
      queries.push(sql);
      if (sql === SCHEMA_SQL) return { rows: [{ inventory: schema }] };
      if (sql.includes('select environment_id::text')) return { rows: [{ environment_id: wrongIdentity ? 'wrong' : TARGET.environmentId, project_ref: TARGET.projectRef }] };
      if (sql.includes("current_setting('server_version_num')")) return { rows: [{ version: '170005', readonly: 'on', staging: null, source: null }] };
      if (sql.includes('pg_export_snapshot()')) return { rows: [{ snapshot: '00000003-00000042-1' }] };
      if (sql.includes('from pg_class')) return { rows: extraTable ? [...tables, { schema: 'public', name: 'future_table' }] : tables };
      if (sql.includes('to_jsonb(t)::text')) return { rows: [{ row }] };
      if (sql.includes('from pg_roles')) return { rows: [{ rolname: 'postgres' }, { rolname: 'service_role', rolcanlogin: false }] };
      if (sql.includes('from pg_auth_members')) return { rows: [{ role_name: 'authenticated', member_name: 'service_role', admin_option: false, inherit_option: true, set_option: true }] };
      if (sql.includes('role_table_grants')) return { rows: [] };
      if (/^(begin isolation level repeatable read read only|set local time zone 'UTC'|set local search_path = pg_catalog, public|rollback)$/.test(sql)) return { rows: [] };
      throw Error('Unexpected SQL');
    },
  };
  return client;
}

function commandsFixture({ restoreMismatch = false, schemaMismatch = false, cryptoMismatch = false, remoteDocker = false, cleanupFails = false, tcpEnabled = false, dockerLifecycle } = {}) {
  const calls = [];
  const lifecycleObserved = [];
  let localSocket, finalReady = !dockerLifecycle, fixtureDirectory;
  if (dockerLifecycle) {
    fixtureDirectory = fs.mkdtempSync(path.join(root, 'docker-lifecycle-'));
    // Execute the actual readiness shell against fictitious PID/socket states.
    // This stub cannot start PostgreSQL or open a network connection.
    fs.writeFileSync(path.join(fixtureDirectory, 'pg_isready'), '#!/bin/sh\n[ "$FIXTURE_PG_READY" = 1 ]\n', { mode: 0o700 });
  }
  const run = async (binary, args, options = {}) => {
    calls.push({ binary, args, options });
    binary = path.basename(binary);
    // Neither database password nor passphrase is ever a process argument.
    assert(!args.some(arg => arg.includes('FAKE_DATABASE_SECRET') || arg.includes('FAKE_ENCRYPTION_SECRET')));
    if (args[0] === '--version') return ['pg_dump', 'pg_restore', 'pg_ctl', 'initdb', 'postgres', 'psql'].includes(binary) ? binary + ' (PostgreSQL) 17.5' : binary.startsWith('gpg') ? 'gpg (GnuPG) 2.4' : 'bsdtar 3.8';
    if (binary === 'docker' && args[0] === 'context') return remoteDocker ? 'ssh://old-server' : 'unix:///var/run/docker.sock';
    if (binary === 'docker' && args[0] === 'image') return imageId;
    if (binary === 'docker' && args.includes('postgres') && args.includes('--version')) return 'postgres (PostgreSQL) 17.5';
    if (binary === 'pg_dump') {
      assert(args.includes('--schema=public')); assert(args.includes('--schema=spherier_members'));
      assert(args.includes('--snapshot=00000003-00000042-1'));
      assert.equal(options.env.PGSSLMODE, 'verify-full');
      assert.equal(options.env.PGPASSWORD, 'FAKE_DATABASE_SECRET');
      fs.writeFileSync(args.find(arg => arg.startsWith('--file=')).slice(7), 'FIXTURE_DUMP'); return '';
    }
    if (binary === 'docker' && args[0] === 'run') {
      assert(args.includes('--pull=never'));
      assert.equal(args[args.indexOf('--network') + 1], 'none');
      assert(args.includes('--tmpfs'));
      assert(args.includes('listen_addresses='));
      assert(args.includes('unix_socket_permissions=0700'));
      assert(!args.some(arg => ['-p', '-P', '--publish', '--publish-all'].includes(arg)));
      return 'fake-container';
    }
    if (binary === 'docker' && args[0] === 'exec' && dockerLifecycle && (args.includes('pg_isready') || args[2] === 'sh')) {
      const state = dockerLifecycle[Math.min(lifecycleObserved.length, dockerLifecycle.length - 1)];
      lifecycleObserved.push(state);
      fs.writeFileSync(path.join(fixtureDirectory, 'postmaster.pid'), state === 'final' ? '1\n' : state === 'temporary' ? '42\n' : '');
      if (args[2] === 'sh') {
        await command('/bin/sh', args.slice(3), { env: { PATH: fixtureDirectory + ':/usr/bin:/bin', PGDATA: fixtureDirectory,
          FIXTURE_PG_READY: state === 'stopped' ? '0' : '1' }, timeoutMs: 5000 });
      } else if (state === 'stopped') throw Error('Fixture socket unavailable');
      finalReady = state === 'final';
      return '';
    }
    if (binary === 'docker' && (args.includes('psql') || args.includes('pg_restore')) && !finalReady) {
      throw Object.assign(Error('fixture_restore_before_final'), { safeCode: 'fixture_restore_before_final' });
    }
    if (binary === 'docker' && args.includes('pg_restore')) {
      const chunks = []; for await (const chunk of options.stdin) chunks.push(chunk);
      assert.equal(Buffer.concat(chunks).toString('utf8'), 'FIXTURE_DUMP');
      assert.equal(options.stdin.readableEnded, true); return '';
    }
    if ((binary === 'docker' && args.includes('psql')) || binary === 'psql') {
      if (options.stdin.includes('json_build_object')) return JSON.stringify({ listen: tcpEnabled ? 'localhost' : '', socket: localSocket, mode: '0700' }) + '\n';
      if (options.stdin.includes(SCHEMA_SQL)) {
        const restoredSchema = structuredClone(schema); restoredSchema.functions.reverse();
        if (schemaMismatch) restoredSchema.functions[0].definition = 'select 999';
        return JSON.stringify(restoredSchema) + '\n';
      }
      if (options.stdin.includes('to_jsonb(t)::text')) return (restoreMismatch ? row.replace('Seconde', 'Autre') : row) + '\n';
      return '';
    }
    if (binary === 'docker' && args[0] === 'rm' && cleanupFails) throw Error('Cleanup failure');
    if (binary === 'docker') return '';
    if (binary === 'initdb') {
      assert(args.includes('--auth-host=reject')); assert(args.includes('--auth-local=trust')); return '';
    }
    if (binary === 'pg_ctl') {
      if (args.at(-1) === 'start') {
        const settings = args[args.indexOf('-o') + 1];
        assert(settings.includes("listen_addresses=''") && settings.includes('unix_socket_permissions=0700'));
        localSocket = settings.match(/unix_socket_directories='([^']+)'/)[1];
      }
      if (args.at(-1) === 'stop' && cleanupFails) throw Error('Cleanup failure');
      return '';
    }
    if (binary === 'pg_restore') { assert(args.includes(localSocket)); return ''; }
    if (binary === 'tar') {
      const directory = args[3];
      fs.writeFileSync(args[1], args.slice(4).map(file => fs.readFileSync(path.join(directory, file))).join('\n')); return '';
    }
    if (binary === 'gpg') {
      assert.equal(options.passphrase, env.SPHERIER_BACKUP_PASSPHRASE);
      assert(args.includes('--passphrase-fd')); assert(args.includes('3'));
      const output = args[args.indexOf('--output') + 1], input = args.at(-1), bytes = fs.readFileSync(input);
      if (args.includes('--symmetric')) {
        assert(args.includes('AES256'));
        fs.writeFileSync(output, Buffer.from(bytes.map(byte => byte ^ 0x8f)));
      } else fs.writeFileSync(output, cryptoMismatch ? 'ALTERED' : Buffer.from(bytes.map(byte => byte ^ 0x8f)));
      return '';
    }
    if (binary === 'gpgconf') return '';
    throw Error('Unexpected command');
  };
  return { calls, run, lifecycleObserved };
}

function removeMockRetainedWork(fixture) {
  const dump = fixture.calls.find(call => path.basename(call.binary) === 'pg_dump' && call.args.some(arg => arg.startsWith('--file=')));
  const file = dump.args.find(arg => arg.startsWith('--file=')).slice(7);
  assert.equal(fs.readFileSync(file, 'utf8'), 'FIXTURE_DUMP');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
}

(async () => {
  assert.equal(connection(env).client.ssl.rejectUnauthorized, true);
  for (const url of [
    env.SPHERIER_BACKUP_DATABASE_URL.replace(TARGET.projectRef, 'ihhzqxtdtnvnyejtceeo'),
    env.SPHERIER_BACKUP_DATABASE_URL.replace(':5432/', ':6543/'),
    env.SPHERIER_BACKUP_DATABASE_URL + '?sslmode=disable',
    env.SPHERIER_BACKUP_DATABASE_URL.replace('aws-1-eu-west-1.pooler.supabase.com', 'other.example'),
  ]) assert.throws(() => connection({ ...env, SPHERIER_BACKUP_DATABASE_URL: url }));
  assert.notDeepEqual(fingerprint([row]), fingerprint([row.replace('9007199254740993', '9007199254740992')]));
  assert.deepEqual(fingerprint(['b', 'a']), fingerprint(['a', 'b']));
  const reordered = structuredClone(schema); reordered.functions.reverse(); assert(sameSchema(schema, reordered));
  reordered.functions[0].definition += '-- different'; assert(!sameSchema(schema, reordered));
  assert.throws(() => canonicalSchema({}), /invalid_schema_inventory/);
  const defaultCheck = commandsFixture();
  assert.equal((await preflight({ env, run: defaultCheck.run })).ok, true);
  assert(!defaultCheck.calls.some(call => call.binary === 'pg_dump' && !call.args.includes('--version')));
  const remoteCheck = commandsFixture({ remoteDocker: true });
  assert.equal((await preflight({ env, run: remoteCheck.run })).ok, false);
  assert(!remoteCheck.calls.some(call => call.binary === 'docker' && call.args[0] === 'image'));
  const wrong = clientFixture({ wrongIdentity: true });
  await assert.rejects(sourceSnapshot(wrong), /database_identity_mismatch/);
  assert(!wrong.queries.some(sql => sql.includes('pg_export_snapshot')));
  let createdClient = false;
  await assert.rejects(backup({ output: path.join(root, 'plain.dump'), env, createClient: () => { createdClient = true; } }), /encrypted_output_required/);
  assert.equal(createdClient, false);

  const startup = commandsFixture({ dockerLifecycle: ['temporary', 'stopped', 'final'] });
  const startupOutput = path.join(root, 'docker-restarted.tar.gpg');
  assert.equal((await backup({ output: startupOutput, env, run: startup.run, createClient: () => clientFixture() })).ok, true);
  assert.deepEqual(startup.lifecycleObserved, ['temporary', 'stopped', 'final']);
  assert(startup.calls.some(call => call.binary === 'docker' && call.args.includes('pg_restore')));
  assert(startup.calls.some(call => call.binary === 'docker' && call.args[0] === 'rm'));
  const unavailable = commandsFixture({ dockerLifecycle: ['temporary', 'stopped'] });
  const unavailableOutput = path.join(root, 'docker-unavailable.tar.gpg');
  await assert.rejects(backup({ output: unavailableOutput, env, run: unavailable.run, createClient: () => clientFixture() }), /restore_database_unavailable/);
  assert.equal(unavailable.lifecycleObserved.length, 50);
  assert(!unavailable.calls.some(call => call.binary === 'docker' && (call.args.includes('psql') || call.args.includes('pg_restore'))));
  assert(unavailable.calls.some(call => call.binary === 'docker' && call.args[0] === 'rm'));
  assert(!fs.existsSync(unavailableOutput)); assert(!fs.existsSync(unavailableOutput + '.json'));
  const unavailableDump = unavailable.calls.find(call => call.binary === 'pg_dump' && call.args.some(arg => arg.startsWith('--file=')));
  assert(!fs.existsSync(path.dirname(unavailableDump.args.find(arg => arg.startsWith('--file=')).slice(7))));

  const output = path.join(root, 'verified.tar.gpg'), commands = commandsFixture(), client = clientFixture({ extraTable: true });
  const result = await backup({ output, env, run: commands.run, createClient: () => client });
  assert.equal(result.ok, true); assert.equal(result.tables, 8); assert.equal(result.offsiteCopyVerified, false);
  assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  assert(!fs.readFileSync(output).includes(Buffer.from('PRIVATE_FIXTURE')));
  assert(!JSON.stringify(result).includes('PRIVATE_FIXTURE'));
  assert(!JSON.stringify(result).includes('FAKE_'));
  const receipt = JSON.parse(fs.readFileSync(output + '.json'));
  assert.equal(receipt.localBackupVerified, true); assert.equal(receipt.format, 2);
  assert.equal(receipt.schemaVerified, true); assert.equal(receipt.membershipsCaptured, 1);
  assert.match(receipt.payloadSha256, /^[0-9a-f]{64}$/);
  assert(client.queries.every(sql => !/^(insert|update|delete|create|alter|drop)\b/i.test(sql)));
  assert(commands.calls.find(call => call.binary === 'docker' && call.args.includes('pg_restore')).options.stdin.readableEnded);
  const privateWork = path.dirname(commands.calls.find(call => call.binary === 'pg_dump' && call.args.some(arg => arg.startsWith('--file='))).args.find(arg => arg.startsWith('--file=')).slice(7));
  assert.equal(fs.existsSync(privateWork), false);
  await assert.rejects(backup({ output, env }), /output_already_exists/);
  for (const [name, fixture, code] of [
    ['restore', { restoreMismatch: true }, 'restoration_mismatch'],
    ['schema', { schemaMismatch: true }, 'restoration_schema_mismatch'],
    ['encrypt', { cryptoMismatch: true }, 'encryption_roundtrip_mismatch'],
    ['cleanup', { cleanupFails: true }, 'restore_cleanup_failed'],
  ]) {
    const badOutput = path.join(root, name + '.tar.gpg'), failed = commandsFixture(fixture);
    await assert.rejects(backup({ output: badOutput, env, run: failed.run, createClient: () => clientFixture() }), new RegExp(code));
    assert.equal(fs.existsSync(badOutput), false);
    assert(failed.calls.some(call => call.binary === 'docker' && call.args[0] === 'rm'));
    if (fixture.cleanupFails) removeMockRetainedWork(failed);
  }
  const localCommands = commandsFixture(), localOutput = path.join(root, 'local.tar.gpg');
  assert.equal((await preflight({ env: localEnv, backend: 'local', run: localCommands.run })).ok, true);
  assert.equal((await backup({ output: localOutput, env: localEnv, backend: 'local', run: localCommands.run, createClient: () => clientFixture() })).restorationBackend, 'local');
  assert(!localCommands.calls.some(call => call.binary === 'docker'));
  assert(localCommands.calls.some(call => path.basename(call.binary) === 'pg_ctl' && call.args.at(-1) === 'stop'));
  for (const [name, fixture, code] of [
    ['local-tcp', { tcpEnabled: true }, 'restore_isolation_mismatch'],
    ['local-schema', { schemaMismatch: true }, 'restoration_schema_mismatch'],
    ['local-cleanup', { cleanupFails: true }, 'restore_cleanup_failed'],
  ]) {
    const failed = commandsFixture(fixture), output = path.join(root, name + '.tar.gpg');
    await assert.rejects(backup({ output, env: localEnv, backend: 'local', run: failed.run, createClient: () => clientFixture() }), new RegExp(code));
    assert(!fs.existsSync(output));
    assert(failed.calls.some(call => path.basename(call.binary) === 'pg_ctl' && call.args.at(-1) === 'stop'));
    if (fixture.cleanupFails) removeMockRetainedWork(failed);
  }
  await assert.rejects(command(process.execPath, ['-e', 'process.stderr.write("PRIVATE_FIXTURE");process.exit(1)']), error => !String(error).includes('PRIVATE_FIXTURE'));
  await assert.rejects(command(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { timeoutMs: 20 }), /command_timeout/);
  await assert.rejects(command(process.execPath, ['-e', 'process.stdin.resume()'], { stdin: fs.createReadStream(path.join(root, 'absent.dump')) }), /command_input_failed/);
  // Exercise the real cipher when GPG is available, using only invented text
  // and a disposable passphrase. No database or secret manager is contacted.
  let gpgAvailable = false;
  if (process.env.SPHERIER_TEST_REAL_GPG === '1') {
    await command('gpg', ['--version']); gpgAvailable = true;
  }
  if (gpgAvailable) {
    const cryptoHome = path.join(root, 'gnupg-real'), plain = path.join(root, 'fictitious.txt');
    const cipher = path.join(root, 'fictitious.gpg'), restored = path.join(root, 'fictitious-restored.txt');
    fs.mkdirSync(cryptoHome, { mode: 0o700 }); fs.writeFileSync(plain, row, { mode: 0o600 });
    const gpg = ['--no-options', '--homedir', cryptoHome, '--batch', '--yes', '--pinentry-mode', 'loopback', '--no-symkey-cache', '--passphrase-fd', '3'];
    try {
      await command('gpg', [...gpg, '--symmetric', '--cipher-algo', 'AES256', '--s2k-mode', '3', '--s2k-digest-algo', 'SHA256', '--output', cipher, plain], { passphrase: env.SPHERIER_BACKUP_PASSPHRASE });
      await command('gpg', [...gpg, '--decrypt', '--output', restored, cipher], { passphrase: env.SPHERIER_BACKUP_PASSPHRASE });
      assert.deepEqual(fs.readFileSync(restored), fs.readFileSync(plain));
      assert(!fs.readFileSync(cipher).includes(Buffer.from('PRIVATE_FIXTURE')));
      console.log('operations-backup: chiffrement AES-256 et déchiffrement GPG réels sur texte fictif OK');
    } finally { await command('gpgconf', ['--homedir', cryptoHome, '--kill', 'all']).catch(() => {}); }
  } else console.log('operations-backup: contrôle réel GPG disponible avec SPHERIER_TEST_REAL_GPG=1');
  console.log('operations-backup: simulation, isolation, snapshot cohérent, restauration, chiffrement et refus sûrs OK');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true }));
