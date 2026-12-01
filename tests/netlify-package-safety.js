'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { randomUUID } = require('node:crypto');
const { prepareMembers, prepareLegacy } = require('../members/prepare');
const { prepare } = require('../scripts/recette/prepare');
const { verifyPackage } = require('../scripts/netlify/verify-package');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-publish-safety-')));
try {
  const target = { hosting: 'netlify', environment: 'members-production', environmentId: randomUUID(), projectRef: 'b'.repeat(20), sourceProjectRefs: ['a'.repeat(20)], siteId: randomUUID(), siteUrl: 'https://spherier-coachs-membres-tests.netlify.app' };
  const members = prepareMembers({ target, destination: path.join(scratch, 'members') });
  const staging = prepare({ target: { environment: 'staging', projectRef: 'c'.repeat(20), siteId: randomUUID(), siteUrl: 'https://spherier-coachs-recette-tests.netlify.app' }, destination: path.join(scratch, 'staging') });
  const legacy = prepareLegacy({ source: { kind: 'legacy', environmentId: randomUUID(), projectRef: 'a'.repeat(20), siteUrl: 'https://spherier-coachs.netlify.app' }, destination: path.join(scratch, 'legacy') });
  for (const [built, kind] of [[members, 'members'], [staging, 'staging'], [legacy, 'lead-magnet']]) {
    assert.equal(verifyPackage(built.directory).kind, kind);
    const extra = path.join(built.directory, 'public/private-backup.json');
    fs.writeFileSync(extra, '{"note":"not public"}');
    assert.throws(() => verifyPackage(built.directory), /non prévu/); fs.unlinkSync(extra);
    const runtime = path.join(built.directory, 'netlify/functions/state.js');
    const source = fs.readFileSync(runtime);
    fs.appendFileSync(runtime, '\n// modified after review\n');
    assert.throws(() => verifyPackage(built.directory), /modifié/); fs.writeFileSync(runtime, source);
    const link = path.join(built.directory, 'public/private-link');
    fs.symlinkSync(path.join(built.directory, 'manifest.json'), link);
    assert.throws(() => verifyPackage(built.directory), /symbolique/); fs.unlinkSync(link);
    assert.equal(verifyPackage(built.directory).buildId, built.buildId);
  }
  console.log('Publication Netlify : trois paquets vérifiés, fichiers modifiés ou imprévus et liens vers des fichiers privés refusés : OK');
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
