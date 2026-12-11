'use strict';

// Builds a separate, fail-closed artifact. Never deploys or connects to a database.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { validateTarget } = require('./runtime');
const { markersFirstPerson } = require('../../markers-first-person');
const { destinationConstraint, browserDestinations } = require('../../members/handoff-destinations');
const ROOT = path.resolve(__dirname, '../..');
const BASELINE = 'a335e91e5db5dfdab2f0620aa4aed9ef6849997a';
const API = ['referential', 'state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour'];
const MODULES = ['supabase-client.js', 'snapshot-v2.js', 'notes-v3.js', 'ouverture-v2.js', 'club.config.js', 'limiteur.js', 'legacy-write.js', 'journal.js', 'timeline.js', 'bilan-progress.js'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sqlString = value => "'" + String(value).replaceAll("'", "''") + "'";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function createAccounts({ personalId = null } = {}) {
  return {
    environmentId: randomUUID(),
    members: [
      { id: randomUUID(), label: 'Découverte : audit vierge', profile: 'new' },
      { id: randomUUID(), label: 'Audit en cours : réponses et note existantes', profile: 'partial' },
      { id: randomUUID(), label: 'Audit terminé : trois priorités et une réserve', profile: 'complete' },
      ...(personalId ? [{ id: personalId, label: 'Compte personnel privé', profile: 'personal' }] : []),
    ],
  };
}

function validateAccounts(accounts) {
  const profiles = ['new', 'partial', 'complete', 'personal'];
  if (!accounts || !UUID.test(accounts.environmentId || '') || !Array.isArray(accounts.members) ||
      accounts.members.length < 3 || accounts.members.length > 4 ||
      accounts.members.some(m => !UUID.test(m.id || '') || !profiles.includes(m.profile)) ||
      new Set(accounts.members.map(m => m.id)).size !== accounts.members.length ||
      new Set(accounts.members.map(m => m.profile)).size !== accounts.members.length ||
      !profiles.slice(0, 3).every(p => accounts.members.some(m => m.profile === p))) {
    throw Error('Registre de comptes invalide. Conserver les identifiants de la recette existante.');
  }
}

function prepare({ destination, target = null, accounts = null, handoff = null } = {}) {
  if (target) validateTarget(target);
  accounts ||= createAccounts();
  validateAccounts(accounts);
  const buildId = randomUUID();
  const out = path.resolve(destination || path.join(ROOT, '.local/recette', buildId));
  if (fs.existsSync(out)) throw Error('Le dossier de sortie existe déjà. Chaque recette doit avoir son propre dossier.');
  const sourceHashes = {};
  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    fs.writeFileSync(path.join(out, file), contents);
  };
  const copy = (file, to = file) => {
    const contents = fs.readFileSync(path.join(ROOT, file));
    sourceHashes[file] = hash(contents);
    write(to, contents);
  };
  const { members, environmentId } = accounts;
  const examples = members.filter(m => m.profile !== 'personal');
  const config = { buildId, environmentId, target, members };
  if(handoff){
    if(!target||handoff.kind!=='staging'||handoff.environmentId!==environmentId||handoff.projectRef!==target.projectRef)throw Error('Orientation de recette incompatible');
    write('public/member-targets.js',browserDestinations(handoff));
    write('handoff-config.json',JSON.stringify(handoff,null,2));
    copy('members/runtime.js','members-runtime.js');
    copy('members/browser/drafts.js','public/member-drafts.js');
    copy('members/browser/source-entry.js','public/member-source-entry.js');
    write('public/member-transition.html','<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ton espace membre</title><script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head><body><p>Vérification de ton espace…</p><script>SpherierSourceReady.then(()=>location.reload());</script></body></html>');
    const sourceSql=fs.readFileSync(path.join(ROOT,'members/sql/source.sql'),'utf8').replace(/^begin;$/im,()=>`begin;\ndo $$ begin if not exists(select 1 from spherier_recette.identity where build_id=${sqlString(environmentId)}::uuid) then raise exception 'Mauvaise base de recette'; end if; end $$;`).replace(/^commit;$/im,'');
    write('admin/03-source-handoff.sql',sourceSql+`\ninsert into spherier_handoff.identity(environment_id,project_ref,kind) values(${sqlString(environmentId)},${sqlString(target.projectRef)},'staging') on conflict(singleton) do nothing;\ndo $$ begin if not exists(select 1 from spherier_handoff.identity where environment_id=${sqlString(environmentId)}::uuid and project_ref=${sqlString(target.projectRef)} and kind='staging') then raise exception 'Identité source incompatible'; end if; end $$;\n${destinationConstraint(handoff)}commit;\n`);
  }
  write('staging-config.json', JSON.stringify(config, null, 2) + '\n');
  copy('scripts/recette/runtime.js', 'staging-runtime.js');
  copy('scripts/recette/netlify-handler.js', 'staging-netlify-handler.js');
  for (const file of MODULES) copy(file);
  copy('markers-first-person.js');
  copy('data/markers-first-person.json');
  for (const name of [...API, 'access', 'prospect-event', 'refresh', ...(handoff ? ['member-route'] : [])]) {
    if (API.includes(name)) copy(`netlify/functions/${name}.js`, `server/handlers/${name}.js`);
    const handler = API.includes(name) ? `handler:require('../../server/handlers/${name}.js').handler,` : '';
    const sourceGate = handoff ? `getSourceGate:()=>require('../../members-runtime').createSourceGate({config:require('../../handoff-config.json'),client:require('../../supabase-client').creerClientServeur()}),` : '';
    write(`netlify/functions/${name}.js`, `const {createHandler}=require('../../staging-netlify-handler');\nconst config=require('../../staging-config.json');\nexports.handler=createHandler({name:'${name}',config,${handler}${sourceGate}});\n`);
  }
  const refSource = 'design/2026-10-23-couleurs/reference.json';
  const refBytes = fs.readFileSync(path.join(ROOT, refSource));
  sourceHashes[refSource] = hash(refBytes);
  const ref = JSON.parse(refBytes);
  if (ref.competencies.length !== 192 || ref.themes.length !== 33) throw Error('Référentiel de recette à revoir.');
  ref.competencies.forEach(c => { c.markers = markersFirstPerson(c.id, c.markers); });
  ref.bookingUrl = '/reservation-recette.html';
  write('data/staging-reference.json', JSON.stringify(ref) + '\n');
  write('referentiel-v2.js', `// Public reference frozen for this isolated rehearsal; no Notion credentials.\nconst ref=require('./data/staging-reference.json');\nmodule.exports={getReferentielV2:async()=>ref,etatCacheReferentiel:()=>({source:'recette-figee'}),viderCacheReferentiel:()=>{},VERSION_REFERENTIEL:ref.version};\n`);

  for (const file of fs.readdirSync(path.join(ROOT, 'public'))) {
    if (!/\.(html|css|js)$/.test(file)) continue;
    copy(`public/${file}`);
    if (file.endsWith('.html')) {
      const html = fs.readFileSync(path.join(out, 'public', file), 'utf8');
      write(`public/${file}`, html.replace('</head>', '<meta name="robots" content="noindex,nofollow,noarchive"><link rel="stylesheet" href="/recette.css"></head>')
        .replace(/(<body\b[^>]*>)/i, '$1<aside class="recette-banner" aria-label="Environnement de test">Version de test · sauvegardes dans une base séparée</aside>'));
    }
  }
  if (handoff && target.hosting !== 'cloudron') {
    // Static Netlify pages cannot choose an entry page on the server as the
    // Cloudron adapter does. Wait for the same route check before booting the UI.
    for (const file of ['spherier-v2.html', 'suivi.html']) {
      const location = path.join(out, 'public', file);
      let html = fs.readFileSync(location, 'utf8');
      html = html.replace('</head>', '<script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head>');
      if (file === 'spherier-v2.html') {
        const boot = '  initialiserProgression();\n  demarrer();';
        if (html.split(boot).length !== 2) throw Error('Démarrage du Sphérier à vérifier avant orientation');
        html = html.replace(boot, `window.SpherierSourceReady.then(()=>{\n${boot}\n});`);
      }
      write('public/' + file, html);
    }
    const followup = fs.readFileSync(path.join(out, 'public/spherier-followup.js'), 'utf8');
    write('public/spherier-followup.js', `window.SpherierSourceReady.then(()=>{\n${followup}\n});\n`);
  }
  write('public/recette.css', '.recette-banner{position:relative;z-index:10000;padding:10px 16px;background:#fff1c2;color:#332900;font:600 14px/1.4 system-ui;text-align:center}.recette-banner a{color:inherit;text-decoration:underline}@media print{.recette-banner{display:none}}\n');
  const page = (title, content) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>${title}</title><style>body{max-width:680px;margin:60px auto;padding:0 24px;font:18px/1.6 system-ui;color:#183848;background:#f6f5ef}a{color:#164f68}li{margin:20px 0}</style></head><body><h1>${title}</h1>${content}</body></html>`;
  write('public/recette.html', page('Sphérier : espace de test', `<p>Ces trois comptes sont fictifs. N’y saisis aucune information personnelle.</p><ul>${examples.map(m => `<li><a href="/?c=${m.id}&vue=spherier">${m.label}</a></li>`).join('')}</ul><p>Les emails, le suivi des prospects et les réservations sont désactivés.</p><p>Version de recette : ${buildId}</p>`));
  write('public/reservation-recette.html', page('Réservation désactivée', '<p>Tu es dans l’espace de test. Aucun rendez-vous ne sera pris.</p><a href="/recette.html">Revenir aux comptes de test</a>'));
  write('public/robots.txt', 'User-agent: *\nDisallow: /\n');
  write('public/version.txt', `recette-${buildId}\n`);
  const netlify = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  sourceHashes['netlify.toml'] = hash(netlify);
  write('netlify.toml', netlify.replace(/^  command = .*$/m, '  command = "node verify-artifact.js"')
    .replace('[headers.values]', '[headers.values]\n  X-Robots-Tag = "noindex, nofollow, noarchive"') +
    (handoff ? '\n[[redirects]]\nfrom = "/api/member-route"\nto = "/.netlify/functions/member-route"\nstatus = 200\n' : ''));
  copy('package-lock.json');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  sourceHashes['package.json'] = hash(fs.readFileSync(path.join(ROOT, 'package.json')));
  write('package.json', JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: pkg.type, dependencies: pkg.dependencies, devDependencies: pkg.devDependencies, engines: pkg.engines }, null, 2));
  write('.env.example', 'SPHERIER_ENVIRONMENT=staging\nSUPABASE_URL=' + (target ? `https://${target.projectRef}.supabase.co` : '') + '\nSUPABASE_SECRET_KEY=\nCLUB=coachs\n# SITE_ID et URL sont fournis par Netlify. Aucun secret Notion ou n8n.\n');
  write('.gitignore', '.env\n.env.local\nnode_modules/\n.netlify/\n');

  const oldSchema = execFileSync('git', ['show', `${BASELINE}:supabase/schema.sql`], { cwd: ROOT, encoding: 'utf8' });
  const codes = ref.competencies.map(c => c.id);
  let seed = `-- UNIQUEMENT sur le nouveau projet de recette vide. Aucune suppression.\nbegin;\ndo $$ begin\n  if to_regclass('public.snapshots') is not null or to_regclass('public.notes') is not null or to_regclass('public.journal_entries') is not null or to_regclass('public.tour_completions') is not null then\n    raise exception 'Initialisation refusée : cette base contient déjà des tables du Sphérier';\n  end if;\nend $$;\ncreate schema spherier_recette;\nrevoke all on schema spherier_recette from public, anon, authenticated;\ncreate table spherier_recette.identity(build_id uuid primary key);\ninsert into spherier_recette.identity values(${sqlString(environmentId)});\n${oldSchema}\n`;
  for (const m of examples.filter(m => m.profile !== 'new')) {
    const selected = codes.slice(0, m.profile === 'complete' ? 192 : 48);
    const levels = Object.fromEntries(selected.map((c, i) => [c, i % 3 + 1]));
    const blob = { referential_version: ref.version, levels, selections: { current: codes.slice(0, 3), later: codes.slice(3, 6) }, priorites: { themes: {}, dimensions: {}, classement: codes.slice(0, 6) }, audit: { passees: [], derniere: null } };
    seed += `insert into public.snapshots(client_id,cree_le,libelle,blob) values(${sqlString(m.id)},'2026-09-14T09:00:00Z','Compte fictif avant mise à jour',${sqlString(JSON.stringify(blob))}::jsonb);\n`;
    for (const code of codes.slice(0, 3)) seed += `insert into public.notes(client_id,code,texte,cree_le,maj_le) values(${sqlString(m.id)},${sqlString(code)},${sqlString('Note fictive existante : je prends le temps d’écouter.\nÀ compléter pendant la recette.')},'2026-09-01T08:00:00Z','2026-09-14T09:05:00Z');\n`;
  }
  write('admin/01-initialiser-base-vide.sql', seed + 'commit;\n');
  const migrations = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort();
  const identityGuard = `do $$ begin\n if not exists(select 1 from spherier_recette.identity where build_id=${sqlString(environmentId)}::uuid) then\n raise exception 'Cette base ne correspond pas à la recette';\n end if;\nend $$;\n`;
  let upgrade = '-- À exécuter uniquement après sauvegarde et relevé des empreintes.\n';
  for (const file of migrations) {
    const bytes = fs.readFileSync(path.join(ROOT, 'supabase/migrations', file));
    sourceHashes[`supabase/migrations/${file}`] = hash(bytes);
    // Guard inside every transaction, so even a SQL client continuing after an
    // earlier error cannot apply any migration to an unmarked database.
    const sql = bytes.toString();
    if (!/^begin;/im.test(sql)) throw Error('Migration sans transaction : ' + file);
    upgrade += `\n-- ${file}\n` + sql.replace(/^begin;/im, () => 'begin;\n' + identityGuard);
  }
  write('admin/02-migrer-recette.sql', upgrade);
  copy('supabase/checks/data-fingerprint.sql', 'admin/empreintes.sql');
  copy('supabase/checks/deployment-readiness.sql', 'admin/controle-schema.sql');
  if (target?.hosting === 'cloudron') {
    copy('scripts/recette/http-server.js', 'http-server.js');
    const headerBlock = netlify.split('[headers.values]')[1].split('[[redirects]]')[0];
    const httpHeaders = Object.fromEntries([...headerBlock.matchAll(/^\s*([\w-]+) = (".*")$/gm)].map(([, key, value]) => [key, JSON.parse(value)]));
    httpHeaders['X-Robots-Tag'] = 'noindex, nofollow, noarchive';
    write('http-headers.json', JSON.stringify(httpHeaders, null, 2) + '\n');
    write('CloudronManifest.json', JSON.stringify({
      id: 'com.astraliscoaching.spherier.recette', title: 'Sphérier · Recette',
      description: 'Essai privé du Sphérier. Base Supabase distincte et intégrations désactivées.',
      tagline: 'Tester et remplir mon Sphérier', version: '0.1.0', minBoxVersion: '10.0.0',
      httpPort: 3000, healthCheckPath: '/health', memoryLimit: 268435456,
      manifestVersion: 2, website: target.siteUrl,
      addons: { localstorage: {}, proxyAuth: { path: '/', basicAuth: false, supportsBearerAuth: false } },
    }, null, 2) + '\n');
    write('Dockerfile', `FROM node:22-bookworm-slim\nRUN apt-get update && apt-get install -y --no-install-recommends ca-certificates gosu && apt-get clean && rm -rf /var/lib/apt/lists/*\nWORKDIR /app/code\nCOPY package.json package-lock.json ./\nRUN npm ci --omit=dev && npm cache clean --force\nCOPY . .\nENV NODE_ENV=production SPHERIER_ENVIRONMENT=staging CLUB=coachs SUPABASE_URL=https://${target.projectRef}.supabase.co\nRUN chmod +x start.sh\nEXPOSE 3000\nCMD ["/app/code/start.sh"]\n`);
    write('start.sh', '#!/bin/sh\nset -eu\nmkdir -p /app/data\nchown node:node /app/data\nchmod 700 /app/data\nif [ -f /app/data/supabase-secret-key ]; then\n chown node:node /app/data/supabase-secret-key\n chmod 600 /app/data/supabase-secret-key\nfi\nnode /app/code/verify-artifact.js\nexec gosu node node /app/code/http-server.js\n');
    write('.dockerignore', '.env*\n!.env.example\nnode_modules\n.git\n.netlify\n');
  }
  write('verify-artifact.js', `const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');\nconst root=__dirname,manifest=require('./manifest.json');\nrequire('./staging-runtime').validateEnvironment(require('./staging-config.json').target,process.env,{requireKey:false});\nfor(const [file,expected] of Object.entries(manifest.files)){const actual=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');if(actual!==expected)throw Error('Artefact modifié : '+file);}\nconsole.log('Artefact de recette vérifié : '+manifest.buildId);\n`);
  const files = {};
  const collect = dir => { for (const item of fs.readdirSync(path.join(out, dir), { withFileTypes: true })) {
    const file = path.posix.join(dir, item.name);
    if (item.isDirectory()) collect(file); else files[file] = hash(fs.readFileSync(path.join(out, file)));
  } };
  collect('');
  write('manifest.json', JSON.stringify({ buildId, environmentId, createdAt: new Date().toISOString(), sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(), baseline: BASELINE, target, sourceHashes, files }, null, 2) + '\n');
  return { directory: out, buildId, environmentId, bound: !!target, members };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 2) throw Error('Usage : npm run prepare:recette [-- .local/recette-target.json .local/recette-accounts.json]');
    const target = args[0] ? JSON.parse(fs.readFileSync(args[0], 'utf8')) : null;
    // Keep the same members and database marker across later builds. The private
    // member, when explicitly configured, must never appear in CLI logs.
    const accountFile = path.resolve(args[1] || path.join(ROOT, '.local/recette-accounts.json'));
    let accounts;
    if (fs.existsSync(accountFile)) accounts = JSON.parse(fs.readFileSync(accountFile, 'utf8'));
    else if (args[1]) throw Error('Le registre demandé est absent. Aucun nouveau compte ne sera inventé à sa place.');
    else {
      accounts = createAccounts();
      fs.mkdirSync(path.dirname(accountFile), { recursive: true });
      fs.writeFileSync(accountFile, JSON.stringify(accounts, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    }
    const result = prepare({ target, accounts });
    console.log(JSON.stringify({ ...result, members: result.members.filter(m => m.profile !== 'personal'), personalAccountConfigured: result.members.some(m => m.profile === 'personal'), accountFile }, null, 2));
    if (!result.bound) console.log('Préparation locale uniquement. Les API resteront fermées tant que le site et le projet Supabase distincts ne seront pas renseignés dans un nouvel artefact.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { prepare, createAccounts, validateAccounts };
