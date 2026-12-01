'use strict';

// No network request is made by the default `check` command. Only `run` reads
// production. It never writes to the database or uploads an archive anywhere.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { Client } = require('pg');
const { IMAGE, safeEnvironment, postgresConfig, postgresPreflight, createRestorer } = require('./postgres-restore');
const { SCHEMA_SQL, canonicalSchema, sameSchema } = require('./postgres-schema');

const TARGET = Object.freeze({ projectRef: 'dgudmpcizhoohfazowjy', environmentId: 'f00f3146-5ede-4053-866c-bd7b0923ad71' });
const SCHEMAS = ['public', 'spherier_members'];
const REQUIRED_TABLES = ['public.snapshots', 'public.notes', 'public.journal_entries', 'public.tour_completions', 'public.member_access', 'spherier_members.identity', 'spherier_members.imports'];
const ROLES_SQL = "select rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls from pg_roles where rolname not like 'pg_%' order by rolname";
const GRANTS_SQL = "select * from information_schema.role_table_grants where table_schema in ('public','spherier_members') order by table_schema,table_name,grantee,privilege_type";
const MEMBERSHIPS_SQL = 'select r.rolname as role_name,u.rolname as member_name,m.admin_option,m.inherit_option,m.set_option from pg_auth_members m join pg_roles r on r.oid=m.roleid join pg_roles u on u.oid=m.member order by r.rolname,u.rolname';
const TABLES_SQL = "select n.nspname as schema,c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','spherier_members') and c.relkind in ('r','p','m') and not c.relispartition order by n.nspname,c.relname";
const error = code => Object.assign(new Error(code), { safeCode: code });
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const qualified = table => quote(table.schema) + '.' + quote(table.name);
const tableKey = table => table.schema + '.' + table.name;

// stderr is deliberately discarded: pg_dump and PostgreSQL errors can contain
// member text, SQL, links or credentials. Only the phase and a fixed code escape.
function command(binary, args, { env = safeEnvironment(), stdin, passphrase, timeoutMs = 120000, maxBytes = 100 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let child, timer, chunks = [], length = 0, finished = false;
    const finish = (err, output) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      err ? reject(err) : resolve(output);
    };
    // Only GPG needs descriptor 3. A daemon launched by pg_ctl can inherit an
    // unused pipe and keep Node's close event pending after pg_ctl has exited.
    try { child = spawn(binary, args, { env, stdio: ['pipe', 'pipe', 'pipe', passphrase == null ? 'ignore' : 'pipe'] }); }
    catch { finish(error('command_unavailable')); return; }
    child.on('error', () => finish(error('command_unavailable')));
    child.stdout.on('data', chunk => {
      length += chunk.length;
      if (length > maxBytes) { child.kill('SIGKILL'); finish(error('command_output_limit')); }
      else chunks.push(chunk);
    });
    child.stderr.resume();
    for (const stream of [child.stdin, child.stdio[3]].filter(Boolean)) stream.on('error', () => {});
    if (stdin && typeof stdin.pipe === 'function') {
      stdin.on('error', () => { child.kill('SIGKILL'); finish(error('command_input_failed')); });
      stdin.pipe(child.stdin);
    } else child.stdin.end(stdin);
    if (passphrase != null) child.stdio[3].end(passphrase + '\n');
    child.on('close', code => finish(code === 0 ? null : error('command_failed'), Buffer.concat(chunks).toString('utf8')));
    timer = setTimeout(() => { child.kill('SIGKILL'); finish(error('command_timeout')); }, timeoutMs);
  });
}

function connection(env) {
  let url;
  try { url = new URL(env.SPHERIER_BACKUP_DATABASE_URL || ''); } catch { throw error('database_configuration_missing'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash || [...url.searchParams].length ||
    (url.port && url.port !== '5432') || url.pathname !== '/postgres') throw error('database_configuration_invalid');
  const direct = url.hostname === 'db.' + TARGET.projectRef + '.supabase.co';
  const pooler = url.hostname === 'aws-1-eu-west-1.pooler.supabase.com';
  let username, password;
  try { username = decodeURIComponent(url.username); password = decodeURIComponent(url.password); } catch { throw error('database_configuration_invalid'); }
  if (!(direct && username === 'postgres') && !(pooler && username === 'postgres.' + TARGET.projectRef)) throw error('wrong_database_destination');
  if (!password || /[\r\n\0]/.test(password)) throw error('database_password_invalid');
  const caFile = env.SPHERIER_BACKUP_CA_FILE;
  if (!caFile || !path.isAbsolute(caFile) || !fs.statSync(caFile).isFile()) throw error('database_ca_missing');
  const ca = fs.readFileSync(caFile, 'utf8');
  if (!ca.includes('-----BEGIN CERTIFICATE-----')) throw error('database_ca_invalid');
  return {
    client: { host: url.hostname, port: 5432, database: 'postgres', user: username, password,
      ssl: { rejectUnauthorized: true, ca }, connectionTimeoutMillis: 15000, statement_timeout: 60000,
      application_name: 'spherier-backup-read-only', options: '-c default_transaction_read_only=on' },
    dumpEnv: { ...safeEnvironment(env), PGHOST: url.hostname, PGPORT: '5432', PGDATABASE: 'postgres', PGUSER: username,
      PGPASSWORD: password, PGSSLMODE: 'verify-full', PGSSLROOTCERT: caFile, PGCONNECT_TIMEOUT: '15',
      PGOPTIONS: '-c statement_timeout=60000 -c default_transaction_read_only=on -c timezone=UTC' },
  };
}

function validateOutput(output) {
  if (!output || !path.isAbsolute(output) || !output.endsWith('.tar.gpg')) throw error('encrypted_output_required');
  if (fs.existsSync(output) || fs.existsSync(output + '.json')) throw error('output_already_exists');
  const directory = path.dirname(output), stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 || fs.realpathSync(directory) !== directory) throw error('private_output_directory_required');
  return output;
}

async function preflight({ env = process.env, run = command, backend = 'docker' } = {}) {
  const checks = await postgresPreflight({ env, run, backend });
  for (const [binary, args, valid] of [
    ['gpg', ['--version'], text => /GnuPG/.test(text)],
    ['gpgconf', ['--version'], text => /GnuPG/.test(text)],
    ['tar', ['--version'], text => /tar/i.test(text)],
  ]) {
    try {
      const validResult = valid(await run(binary, args, { env: safeEnvironment(env), timeoutMs: 10000, maxBytes: 64000 }));
      checks.push({ name: binary, ok: validResult });
    } catch { checks.push({ name: binary, ok: false }); }
  }
  try { connection(env); checks.push({ name: 'database_configuration', ok: true }); }
  catch { checks.push({ name: 'database_configuration', ok: false }); }
  checks.push({ name: 'encryption_passphrase', ok: typeof env.SPHERIER_BACKUP_PASSPHRASE === 'string' &&
    env.SPHERIER_BACKUP_PASSPHRASE.length >= 16 && !/[\r\n\0]/.test(env.SPHERIER_BACKUP_PASSPHRASE) });
  return { mode: 'check', restorationBackend: backend, connectsToDatabase: false, createsBackup: false, ok: checks.every(item => item.ok), checks };
}

function fingerprint(rows) {
  if (!Array.isArray(rows) || rows.some(row => typeof row !== 'string')) throw error('invalid_fingerprint_input');
  const hash = createHash('sha256');
  for (const row of [...rows].sort()) hash.update(row).update('\n');
  return { count: rows.length, sha256: hash.digest('hex') };
}

async function sourceSnapshot(client) {
  await client.query('begin isolation level repeatable read read only');
  await client.query("set local time zone 'UTC'");
  await client.query('set local search_path = pg_catalog, public');
  const identities = (await client.query('select environment_id::text,project_ref from spherier_members.identity where singleton')).rows;
  if (identities.length !== 1 || identities[0].environment_id !== TARGET.environmentId || identities[0].project_ref !== TARGET.projectRef) throw error('database_identity_mismatch');
  const state = (await client.query("select current_setting('server_version_num') as version, current_setting('transaction_read_only') as readonly, to_regclass('spherier_recette.identity') as staging, to_regclass('spherier_handoff.identity') as source")).rows[0];
  if (!state || Math.floor(Number(state.version) / 10000) !== 17 || state.readonly !== 'on' || state.staging || state.source) throw error('database_identity_mismatch');
  const snapshot = (await client.query('select pg_export_snapshot() as snapshot')).rows[0]?.snapshot;
  if (typeof snapshot !== 'string' || !/^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$/.test(snapshot)) throw error('snapshot_unavailable');
  const tables = (await client.query(TABLES_SQL)).rows;
  if (tables.some(table => !SCHEMAS.includes(table.schema) || typeof table.name !== 'string') ||
    REQUIRED_TABLES.some(name => !tables.some(table => tableKey(table) === name))) throw error('database_tables_missing');
  const schema = canonicalSchema((await client.query(SCHEMA_SQL)).rows[0]?.inventory);
  if (schema.tables.some(table => table.relkind === 'f')) throw error('foreign_tables_not_supported');
  const fingerprints = {};
  for (const table of tables) {
    const rows = (await client.query(`select to_jsonb(t)::text as row from ${qualified(table)} t`)).rows;
    fingerprints[tableKey(table)] = fingerprint(rows.map(item => item.row));
  }
  const rights = { roles: (await client.query(ROLES_SQL)).rows, tableGrants: (await client.query(GRANTS_SQL)).rows,
    memberships: (await client.query(MEMBERSHIPS_SQL)).rows };
  return { snapshot, tables, fingerprints, rights, schema };
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function privateJson(file, value) { await fsp.writeFile(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' }); }

async function restore({ restorer, archive, source }) {
  const sql = text => restorer.sql(text);
  // Restore privileges with inert roles. Never recreate source passwords,
  // superusers or login capabilities inside the verification container.
  for (const role of source.rights.roles) {
    if (typeof role.rolname !== 'string') throw error('invalid_role_inventory');
    if (role.rolname !== 'postgres') await sql('create role ' + quote(role.rolname) + ';');
  }
  await restorer.restoreArchive(archive);
  for (const table of source.tables) {
    const text = await sql(`set time zone 'UTC'; select to_jsonb(t)::text from ${qualified(table)} t;`);
    const rows = text === '' ? [] : text.replace(/\n$/, '').split('\n');
    if (JSON.stringify(fingerprint(rows)) !== JSON.stringify(source.fingerprints[tableKey(table)])) throw error('restoration_mismatch');
  }
  const restoredSchema = JSON.parse((await sql("set time zone 'UTC'; set search_path = pg_catalog, public; " + SCHEMA_SQL + ';')).trim());
  if (!sameSchema(source.schema, restoredSchema)) throw error('restoration_schema_mismatch');
}

async function backup({ output, env = process.env, run = command, createClient = config => new Client(config), check = preflight, backend = 'docker' } = {}) {
  validateOutput(output);
  if (!(await check({ env, run, backend })).ok) throw error('preflight_failed');
  const config = connection(env), pg = postgresConfig(env, backend);
  // macOS' default per-user temp path can exceed the Unix socket path limit
  // once GnuPG adds S.gpg-agent. A short private directory avoids that failure.
  const tempRoot = process.platform === 'darwin' ? '/private/tmp' : os.tmpdir();
  const work = await fsp.mkdtemp(path.join(tempRoot, 'spherier-backup-'));
  await fsp.chmod(work, 0o700);
  const archive = path.join(work, 'application.dump'), schemaFile = path.join(work, 'schema.sql'), tar = path.join(work, 'application.tar');
  const encrypted = path.join(work, 'application.tar.gpg'), decrypted = path.join(work, 'verified.tar');
  const gpgHome = path.join(work, 'gnupg');
  await fsp.mkdir(gpgHome, { mode: 0o700 });
  const client = createClient(config.client);
  let phase = 'connect', restorer, clientClosed = false, published = false;
  try {
    await client.connect(); phase = 'snapshot';
    const source = await sourceSnapshot(client);
    phase = 'dump';
    for (const [file, format] of [[archive, '--format=custom'], [schemaFile, '--schema-only']]) {
      const handle = await fsp.open(file, 'wx', 0o600); await handle.close();
      await run(pg.binary('pg_dump'), [format, '--no-owner', '--snapshot=' + source.snapshot,
        '--schema=public', '--schema=spherier_members', '--file=' + file], { env: config.dumpEnv });
    }
    await client.query('rollback'); await client.end(); clientClosed = true;
    const dumpSha256 = await sha256(archive);
    phase = 'restore';
    restorer = await createRestorer({ backend, env, run, work });
    await restorer.start();
    await restore({ restorer, archive, source });
    await restorer.cleanup();
    const restoration = { format: 2, projectRef: TARGET.projectRef, environmentId: TARGET.environmentId,
      createdAt: new Date().toISOString(), restoredAt: new Date().toISOString(), dumpSha256,
      ...restorer.metadata, fingerprints: source.fingerprints, databaseModified: false,
      schemaVerified: true, schemaFingerprint: createHash('sha256').update(JSON.stringify(source.schema)).digest('hex'), schemaSqlSha256: await sha256(schemaFile),
      rolesCaptured: source.rights.roles.length, grantsCaptured: source.rights.tableGrants.length, membershipsCaptured: source.rights.memberships.length };
    await privateJson(path.join(work, 'rights.json'), source.rights);
    await privateJson(path.join(work, 'schema-inventory.json'), source.schema);
    await privateJson(path.join(work, 'restoration.json'), restoration);
    phase = 'encrypt';
    await run('tar', ['-cf', tar, '-C', work, 'application.dump', 'schema.sql', 'schema-inventory.json', 'rights.json', 'restoration.json']);
    const payloadSha256 = await sha256(tar);
    const gpg = ['--no-options', '--homedir', gpgHome, '--batch', '--yes', '--pinentry-mode', 'loopback', '--no-symkey-cache', '--passphrase-fd', '3'];
    await run('gpg', [...gpg, '--symmetric', '--cipher-algo', 'AES256', '--s2k-mode', '3', '--s2k-digest-algo', 'SHA256', '--output', encrypted, tar], { passphrase: env.SPHERIER_BACKUP_PASSPHRASE });
    phase = 'decrypt_verify';
    await run('gpg', [...gpg, '--decrypt', '--output', decrypted, encrypted], { passphrase: env.SPHERIER_BACKUP_PASSPHRASE });
    if (payloadSha256 !== await sha256(decrypted)) throw error('encryption_roundtrip_mismatch');
    phase = 'publish_local';
    const encryptedSha256 = await sha256(encrypted);
    await fsp.copyFile(encrypted, output, fs.constants.COPYFILE_EXCL); published = true;
    await fsp.chmod(output, 0o600);
    if (await sha256(output) !== encryptedSha256) throw error('encrypted_copy_mismatch');
    const outputHandle = await fsp.open(output, 'r+');
    try { await outputHandle.sync(); } finally { await outputHandle.close(); }
    await privateJson(output + '.json', { ...restoration, encryptedSha256, payloadSha256, cipher: 'GPG-AES256',
      localBackupVerified: true, offsiteCopyVerified: false });
    return { ok: true, mode: 'run', localBackupVerified: true, restorationVerified: true,
      encryptionRoundTripVerified: true, databaseModified: false, offsiteCopyVerified: false,
      tables: source.tables.length, schemaVerified: true, restorationBackend: backend, encryptedSha256, payloadSha256 };
  } catch (cause) {
    if (published) { await fsp.rm(output, { force: true }).catch(() => {}); await fsp.rm(output + '.json', { force: true }).catch(() => {}); }
    throw Object.assign(error(cause.safeCode || 'backup_failed'), { phase });
  } finally {
    let cleanupFailed = false;
    if (!clientClosed) { await client.query('rollback').catch(() => {}); await client.end().catch(() => {}); }
    if (restorer) await restorer.cleanup().catch(() => { cleanupFailed = true; });
    await run('gpgconf', ['--homedir', gpgHome, '--kill', 'all'], { timeoutMs: 5000 }).catch(() => {});
    // Keep an isolated live cluster's private directory if stopping it fails.
    // Deleting files underneath a running PostgreSQL would make cleanup harder.
    if (!cleanupFailed) await fsp.rm(work, { recursive: true, force: true });
    if (cleanupFailed) throw Object.assign(error('restore_cleanup_failed'), { phase: 'cleanup' });
  }
}

async function main(args = process.argv.slice(2)) {
  const commandName = args[0] || 'check';
  if (!['check', 'run'].includes(commandName)) throw error('invalid_arguments');
  const options = {};
  for (let i = 1; i < args.length; i += 2) {
    if (!['--restore-backend', '--output'].includes(args[i]) || !args[i + 1] || options[args[i]]) throw error('invalid_arguments');
    options[args[i]] = args[i + 1];
  }
  const backend = options['--restore-backend'] || 'docker';
  if (!['local', 'docker'].includes(backend)) throw error('invalid_restore_backend');
  if (commandName === 'check') {
    if (options['--output']) throw error('invalid_arguments');
    const result = await preflight({ backend }); process.stdout.write(JSON.stringify(result) + '\n'); process.exitCode = result.ok ? 0 : 2; return;
  }
  if (!options['--output']) throw error('invalid_arguments');
  process.stdout.write(JSON.stringify(await backup({ output: options['--output'], backend })) + '\n');
}
if (require.main === module) main().catch(cause => {
  process.stderr.write(JSON.stringify({ ok: false, phase: cause.phase || 'configuration', code: cause.safeCode || 'backup_failed' }) + '\n');
  process.exitCode = 1;
});

module.exports = { TARGET, IMAGE, REQUIRED_TABLES, command, connection, validateOutput, preflight, fingerprint, sourceSnapshot, restore, backup };
