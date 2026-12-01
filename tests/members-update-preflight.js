'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { prepareMembers } = require('../members/prepare');
const { prepare } = require('../scripts/recette/prepare');
const { verifyPackage } = require('../scripts/netlify/verify-package');
const { verifyUpdate, checkLive } = require('../scripts/netlify/check-members-update');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-update-preflight-')));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = p => JSON.parse(fs.readFileSync(p));
const write = (p, v) => fs.writeFileSync(p, JSON.stringify(v));
const copy = v => JSON.parse(JSON.stringify(v));
function reviseArtifact(directory, file, change) {
  const location = path.join(directory, file), manifestFile = path.join(directory, 'manifest.json');
  const manifest = read(manifestFile);
  if (change === null) { fs.unlinkSync(location); delete manifest.files[file]; }
  else { fs.appendFileSync(location, change); manifest.files[file] = hash(fs.readFileSync(location)); }
  write(manifestFile, manifest);
}
(async () => {
  try {
    const target = { hosting: 'netlify', environment: 'members-production', environmentId: randomUUID(), projectRef: 'b'.repeat(20), sourceProjectRefs: ['a'.repeat(20)], siteId: randomUUID(), siteUrl: 'https://spherier-coachs-membres-tests.netlify.app' };
    const baseline = prepareMembers({ target, destination: path.join(scratch, 'baseline') });
    const candidate = prepareMembers({ target, destination: path.join(scratch, 'candidate') });
    const staging = prepare({ target: { environment: 'staging', projectRef: 'c'.repeat(20), siteId: randomUUID(), siteUrl: 'https://spherier-coachs-recette-tests.netlify.app' }, destination: path.join(scratch, 'staging') });
    reviseArtifact(baseline.directory, 'public/spherier-answer-save.js', null);
    reviseArtifact(baseline.directory, 'public/spherier-v2.html', '\n<!-- Previous application -->');
    const bound = (built, deployId) => ({ ...built, deployId, manifestSha256: verifyPackage(built.directory).manifestSha256 });
    const plan = { format: 'spherier-members-update-v1', accountSlug: 'test-team', siteId: target.siteId, projectRef: target.projectRef,
      baseline: bound(baseline, 'previous-deploy'), candidate: bound(candidate), staging: bound(staging, 'tested-deploy'), stagingEvidence: path.join(scratch, 'evidence.json') };
    const evidence = { buildId: staging.buildId, deployId: plan.staging.deployId, privateAllContexts: true,
      records: [{ profile: 'partial', verification: { oldSnapshotsPreserved: 9, addedAutosaves: 3, answersRestored: true, otherNotesUnchanged: true, noteAppendPreserved: true, prioritiesPracticeJournalTourUnchanged: true } }] };
    write(plan.stagingEvidence, evidence);
    const stageTarget = verifyPackage(staging.directory).target;
    const sites = [
      { id: target.siteId, account_slug: plan.accountSlug, ssl_url: target.siteUrl, sso_login: false, published_deploy: { id: plan.baseline.deployId, state: 'ready' } },
      { id: stageTarget.siteId, account_slug: plan.accountSlug, ssl_url: stageTarget.siteUrl, sso_login: true, sso_login_context: 'all', published_deploy: { id: plan.staging.deployId, state: 'ready' } },
    ];
    let calls = 0;
    const api = { getSite: async ({ siteId }) => { calls++; return sites.find(s => s.id === siteId); } };
    assert.deepEqual(verifyUpdate(plan).changed.sort(), ['public/spherier-answer-save.js', 'public/spherier-v2.html', 'public/version.txt']);
    assert.equal((await checkLive(plan, api)).productionChanged, false);
    assert.equal(calls, 2);
    const wrongHash = copy(plan); wrongHash.candidate.manifestSha256 = '0'.repeat(64);
    await assert.rejects(checkLive(wrongHash, api), /empreinte/); assert.equal(calls, 2, 'Fail before API access');
    const wrongTarget = copy(plan); wrongTarget.projectRef = stageTarget.projectRef;
    assert.throws(() => verifyUpdate(wrongTarget));
    for (const [index, field, value, pattern] of [
      [0, 'published_deploy', { id: 'newer-deploy', state: 'ready' }, /Déploiement modifié/],
      [0, 'account_slug', 'different-team', /Équipe/],
      [0, 'sso_login', true, /lien personnel/],
      [1, 'sso_login', false, /privée/],
    ]) {
      const previous = sites[index][field]; sites[index][field] = value;
      await assert.rejects(checkLive(plan, api), pattern); sites[index][field] = previous;
    }
    const absent = copy(evidence); absent.records[0].verification.noteAppendPreserved = false;
    write(plan.stagingEvidence, absent); assert.throws(() => verifyUpdate(plan), /conservation/); write(plan.stagingEvidence, evidence);
    const altered = prepareMembers({ target, destination: path.join(scratch, 'altered') });
    reviseArtifact(altered.directory, 'public/spherier-answer-save.js', '\n// Different untested code');
    assert.throws(() => verifyUpdate({ ...plan, candidate: bound(altered) }), /Code différent de la recette/);
    const sql = prepareMembers({ target, destination: path.join(scratch, 'sql') });
    reviseArtifact(sql.directory, 'admin/initialize-empty-members.sql', '\n-- Additional database change');
    assert.throws(() => verifyUpdate({ ...plan, candidate: bound(sql) }), /hors de cette correction/);
    console.log('Préparation membres : paquet testé, HTML source, destination, historique, accès et déploiement courant contrôlés ; aucun appel de publication : OK');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
