'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const IMAGE = 'postgres:17-alpine';
const LOCAL_PROGRAMS = ['pg_dump', 'pg_restore', 'initdb', 'pg_ctl', 'postgres', 'psql'];
const error = code => Object.assign(new Error(code), { safeCode: code });
function safeEnvironment(env = process.env) {
  return Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'SYSTEMROOT'].filter(key => env[key]).map(key => [key, env[key]]));
}

function postgresConfig(env, backend) {
  if (!['docker', 'local'].includes(backend)) throw error('invalid_restore_backend');
  const bin = env.SPHERIER_BACKUP_PG_BIN;
  if (bin && !path.isAbsolute(bin)) throw error('postgres_bin_must_be_absolute');
  const binary = name => bin ? path.join(bin, name) : name;
  if (backend === 'local') {
    const share = env.SPHERIER_BACKUP_PG_SHARE;
    if (!bin || !share || !path.isAbsolute(share) || !fs.existsSync(path.join(share, 'postgres.bki'))) throw error('local_postgres_configuration_required');
    return { backend, binary, share };
  }
  return { backend, binary };
}

async function localDocker(run, env) {
  const endpoint = (await run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    { env: safeEnvironment(env), timeoutMs: 10000, maxBytes: 64000 })).trim();
  if (!/^unix:\/\/\//.test(endpoint)) throw error('local_docker_required');
  const dockerRun = (args, options = {}) => run('docker', args, { ...options, env: { ...safeEnvironment(env), DOCKER_HOST: endpoint } });
  const imageId = (await dockerRun(['image', 'inspect', IMAGE, '--format', '{{.Id}}'], { timeoutMs: 10000, maxBytes: 64000 })).trim();
  if (!/^sha256:[0-9a-f]{64}$/.test(imageId)) throw error('restore_image_unavailable');
  return { dockerRun, imageId };
}

async function postgresPreflight({ env, run, backend }) {
  let config;
  try { config = postgresConfig(env, backend); }
  catch { return [{ name: 'postgres_configuration', ok: false }]; }
  const checks = [];
  for (const program of backend === 'local' ? LOCAL_PROGRAMS : ['pg_dump']) {
    try { checks.push({ name: program, ok: /\b17\./.test(await run(config.binary(program), ['--version'],
      { env: safeEnvironment(env), timeoutMs: 10000, maxBytes: 64000 })) }); }
    catch { checks.push({ name: program, ok: false }); }
  }
  if (backend === 'local') checks.push({ name: 'postgres_share', ok: true });
  else {
    try { await localDocker(run, env); checks.push({ name: 'local_docker_postgres_17', ok: true }); }
    catch { checks.push({ name: 'local_docker_postgres_17', ok: false }); }
  }
  return checks;
}

async function createRestorer({ backend, env, run, work }) {
  const config = postgresConfig(env, backend);
  if (backend === 'docker') {
    const { dockerRun, imageId } = await localDocker(run, env);
    const container = 'spherier-backup-verify-' + randomUUID();
    const sql = text => dockerRun(['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], { stdin: text });
    const metadata = { restorationBackend: 'docker', restorationImage: imageId, restorationTcpDisabled: true };
    let attempted = false;
    return {
      metadata,
      async start() {
        attempted = true;
        await dockerRun(['run', '--pull=never', '-d', '--name', container, '--network', 'none', '--memory', '512m',
          '--tmpfs', '/var/lib/postgresql/data:rw', '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', imageId,
          'postgres', '-c', 'listen_addresses=', '-c', 'unix_socket_permissions=0700']);
        // The official entrypoint starts a temporary socket-only server, then
        // stops it and execs the final postgres as PID 1. Both servers have TCP
        // disabled here; a ready socket alone does not distinguish them.
        for (let attempt = 0; ; attempt++) {
          try {
            await dockerRun(['exec', container, 'sh', '-ec',
              'test "$(head -n 1 "$PGDATA/postmaster.pid" 2>/dev/null)" = 1 && exec pg_isready -U postgres -d postgres'], { timeoutMs: 5000 });
            break;
          }
          catch { if (attempt === 49) throw error('restore_database_unavailable'); await new Promise(resolve => setTimeout(resolve, 100)); }
        }
        const version = (await dockerRun(['exec', container, 'postgres', '--version'])).trim();
        if (!/^postgres \(PostgreSQL\) 17\.\d+(?: .*|)$/.test(version)) throw error('postgres_17_required');
        metadata.restorationPostgresVersion = version;
        const state = JSON.parse((await sql("select json_build_object('listen',current_setting('listen_addresses'));")).trim());
        if (state.listen !== '') throw error('restore_isolation_mismatch');
      },
      sql,
      restoreArchive(archive) { return dockerRun(['exec', '-i', container, 'pg_restore', '--exit-on-error', '--no-owner', '--clean', '--if-exists', '-U', 'postgres', '-d', 'postgres'], { stdin: fs.createReadStream(archive) }); },
      async cleanup() { if (attempted) { await dockerRun(['rm', '-f', container]); attempted = false; } },
    };
  }

  const data = path.join(work, 'postgres-data'), socket = path.join(work, 'postgres-socket');
  // pg_ctl parses its -o argument via a shell. Only generated paths enter it.
  if (!path.isAbsolute(work) || !/^[a-zA-Z0-9_./-]+$/.test(work) || Buffer.byteLength(socket) + 18 > 103) throw error('invalid_private_socket_path');
  fs.mkdirSync(socket, { mode: 0o700 });
  const localRun = (program, args, options = {}) => run(config.binary(program), args,
    { ...options, env: { ...safeEnvironment(env), LC_ALL: 'C' } });
  const connectionArgs = ['-h', socket, '-p', '54327', '-U', 'postgres', '-d', 'postgres'];
  let started = false, startAttempted = false;
  const sql = text => localRun('psql', [...connectionArgs, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], { stdin: text });
  const version = (await localRun('postgres', ['--version'], { timeoutMs: 10000, maxBytes: 64000 })).trim();
  if (!/^postgres \(PostgreSQL\) 17\.\d+(?: .*|)$/.test(version)) throw error('postgres_17_required');
  return {
    metadata: { restorationBackend: 'local', restorationPostgresVersion: version, restorationTcpDisabled: true },
    async start() {
      await localRun('initdb', ['-D', data, '--no-locale', '--encoding=UTF8', '--auth-local=trust', '--auth-host=reject', '--username=postgres', '-L', config.share]);
      startAttempted = true;
      await localRun('pg_ctl', ['-D', data, '-l', path.join(work, 'postgres.log'), '-o',
        "-c listen_addresses='' -c unix_socket_directories='" + socket + "' -c unix_socket_permissions=0700 -c log_min_error_statement=panic -c log_error_verbosity=terse -p 54327", '-w', 'start']);
      started = true;
      const state = JSON.parse((await sql("select json_build_object('listen',current_setting('listen_addresses'),'socket',current_setting('unix_socket_directories'),'mode',current_setting('unix_socket_permissions'));")).trim());
      if (state.listen !== '' || state.socket !== socket || !['0700', '700'].includes(state.mode)) throw error('restore_isolation_mismatch');
    },
    sql,
    restoreArchive(archive) { return localRun('pg_restore', [...connectionArgs, '--exit-on-error', '--no-owner', '--clean', '--if-exists', archive]); },
    async cleanup() {
      if (started || (startAttempted && fs.existsSync(path.join(data, 'postmaster.pid')))) {
        await localRun('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); started = false; startAttempted = false;
      }
    },
  };
}

module.exports = { IMAGE, LOCAL_PROGRAMS, safeEnvironment, postgresConfig, postgresPreflight, createRestorer };
