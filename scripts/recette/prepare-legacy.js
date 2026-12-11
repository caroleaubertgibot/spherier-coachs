'use strict';

// Rehearse the assembled lead magnet on a separate Netlify site and database.
// Production handlers and UI come from prepareLegacy. Only the surrounding
// staging gate, reference fixture and disabled integrations differ.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {prepareLegacy} = require('../../members/prepare');
const {createAccounts, validateAccounts} = require('./prepare');
const {validateTarget} = require('./runtime');
const ROOT = path.resolve(__dirname, '../..');
const FORBIDDEN_PROJECTS = ['jhxrshoadponbxevvemz', 'dgudmpcizhoohfazowjy', 'ihhzqxtdtnvnyejtceeo'];
const hash = data => createHash('sha256').update(data).digest('hex');
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";

function prepare({target, accounts = createAccounts(), destination} = {}) {
  validateTarget(target);
  if (target.hosting || FORBIDDEN_PROJECTS.includes(target.projectRef) ||
      !/^https:\/\/spherier-coachs-recette-lead[-a-z0-9]*\.netlify\.app$/.test(target.siteUrl)) {
    throw Error('A separate lead-magnet staging site and database are required');
  }
  validateAccounts(accounts);
  if (accounts.members.length !== 3 || accounts.members.some(m => m.profile === 'personal')) throw Error('Fictional accounts only');
  const built = prepareLegacy({destination, source: {kind: 'legacy', projectRef: target.projectRef,
    environmentId: accounts.environmentId, siteUrl: 'https://spherier-coachs.netlify.app'}});
  const out = built.directory;
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json')));
  const write = (file, bytes) => {
    fs.mkdirSync(path.dirname(path.join(out, file)), {recursive: true});
    fs.writeFileSync(path.join(out, file), bytes);
    manifest.files[file] = hash(bytes);
  };
  const copy = (from, to) => write(to, fs.readFileSync(path.join(ROOT, from)));
  const remove = file => { fs.unlinkSync(path.join(out, file)); delete manifest.files[file]; };
  remove('admin/source-barrier.sql'); // No account migration on this test database.
  const config = {buildId: built.buildId, target, members: accounts.members};
  write('staging-config.json', JSON.stringify(config, null, 2));
  copy('scripts/recette/runtime.js', 'staging-runtime.js');
  copy('scripts/recette/netlify-handler.js', 'staging-netlify-handler.js');
  const reference = JSON.parse(fs.readFileSync(path.join(ROOT, 'design/2026-10-23-couleurs/reference.json')));
  reference.bookingUrl = '/reservation-recette.html';
  write('data/staging-reference.json', JSON.stringify(reference));
  write('referentiel-v2.js', "const ref=require('./data/staging-reference.json');exports.getReferentielV2=async()=>ref;exports.VERSION_REFERENTIEL=ref.version;exports.etatCacheReferentiel=()=>({source:'recette-figee'});\n");
  write('server/handlers/referential.js', fs.readFileSync(path.join(out, 'netlify/functions/referential.js')));
  // Preserve the production note/state/snapshot handlers already assembled.
  for (const name of ['referential', 'state', 'snapshot', 'note', 'member-route', 'access', 'refresh', 'prospect-event']) {
    const handler = ['referential', 'state', 'snapshot', 'note'].includes(name)
      ? `handler:(event,context)=>require('../../server/handlers/${name}').handler(event,context),` : '';
    const route = name === 'member-route'
      ? "getSourceGate:()=>async()=>({statusCode:200,body:JSON.stringify({status:'legacy'})})," : '';
    write(`netlify/functions/${name}.js`, "console.error=()=>process.stderr.write('Spherier staging request failed\\n');\n" +
      `exports.handler=require('../../staging-netlify-handler').createHandler({name:'${name}',config:require('../../staging-config.json'),${handler}${route}});\n`);
  }
  const infoPage = (title, body) => `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title><style>body{max-width:720px;margin:50px auto;padding:24px;font:18px/1.6 system-ui;color:#233328;background:#f4efeb}li{margin:20px 0}a{color:inherit}</style><h1>${title}</h1>${body}</html>`;
  write('public/recette.html', infoPage('Lead magnet : espace de test', '<p>Comptes fictifs uniquement. Emails, Notion et réservations désactivés.</p><ul>' +
    accounts.members.map(m => `<li><a href="/?c=${m.id}">${({new:'Audit vierge',partial:'Audit en cours avec une note',complete:'Audit terminé avec une note'})[m.profile]}</a></li>`).join('') + '</ul>'));
  write('public/reservation-recette.html', infoPage('Réservation désactivée', '<p>Aucun rendez-vous ne sera pris pendant la recette.</p><a href="/recette.html">Revenir aux comptes de test</a>'));
  write('public/robots.txt', 'User-agent: *\nDisallow: /\n');
  write('public/version.txt', 'lead-recette-' + built.buildId + '\n');
  write('.env.example', `SPHERIER_ENVIRONMENT=staging\nSUPABASE_URL=https://${target.projectRef}.supabase.co\nSUPABASE_SECRET_KEY=\nCLUB=coachs\n`);
  let toml = fs.readFileSync(path.join(out, 'netlify.toml'), 'utf8');
  toml = toml.replace(/^  command = .*$/m, '  command = "node verify-artifact.js"')
    .replace('[headers.values]', '[headers.values]\n  X-Robots-Tag = "noindex, nofollow, noarchive"\n  Cache-Control = "no-store"')
    .replace('Referrer-Policy = "strict-origin-when-cross-origin"', 'Referrer-Policy = "no-referrer"');
  write('netlify.toml', toml);
  write('verify-artifact.js', "const fs=require('fs'),path=require('path'),crypto=require('crypto'),m=require('./manifest.json');require('./staging-runtime').validateEnvironment(m.target,process.env,{requireKey:false});for(const [file,sha]of Object.entries(m.files)){if(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,file))).digest('hex')!==sha)throw Error('Paquet modifié');}console.log('Paquet lead magnet de recette vérifié');\n");
  let seed = "begin;\ndo $$ begin if (select count(*) from public.snapshots) <> 0 or (select count(*) from public.notes) <> 0 then raise exception 'staging_fixture_database_not_empty'; end if; end $$;\n";
  const codes = reference.competencies.map(c => c.id);
  for (const member of accounts.members.filter(m => m.profile !== 'new')) {
    const levels = Object.fromEntries(codes.slice(0, member.profile === 'complete' ? 192 : 48).map((id, i) => [id, i % 3 + 1]));
    const blob = {referential_version: reference.version, levels, selections: {current: [], later: []},
      priorites: {themes: {}, dimensions: {}, classement: []}, audit: {passees: [], derniere: null}};
    seed += `insert into public.snapshots(client_id,libelle,blob) values(${quote(member.id)},'Audit fictif de recette',${quote(JSON.stringify(blob))}::jsonb);\n`;
    seed += `insert into public.notes(client_id,code,texte) values(${quote(member.id)},${quote(codes[0])},'Note fictive de recette à compléter.');\n`;
  }
  seed += 'commit;\n';
  write('admin/fixture-accounts.sql', seed);
  delete manifest.source;
  Object.assign(manifest, {kind: 'lead-magnet-staging', target, fictionalDataOnly: true,
    disabledIntegrations: ['emails', 'Notion', 'prospect-tracking', 'booking']});
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return {...built, accounts};
}
if (require.main === module) {
  try { console.log(JSON.stringify(prepare(JSON.parse(fs.readFileSync(process.argv[2]))))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {prepare};
