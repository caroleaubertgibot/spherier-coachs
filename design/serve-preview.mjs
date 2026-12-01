// Local design preview. All member data is fictional and held in memory.
import http from 'node:http';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const demoId = '00000000-0000-4000-8000-000000000002';
const port = Number(process.env.SPHERIER_PREVIEW_PORT || 49803);
const reference = JSON.parse(await fs.readFile(new URL('./2026-10-23-couleurs/reference.json',import.meta.url),'utf8'));
reference.bookingUrl = `http://127.0.0.1:${port}/reservation-apercu`;
const codes = new Set(reference.competencies.map(c => c.id));
const priorities = ['COM-02-01','COM-03-01','FON-01-03'];
let snapshot = {id:randomUUID(),cree_le:'2026-10-23T09:00:00Z',libelle:'Point d’essai',blob:{
  referential_version:reference.version,levels:{'COM-02-01':2,'COM-03-01':1,'FON-01-03':3},
  selections:{current:priorities,later:[]},priorites:{themes:{},dimensions:{},classement:priorities},
  audit:{passees:[],derniere:null},
}};
const notes = {'COM-02-01':{
  texte:'J’ai tendance à expliquer ma question avant de laisser le client répondre.\n\nÀ essayer lors de ma prochaine séance : poser une seule question, puis laisser un temps de silence.',
  cree_le:'2026-10-23T09:00:00Z',maj_le:'2026-10-23T09:00:00Z',
  revision:1,
}};
const state = () => ({snapshot,notes,audit:snapshot.blob.audit,priorites:snapshot.blob.priorites,computed:{
  levels:Object.fromEntries(reference.competencies.map(c => [c.id,snapshot.blob.levels[c.id] || 0])),
  themes:Object.fromEntries(reference.themes.map(t => [t.id,{status:'open',unlock_hint:''}])),
}});
const routes = new Map([
  ['/', new URL('./2026-10-23-couleurs/index.html', import.meta.url)],
  ['/index.html', new URL('./2026-10-23-couleurs/index.html', import.meta.url)],
  ['/original', new URL('./2026-10-23-couleurs/original.html', import.meta.url)],
  ['/theme-menu.js', new URL('./2026-10-23-themes/menu.js', import.meta.url)],
  ['/theme-menu.css', new URL('./2026-10-23-themes/menu.css', import.meta.url)],
  ['/clair.css', new URL('./2026-10-23-couleurs/clair.css', import.meta.url)],
  ['/preview-runtime.js', new URL('./2026-10-23-couleurs/preview-runtime.js', import.meta.url)],
  ['/lecture', new URL('./2026-10-23-lisibilite/index.html', import.meta.url)],
  ['/evaluation', new URL('./2026-10-23-evaluation/index.html', import.meta.url)],
  ['/evaluation.css', new URL('./2026-10-23-evaluation/evaluation.css', import.meta.url)],
  ['/evaluation.js', new URL('./2026-10-23-evaluation/evaluation.js', import.meta.url)],
  ['/resultats', new URL('./2026-10-23-resultats/index.html', import.meta.url)],
  ['/resultats.js', new URL('./2026-10-23-resultats/resultats.js', import.meta.url)],
  ['/resultats.css', new URL('./2026-10-23-resultats/resultats.css', import.meta.url)],
  ['/priorites', new URL('./2026-10-23-priorites/index.html', import.meta.url)],
  ['/priorites.js', new URL('./2026-10-23-priorites/priorites.js', import.meta.url)],
  ['/priorites-model.js', new URL('./2026-10-23-priorites/model.js', import.meta.url)],
  ['/priorites.css', new URL('./2026-10-23-priorites/priorites.css', import.meta.url)],
  ['/spherier-core.js', new URL('../public/spherier-core.js', import.meta.url)],
  ['/fiche', new URL('./2026-10-23-fiche/index.html', import.meta.url)],
  ['/fiche.css', new URL('./2026-10-23-fiche/fiche.css', import.meta.url)],
  ['/fiche-preview.js', new URL('./2026-10-23-fiche/fiche-preview.js', import.meta.url)],
  ['/spherier-persistence.js', new URL('../public/spherier-persistence.js', import.meta.url)],
  ['/spherier-notes.js', new URL('../public/spherier-notes.js', import.meta.url)],
  ['/spherier-note-store.js', new URL('../public/spherier-note-store.js', import.meta.url)],
]);
http.createServer(async (req,res) => {
  const url = new URL(req.url,'http://127.0.0.1');
  const path = url.pathname;
  const json = (status,body) => {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
  try {
    if (req.method === 'GET' && path === '/api/referential') return json(200,reference);
    if (req.method === 'GET' && path === '/api/state') return url.searchParams.get('uuid') === demoId ? json(200,state()) : json(400,{erreur:'Compte de démonstration requis.'});
    if (req.method === 'POST' && path.startsWith('/api/')) {
      let raw = ''; for await (const chunk of req) { raw += chunk; if(raw.length > 200000) return json(413,{erreur:'Corps trop volumineux.'}); }
      let body; try {body=JSON.parse(raw);} catch {return json(400,{erreur:'JSON invalide.'});}
      if (!body || Array.isArray(body) || typeof body !== 'object' || body.uuid !== demoId) return json(400,{erreur:'Compte de démonstration requis.'});
      if (path === '/api/prospect-event') return json(202,{});
      if (path === '/api/note' && codes.has(body.code) && typeof body.texte === 'string') {
        if (body.texte.length > 4000) return json(400,{erreur:'Note limitée à 4 000 caractères.'});
        const previous = notes[body.code];
        if (previous?.texte === body.texte.trim()) return json(200,{note:previous});
        notes[body.code]={texte:body.texte.trim(),revision:(previous?.revision || 0)+1,maj_le:new Date().toISOString()};
        return json(201,{note:notes[body.code]});
      }
      if (path === '/api/snapshot' && body.levels && typeof body.levels === 'object') {
        snapshot={id:randomUUID(),cree_le:new Date().toISOString(),libelle:body.libelle || 'Essai local',blob:{
          referential_version:reference.version,levels:body.levels,selections:body.selections || {current:[],later:[]},
          priorites:body.priorites || {themes:{},dimensions:{},classement:[]},audit:body.audit || {passees:[],derniere:null},
        }};
        return json(201,state());
      }
      return json(400,{erreur:'Action indisponible dans cet aperçu visuel.'});
    }
    if (req.method === 'GET' && path === '/reservation-apercu') {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      return res.end('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Aperçu local</title><p>Aperçu visuel : aucune réservation réelle depuis cet essai.</p></html>');
    }
    if (!['GET','HEAD'].includes(req.method) || !routes.has(path)) {res.writeHead(404);return res.end('Introuvable');}
    let content = await fs.readFile(routes.get(path),'utf8');
    if (path === '/original') content = content.replace('</head>',`<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"><link href="/clair.css" rel="stylesheet"><link href="/theme-menu.css" rel="stylesheet"><script src="/theme-menu.js"></script><script src="/preview-runtime.js"></script></head>`);
    if (path === '/original' && ['fiche','evaluation','resultats','priorites'].includes(url.searchParams.get('atelier'))) {
      content = content.replace('</head>','<link href="/fiche.css" rel="stylesheet"><script src="/spherier-persistence.js"></script><script src="/spherier-note-store.js"></script><script src="/spherier-notes.js"></script><script defer src="/fiche-preview.js"></script></head>');
      content = content.replace('const cleNote = (code) => `spherier-v2-note-${CLIENT_ID}-${code}`;', 'const cleNote = (code) => cleParOnglet(`spherier-v2-note-${CLIENT_ID}-${code}`);');
      content = content.replace('</body>', '<script>brancherNote = brancherNoteFiable; window.addEventListener("beforeunload", event => { if (notesEnAttente()) { event.preventDefault(); event.returnValue = ""; } });</script></body>');
    }
    if (path === '/original' && ['evaluation','resultats','priorites'].includes(url.searchParams.get('atelier'))) {
      content = content.replace('</head>', '<link href="/evaluation.css" rel="stylesheet"></head>');
      content = content.replace('</body>', '<script src="/evaluation.js"></script></body>');
    }
    if (path === '/original' && ['resultats','priorites'].includes(url.searchParams.get('atelier'))) {
      content = content.replace('</head>', '<link href="/resultats.css" rel="stylesheet"><script src="/spherier-core.js"></script></head>');
      content = content.replace('</body>', '<script src="/resultats.js"></script></body>');
    }
    if (path === '/original' && url.searchParams.get('atelier') === 'priorites') {
      content = content.replace('</head>', '<link href="/priorites.css" rel="stylesheet"><script src="/priorites-model.js"></script></head>');
      content = content.replace('</body>', '<script src="/priorites.js"></script></body>');
    }
    const type = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : 'text/html';
    res.writeHead(200,{'Content-Type':`${type}; charset=utf-8`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'});res.end('Aperçu indisponible');
  }
}).listen(port,'127.0.0.1',() => console.log(`Aperçu local : http://127.0.0.1:${port}/`));
