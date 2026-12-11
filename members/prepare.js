'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {validateTarget,ORIGIN,UUID}=require('./runtime');
const leadMagnetDesign=require('./lead-magnet-design');
const {destinationConstraint,browserDestinations}=require('./handoff-destinations');
const ROOT=path.resolve(__dirname,'..'),BASELINE='a335e91e5db5dfdab2f0620aa4aed9ef6849997a';
const hash=x=>createHash('sha256').update(x).digest('hex');
const quoted=s=>"'"+String(s).replaceAll("'","''")+"'";
const page=(title,content,scripts='')=>`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title}</title><style>body{background:#f4efeb;color:#233328;font:18px/1.6 system-ui}main{max-width:760px;margin:8vh auto;padding:24px}section{border-top:1px solid #a8b1a9;margin:24px 0}p{white-space:pre-wrap;overflow-wrap:anywhere}button,a{display:block;margin:16px 0;font:inherit}button{padding:12px 18px;background:#2d3a2e;color:white;border:0;border-radius:8px}a{color:#233328}</style></head><body><main><h1>${title}</h1>${content}</main>${scripts}</body></html>`;
function writer(out){
 if(fs.existsSync(out))throw Error('Dossier déjà présent');fs.mkdirSync(out,{recursive:true,mode:0o700});
 const files={};
 const write=(name,content)=>{if(path.isAbsolute(name)||name.split('/').includes('..'))throw Error('Chemin invalide');const p=path.join(out,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,content);files[name]=hash(content);};
 return {write,copy:(name,to=name)=>write(to,fs.readFileSync(path.join(ROOT,name))),manifest:meta=>{write('manifest.json',JSON.stringify({...meta,files},null,2)+'\n');}};
}
function bridgeAssets(w,origins){
 w.copy('members/browser/drafts.js','public/member-drafts.js');
 w.copy('members/browser/receive.js','public/member-receive.js');
 w.write('public/member-origins.js','window.SpherierTransferOrigins='+JSON.stringify(origins)+';\n');
 w.write('public/members-transfer.html',page('Reprendre mon travail','<p id="status" role="status">Connexion à ton ancien espace…</p>','<script src="/member-drafts.js"></script><script src="/member-origins.js"></script><script src="/member-receive.js"></script>'));
}
function prepareMembers({target,destination,rehomeTo=null}={}){
 validateTarget(target);
 const rehome=rehomeTo?require('./rehome').prepareRehome(target,rehomeTo):null;
 if(target.handoff)throw Error('Utiliser rehomeTo pour préparer explicitement une transition');
 const buildId=randomUUID(),out=path.resolve(destination||path.join(ROOT,'.local/members',buildId)),w=writer(out);
 const allowedOrigins=target.transferSourceOrigins||['https://spherier-coachs.netlify.app','https://spherier-recette.astraliscoaching.com'];
 const safeSource=origin=>['https://spherier-coachs.netlify.app','https://spherier-recette.astraliscoaching.com',ORIGIN].includes(origin)||/^https:\/\/spherier-coachs-recette(?:-[a-z0-9]+)*\.netlify\.app$/.test(origin);
 if(!Array.isArray(allowedOrigins)||!allowedOrigins.length||allowedOrigins.some(origin=>!safeSource(origin)||origin===target.siteUrl))throw Error('Origines de reprise invalides');
 w.write('members-config.json',JSON.stringify(rehome?{...target,handoff:rehome.config}:target,null,2));
 for(const name of ['runtime.js','http-server.js'])w.copy('members/'+name,name);
 for(const name of ['supabase-client.js','snapshot-v2.js','notes-v3.js','ouverture-v2.js','club.config.js','limiteur.js','legacy-write.js','journal.js','timeline.js','bilan-progress.js','referentiel-v2.js','markers-first-person.js'])w.copy(name);
 w.copy('data/markers-first-person.json');
 for(const name of ['referential','state','note','snapshot','history','journal','timeline','tour'])w.copy(`netlify/functions/${name}.js`,`server/handlers/${name}.js`);
 for(const name of fs.readdirSync(path.join(ROOT,'public')))if(/\.(html|css|js)$/.test(name))w.copy('public/'+name);
 if(rehome){
  w.copy('members/source-handler.js','source-handler.js');
  w.copy('members/archive-routing.js','archive-routing.js');
  w.copy('members/browser/source-entry.js','public/member-source-entry.js');
  w.write('public/member-targets.js',browserDestinations(rehome.config));
  w.write('admin/rehome-source.sql',rehome.sql);
  for(const name of ['spherier-v2.html','suivi.html']){
   let html=fs.readFileSync(path.join(out,'public',name),'utf8');
   html=html.replace('</head>','<script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head>');
   if(name==='spherier-v2.html'){
    const boot='  initialiserProgression();\n  demarrer();';
    if(html.split(boot).length!==2)throw Error('Démarrage membres à vérifier avant transfert');
    html=html.replace(boot,'window.SpherierSourceReady.then(()=>{\n'+boot+'\n});');
   }
   w.write('public/'+name,html);
  }
  const followup=fs.readFileSync(path.join(out,'public/spherier-followup.js'),'utf8');
  w.write('public/spherier-followup.js','window.SpherierSourceReady.then(()=>{\n'+followup+'\n});\n');
 }
 bridgeAssets(w,allowedOrigins);
 w.write('public/members-welcome.html',page('Le Sphérier des membres','<p>Ouvre le lien personnel transmis par le club pour retrouver ton Sphérier et ton suivi.</p><p>Si tu ne le retrouves plus, contacte l’équipe du club.</p>'));
 w.write('public/version.txt','members-'+buildId+'\n');w.write('public/robots.txt','User-agent: *\nDisallow: /\n');
 const config=fs.readFileSync(path.join(ROOT,'netlify.toml'),'utf8');
 const block=config.split('[headers.values]')[1].split('[[redirects]]')[0];
 const headers=Object.fromEntries([...block.matchAll(/^\s*([\w-]+) = (".*")$/gm)].map(([,key,v])=>[key,JSON.parse(v)]));
 headers['X-Robots-Tag']='noindex, nofollow, noarchive';headers['Referrer-Policy']='no-referrer';
 w.write('http-headers.json',JSON.stringify(headers,null,2));
 if(target.hosting==='netlify'){
  w.copy('members/netlify-handler.js','netlify-handler.js');
  for(const name of ['referential','state','note','snapshot','history','journal','timeline','tour','access','refresh','prospect-event']){
   const handler=['access','refresh','prospect-event'].includes(name)?'':`,handler:require('../../server/handlers/${name}').handler`;
   w.write(`netlify/functions/${name}.js`,`// Never include personal request bodies or links in function logs.\nconsole.error=()=>process.stderr.write('Spherier members: request failed\\n');\nconst {createHandler}=require('../../netlify-handler');\nexports.handler=createHandler({name:'${name}',config:require('../../members-config.json'),getClient:()=>require('../../supabase-client').creerClientServeur()${handler}});\n`);
  }
  w.write('netlify.toml',config.replace(/^  command = .*$/m,'  command = "node verify-artifact.js"').replace('[headers.values]','[headers.values]\n  X-Robots-Tag = "noindex, nofollow, noarchive"\n  Cache-Control = "no-store"').replace('Referrer-Policy = "strict-origin-when-cross-origin"','Referrer-Policy = "no-referrer"'));
  for(const name of ['spherier-v2.html','suivi.html']){
   const html=fs.readFileSync(path.join(out,'public',name),'utf8');
   w.write('public/'+name,html.replace('</head>','<script>if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(new URL(location.href).searchParams.get("c")||""))location.replace("/members-welcome.html");</script></head>'));
  }
  w.write('.env.example',`SPHERIER_ENVIRONMENT=members-production\nCLUB=coachs\nSUPABASE_URL=https://${target.projectRef}.supabase.co\nSUPABASE_SECRET_KEY=\nNOTION_TOKEN=\nDB_THEMES=\nDB_COMPETENCES=\nDB_RESSOURCES=\n# SITE_ID et URL sont fournis par Netlify. Aucun secret prospect ou email.\n`);
 }
 w.copy('package-lock.json');
 const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,'package.json')));
 w.write('package.json',JSON.stringify({name:pkg.name,version:pkg.version,private:true,type:pkg.type,dependencies:pkg.dependencies,devDependencies:pkg.devDependencies,engines:pkg.engines},null,2));
 if(target.hosting!=='netlify'){
 w.write('CloudronManifest.json',JSON.stringify({id:'com.astraliscoaching.spherier.members',title:'Sphérier · Membres',description:'Espace de progression des membres du Club des coachs.',tagline:'Mon Sphérier et mon suivi',version:'1.0.0',minBoxVersion:'10.0.0',httpPort:3000,healthCheckPath:'/health',memoryLimit:268435456,manifestVersion:2,website:ORIGIN,addons:{localstorage:{}}},null,2));
 w.write('Dockerfile',`FROM node:22-bookworm-slim\nRUN apt-get update && apt-get install -y --no-install-recommends ca-certificates gosu && apt-get clean && rm -rf /var/lib/apt/lists/*\nWORKDIR /app/code\nCOPY package.json package-lock.json ./\nRUN npm ci --omit=dev && npm cache clean --force\nCOPY . .\nENV NODE_ENV=production SPHERIER_ENVIRONMENT=members-production CLUB=coachs SUPABASE_URL=https://${target.projectRef}.supabase.co\nRUN chmod +x start.sh\nEXPOSE 3000\nCMD ["/app/code/start.sh"]\n`);
 w.write('start.sh','#!/bin/sh\nset -eu\nmkdir -p /app/data\nchown -R node:node /app/data\nchmod 700 /app/data\nfind /app/data -maxdepth 1 -type f -exec chmod 600 {} \\;\nnode verify-artifact.js\nexec gosu node node http-server.js\n');
 w.write('.dockerignore','.env*\nnode_modules\n.git\n');
 }
 w.write('verify-artifact.js',`const fs=require('fs'),crypto=require('crypto'),path=require('path'),m=require('./manifest.json');require('./runtime').validateTarget(m.target);for(const [file,expected]of Object.entries(m.files)){if(path.isAbsolute(file)||file.split('/').includes('..'))throw Error('Chemin invalide');if(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,file))).digest('hex')!==expected)throw Error('Paquet modifié');}console.log('Paquet membres vérifié');\n`);
 let sql="begin;\ndo $$ begin if to_regclass('public.snapshots') is not null or to_regclass('public.notes') is not null or to_regclass('spherier_recette.identity') is not null then raise exception 'Initialisation réservée à une nouvelle base vide'; end if; end $$;\n";
 for(const file of ['supabase/schema.sql',...fs.readdirSync(path.join(ROOT,'supabase/migrations')).filter(f=>f.endsWith('.sql')).sort().map(f=>'supabase/migrations/'+f),'members/sql/target.sql']){
  sql+=fs.readFileSync(path.join(ROOT,file),'utf8').replace(/^begin;\s*$/gim,'').replace(/^commit;\s*$/gim,'')+'\n';
 }
 sql+=`insert into spherier_members.identity(environment_id,project_ref) values(${quoted(target.environmentId)},${quoted(target.projectRef)});\ncommit;\n`;
 w.write('admin/initialize-empty-members.sql',sql);
 w.manifest({kind:'members-production',buildId,createdAt:new Date().toISOString(),target,...(rehome?{rehomeTo}:{}),sourceRevision:execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim(),baseline:BASELINE});
 return {directory:out,buildId};
}
function prepareLegacy({source,destination}={}){
 if(!source||source.kind!=='legacy'||!UUID.test(source.environmentId||'')||!/^[a-z]{20}$/.test(source.projectRef||'')||source.siteUrl!=='https://spherier-coachs.netlify.app')throw Error('Source lead magnet explicite requise');
 const browserTargets=browserDestinations(source);
 const archiveRouting=source.archiveRouting?require('./archive-routing').validateArchiveRouting(source):null;
 const buildId=randomUUID(),out=path.resolve(destination||path.join(ROOT,'.local/lead-magnet',buildId)),w=writer(out);
 const names=execFileSync('git',['ls-tree','-r','--name-only',BASELINE],{cwd:ROOT,encoding:'utf8'}).trim().split('\n');
 for(const name of names.filter(n=>n.startsWith('public/')||n.startsWith('netlify/functions/')||(!n.includes('/')&&/\.(?:js|json|toml)$/.test(n)))){
  w.write(name,execFileSync('git',['show',BASELINE+':'+name],{cwd:ROOT}));
 }
 w.copy('members/runtime.js','members/runtime.js');w.copy('members/source-handler.js','members/source-handler.js');
 w.copy('members/archive-routing.js','members/archive-routing.js');
 w.write('members/source-config.json',JSON.stringify(source,null,2));
 const accessFile='netlify/functions/access.js';
 w.write(accessFile,require('./lead-magnet-reliability').applyAccessGuard(fs.readFileSync(path.join(out,accessFile),'utf8')));
 w.write('notes-v3.js',require('./lead-magnet-reliability').applyNoteTimestamp(fs.readFileSync(path.join(out,'notes-v3.js'),'utf8')));
 const snapshotAdapter=require('./lead-magnet-snapshot');
 const snapshotBaseline=fs.readFileSync(path.join(out,'snapshot-v2.js'),'utf8');
 w.write('snapshot-v2.js',require('./lead-magnet-priorities').applySnapshot(snapshotAdapter.applySnapshotStore(snapshotBaseline,snapshotBaseline),snapshotBaseline));
 w.copy('members/legacy-snapshot-store.js');w.copy('members/legacy-snapshot-handler.js');
 w.copy('members/legacy-state-handler.js');
 w.copy('members/sql/lead-magnet-snapshot-cas.sql','admin/lead-magnet-snapshot-cas.sql');
 for(const name of ['state','snapshot','note','history']){
  const from=`netlify/functions/${name}.js`;if(!names.includes(from))continue;
  const original=name==='snapshot'?snapshotAdapter.handlerSource:name==='state'?snapshotAdapter.stateHandlerSource:fs.readFileSync(path.join(out,from));w.write(`server/handlers/${name}.js`,original);
  w.write(from,`const {creerClientServeur}=require('../../supabase-client');const {wrap}=require('../../members/source-handler');exports.handler=wrap({name:'${name}',client:creerClientServeur(),config:require('../../members/source-config.json'),handler:require('../../server/handlers/${name}').handler});\n`);
 }
 w.write('netlify/functions/member-route.js',"const {creerClientServeur}=require('../../supabase-client');exports.handler=require('../../members/source-handler').wrap({name:'member-route',client:creerClientServeur(),config:require('../../members/source-config.json')});\n");
 const config=fs.readFileSync(path.join(out,'netlify.toml'),'utf8');w.write('netlify.toml',config+'\n[[redirects]]\nfrom = "/api/member-route"\nto = "/.netlify/functions/member-route"\nstatus = 200\n');
 w.copy('members/browser/drafts.js','public/member-drafts.js');w.copy('members/browser/source-entry.js','public/member-source-entry.js');
 w.write('public/member-targets.js',browserTargets);
 let html=fs.readFileSync(path.join(out,'public/spherier-v2.html'),'utf8');
 const legacyHtml=html;
 const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
 if(scripts.length!==1)throw Error('Structure du lead magnet à vérifier avant injection');
 html=html.replace(scripts[0][0],'<script>window.SpherierSourceReady.then(()=>{\n'+scripts[0][1]+'\n});</script>');
 html=html.replace('</head>','<script src="/member-drafts.js"></script><script src="/member-targets.js"></script><script src="/member-source-entry.js"></script></head>');
 for(const [name,content]of Object.entries(leadMagnetDesign.assets()))w.write('public/'+name,content);
 for(const [name,content]of Object.entries(require('./lead-magnet-client').assets()))w.write('public/'+name,content);
 w.write('public/spherier-v2.html',require('./lead-magnet-client').applyClient(leadMagnetDesign.applyDesign(html),legacyHtml));
 let sql=fs.readFileSync(path.join(ROOT,'members/sql/source.sql'),'utf8').replace(/^commit;\s*$/im,'');
 sql+=`\ninsert into spherier_handoff.identity(environment_id,project_ref,kind) values(${quoted(source.environmentId)},${quoted(source.projectRef)},'legacy') on conflict(singleton) do nothing;\ndo $$ begin if not exists(select 1 from spherier_handoff.identity where environment_id=${quoted(source.environmentId)}::uuid and project_ref=${quoted(source.projectRef)}) then raise exception 'Identité source différente'; end if; end $$;\n${destinationConstraint(source)}commit;\n`;
 if(archiveRouting){
  w.write('admin/archive-routing.json',JSON.stringify({mode:'verified-export',verification:archiveRouting.verification,members:archiveRouting.mappings.length,sourceWritesFenced:false,databaseMigrationRequired:false,draftPolicy:'server'},null,2)+'\n');
 }else w.write('admin/source-barrier.sql',sql);
 w.manifest({kind:'lead-magnet-handoff',buildId,baseline:BASELINE,source,createdAt:new Date().toISOString(),snapshotPersistence:{contract:'legacy-cas-v1',databaseMigrationRequired:true,sqlFile:'admin/lead-magnet-snapshot-cas.sql'}});
 return {directory:out,buildId};
}
if(require.main===module){try{const [mode,file]=process.argv.slice(2);const config=JSON.parse(fs.readFileSync(file,'utf8'));console.log(JSON.stringify(mode==='members'?prepareMembers({target:config}):mode==='legacy'?prepareLegacy({source:config}):(()=>{throw Error('Utiliser members ou legacy avec un fichier de cible');})()));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={prepareMembers,prepareLegacy};
