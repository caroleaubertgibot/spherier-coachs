'use strict';
// Read-only preflight. This command cannot publish, change access or write to Supabase.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { verifyPackage } = require('./verify-package');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const ALLOWED = new Set([
  'snapshot-v2.js', 'server/handlers/snapshot.js', 'public/spherier-answer-save.js',
  'public/spherier-app.js', 'public/spherier-evaluation.css', 'public/spherier-evaluation.js',
  'public/spherier-persistence.js', 'public/spherier-v2.html', 'public/version.txt',
]);
const MEMBER_ENTRY = '<script>if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(new URL(location.href).searchParams.get("c")||""))location.replace("/members-welcome.html");</script>';

function verifyUpdate(plan) {
  assert.equal(plan.format, 'spherier-members-update-v1', 'Plan de publication explicite requis');
  const verified = {};
  for (const role of ['baseline', 'candidate', 'staging']) {
    const expected = plan[role], actual = verifyPackage(expected.directory);
    assert.equal(actual.buildId, expected.buildId, role + ' : version différente');
    assert.equal(actual.manifestSha256, expected.manifestSha256, role + ' : empreinte différente');
    assert.equal(actual.kind, role === 'staging' ? 'staging' : 'members');
    verified[role] = actual;
  }
  const { baseline, candidate, staging } = verified;
  assert.deepEqual(candidate.target, baseline.target, 'La destination et sa configuration doivent rester identiques');
  assert.equal(candidate.target.siteId, plan.siteId);
  assert.equal(candidate.target.projectRef, plan.projectRef);
  assert.notEqual(candidate.target.siteId, staging.target.siteId);
  assert.notEqual(candidate.target.projectRef, staging.target.projectRef);
  const before = read(path.join(baseline.root, 'manifest.json'));
  const after = read(path.join(candidate.root, 'manifest.json'));
  const rehearsal = read(path.join(staging.root, 'manifest.json'));
  assert.deepEqual(Object.keys(before.files).filter(file => !after.files[file]), [], 'Suppression de fichier imprévue');
  const changed = Object.keys(after.files).filter(file => after.files[file] !== before.files[file]);
  assert(changed.length > 1, 'Aucune correction applicative');
  for (const file of changed) {
    assert(ALLOWED.has(file), 'Changement hors de cette correction : ' + file);
    if (file === 'public/version.txt') {
      assert.equal(fs.readFileSync(path.join(candidate.root, file), 'utf8'), 'members-' + candidate.buildId + '\n');
    } else if (file === 'public/spherier-v2.html') {
      const html = fs.readFileSync(path.join(candidate.root, file), 'utf8');
      assert.equal(html.split(MEMBER_ENTRY).length, 2, 'Garde du lien personnel inattendue');
      assert.equal(hash(html.replace(MEMBER_ENTRY, '')), rehearsal.sourceHashes[file], 'HTML différent de la recette');
    } else {
      assert.equal(after.files[file], rehearsal.files[file], 'Code différent de la recette : ' + file);
    }
  }
  const evidence = read(plan.stagingEvidence);
  assert.equal(evidence.buildId, staging.buildId);
  assert.equal(evidence.deployId, plan.staging.deployId);
  assert.equal(evidence.privateAllContexts, true);
  const conservation = evidence.records?.find(row => row.profile === 'partial')?.verification;
  assert(conservation?.oldSnapshotsPreserved > 0 && conservation?.addedAutosaves > 0);
  for (const key of ['answersRestored', 'otherNotesUnchanged', 'noteAppendPreserved', 'prioritiesPracticeJournalTourUnchanged']) {
    assert.equal(conservation[key], true, 'Contrôle de conservation absent : ' + key);
  }
  return { verified, changed, databaseMigrationRequired: false };
}

async function checkLive(plan, api) {
  const local = verifyUpdate(plan);
  const [members, staging] = await Promise.all([
    api.getSite({ siteId: plan.siteId }),
    api.getSite({ siteId: local.verified.staging.target.siteId }),
  ]);
  for (const [site, artifact, deployId] of [
    [members, local.verified.baseline, plan.baseline.deployId],
    [staging, local.verified.staging, plan.staging.deployId],
  ]) {
    assert.equal(site.id, artifact.target.siteId);
    assert.equal(site.account_slug, plan.accountSlug, 'Équipe Netlify différente');
    assert.equal(site.ssl_url, artifact.target.siteUrl, 'Adresse différente');
    assert.equal(site.published_deploy?.id, deployId, 'Déploiement modifié depuis la préparation');
    assert.equal(site.published_deploy?.state, 'ready');
  }
  assert.equal(staging.sso_login, true, 'La recette doit rester privée');
  assert.equal(staging.sso_login_context, 'all');
  assert.equal(Boolean(members.sso_login), false, 'Le site membres doit rester accessible par lien personnel');
  return {
    checkedAt: new Date().toISOString(), mode: 'read-only',
    candidateBuildId: plan.candidate.buildId, candidateManifestSha256: plan.candidate.manifestSha256,
    productionDeployId: members.published_deploy.id, stagingDeployId: staging.published_deploy.id,
    changedFiles: local.changed, databaseMigrationRequired: false,
    productionChanged: false, stagingPrivate: true,
  };
}

if (require.main === module) (async () => {
  const [file, ...extra] = process.argv.slice(2);
  assert(file && !extra.length, 'Utiliser : node scripts/netlify/check-members-update.js <plan.json>');
  const plan = read(file);
  verifyUpdate(plan); // Verify before accessing any remote service.
  assert(process.env.NETLIFY_AUTH_TOKEN, 'Clé Netlify requise dans l’environnement du processus');
  const { NetlifyAPI } = await import('@netlify/api');
  console.log(JSON.stringify(await checkLive(plan, new NetlifyAPI(process.env.NETLIFY_AUTH_TOKEN)), null, 2));
})().catch(error => { console.error('Préparation interrompue : ' + error.message); process.exitCode = 1; });

module.exports = { verifyUpdate, checkLive };
