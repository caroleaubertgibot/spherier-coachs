'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parse } = require('smol-toml');

const root = path.resolve(__dirname, '..');
const command = parse(fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8')).build.command;
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-source-build-'));
try {
  fs.mkdirSync(path.join(fixture, 'scripts/netlify'), { recursive: true });
  fs.mkdirSync(path.join(fixture, 'public'));
  fs.copyFileSync(path.join(root, 'scripts/netlify/refuse-source-deploy.js'), path.join(fixture, 'scripts/netlify/refuse-source-deploy.js'));
  fs.writeFileSync(path.join(fixture, 'public/version.txt'), 'existing-version\n');
  for (const environment of ['members-production', 'staging', 'production', '']) {
    const result = spawnSync(command, {
      shell: true, cwd: fixture, encoding: 'utf8', timeout: 10000,
      env: { ...process.env, NETLIFY: 'true', CONTEXT: 'production', COMMIT_REF: 'test-commit',
        SPHERIER_ENVIRONMENT: environment, SUPABASE_SECRET_KEY: 'test-secret-must-not-be-printed' },
    });
    assert.equal(result.status, 1, 'Une construction directe des sources doit échouer, quelle que soit sa destination déclarée');
    assert.match(result.stderr, /Publication directe des sources du Sphérier refusée/);
    assert.match(result.stderr, /prepare:members/);
    assert(!result.stdout.includes('test-secret') && !result.stderr.includes('test-secret'));
    assert.equal(fs.readFileSync(path.join(fixture, 'public/version.txt'), 'utf8'), 'existing-version\n');
  }
  console.log('netlify-source-build: construction directe refusée, environnement sans effet, aucun fichier modifié ni secret affiché OK');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
