const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../club.config');
const Journal = require('../journal');
const Timeline = require('../timeline');
const BilanProgress = require('../bilan-progress');
const { validerEtNormaliser, composerEtat } = require('../snapshot-v2');
const clone = x => JSON.parse(JSON.stringify(x));
const themes = config.DIMENSIONS.flatMap((d, i) => Array.from({ length: i === 0 ? 2 : 1 }, (_, t) => ({ id: `${d.id}-${t}`, code: `${d.id}-${t}`, dimension: d.name, name: `Thématique ${d.name} ${t + 1}`, order: t, feeds: [], x: 240 + t * 100, y: 160 + t * 100 })));
const competencies = themes.flatMap(t => Array.from({ length: 4 }, (_, i) => ({ id: `${t.id}-${i}`, theme: t.id, name: `Pratique ${t.name} ${i + 1}`, statement: 'Je sais accompagner une bascule* dans une séance.', markers: Array.from({ length: 10 }, (_, j) => `Je peux observer le signe ${j + 1} : une prise de parole, un engagement et une action précise dans le contexte de cette séance.`).join('\n'), difficulty: config.DIFFICULTES[0].nom, order: i, resources: [] })));
const referential = { version: config.VERSION_REFERENTIEL, dimensions: config.DIMENSIONS, categories: config.CATEGORIES, difficulties: config.DIFFICULTES, scale: config.ECHELLE, niveauAcquis: config.NIVEAU_ACQUIS, maxMaintenant: config.MAX_CIBLES_MAINTENANT, themeLocking: false, resources: [], themes, competencies, lexique: config.LEXIQUE, bookingUrl: config.BOOKING_URL };
async function startFixture(realReference = referential, { port = 0, serve = null, tour = true } = {}) {
  const snapshots = new Map(), notes = new Map(), journal = new Map(), tourCompletions = new Map(), events = [];
  const control = { noteDelay: 0, snapshotDelay: 0, offline: false, journalDelay: 0, journalReadDelay: 0, journalReadFailure: false };
  const send = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  const latest = user => (snapshots.get(user) || []).at(-1) || null;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (serve && await serve(req,res,url)) return;
    if (url.pathname === '/api/referential') return send(res, 200, realReference);
    if(url.pathname==='/api/tour'&&req.method==='GET'){
      if(control.tourReadFailure)return send(res,503,{erreur:'Lecture indisponible pour ce test.'});
      if(control.tourReadDelay)await new Promise(r=>setTimeout(r,control.tourReadDelay));
      const completedAt=tourCompletions.get(url.searchParams.get('uuid').toLowerCase())||null;
      return send(res,200,{completed:!!completedAt,completedAt});
    }
    if (url.pathname === '/api/state') {
      const user = url.searchParams.get('uuid');
      return send(res, 200, { ...composerEtat({ referentiel: realReference, snapshot: latest(user) }), notes: notes.get(user) || {} });
    }
    if(url.pathname==='/api/journal'&&req.method==='GET'){
      let query;try{query=Journal.validerLecture(Object.fromEntries(url.searchParams));}catch(error){return send(res,400,{erreur:error.message});}
      if(control.journalReadFailure)return send(res,503,{erreur:'Lecture indisponible pour ce test.'});
      const b=query.boundary;
      const rows=(journal.get(query.clientId)||[]).filter(row=>(!query.from||row.date_observation>=query.from)&&(!query.to||row.date_observation<=query.to)&&(query.code==='all'||(query.code==='general'?!row.code:row.code===query.code))&&(!b||row.date_observation<b.date||row.date_observation===b.date&&(row.cree_le<b.created||row.cree_le===b.created&&row.id<b.id)))
        .sort((a,b)=>b.date_observation.localeCompare(a.date_observation)||b.cree_le.localeCompare(a.cree_le)||b.id.localeCompare(a.id));
      const data=Journal.pageJournal(rows,query);
      if(control.journalReadDelay)await new Promise(r=>setTimeout(r,control.journalReadDelay));
      return send(res,200,data);
    }
    if(url.pathname==='/api/timeline'&&req.method==='GET'){
      let query;try{query=Timeline.validate(Object.fromEntries(url.searchParams));}catch(error){return send(res,400,{erreur:error.message});}
      if(control.journalReadFailure||control.historyReadFailure)return send(res,503,{erreur:'Lecture du journal et des bilans impossible. Réessaie.'});
      const observations=(journal.get(query.clientId)||[]).map(row=>Timeline.observation(Journal.publicEntry(row)));
      const bilans=(snapshots.get(query.clientId)||[]).filter(s=>s.blob.kind==='checkpoint').map(Timeline.bilan);
      const boundary=query.boundary&&{...query.boundary,createdAt:query.boundary.created};
      const rows=[...observations,...bilans].filter(e=>(!query.from||e.date>=query.from)&&(!query.to||e.date<=query.to)&&(query.code==='all'||(query.code==='general'?!e.code:e.type==='observation'&&e.code===query.code))&&(!boundary||Timeline.compare(e,boundary)>0));
      const data=Timeline.page(rows,[],query);
      if(control.timelineDelay)await new Promise(r=>setTimeout(r,control.timelineDelay));
      return send(res,200,data);
    }
    if (url.pathname === '/api/history') {
      if(control.historyReadFailure)return send(res,503,{erreur:'Lecture des bilans indisponible pour ce test.'});
      if (url.searchParams.has('id')) {
        const rows=snapshots.get(url.searchParams.get('uuid'))||[],snapshot=rows.find(s=>s.id===url.searchParams.get('id'));
        if(snapshot&&url.searchParams.get('progress')==='quarter'){
          if(control.progressReadFailure)return send(res,503,{erreur:'Lecture des progrès impossible. Réessaie.'});
          const progress=BilanProgress.calculate(snapshot,rows);
          if(control.progressReadDelay)await new Promise(r=>setTimeout(r,control.progressReadDelay));
          return send(res,200,{progress});
        }
        return send(res,snapshot?200:404,snapshot?{snapshot}:{erreur:'Bilan introuvable.'});
      }
      let boundary=null;
      try{if(url.searchParams.has('cursor'))boundary=JSON.parse(Buffer.from(url.searchParams.get('cursor'),'base64url').toString());}catch{return send(res,400,{erreur:'Curseur invalide.'});}
      const rows = (snapshots.get(url.searchParams.get('uuid')) || []).filter(x => (x.blob.kind === 'checkpoint' || (url.searchParams.get('legacy') === 'true' && !x.blob.kind))&&(!boundary||x.cree_le<boundary.date||x.cree_le===boundary.date&&x.id<boundary.id)).sort((a,b)=>b.cree_le.localeCompare(a.cree_le)||b.id.localeCompare(a.id));
      const items=rows.slice(0,20).map(s=>({id:s.id,cree_le:s.cree_le,libelle:s.libelle,blob:{kind:s.blob.kind,referential_version:s.blob.referential_version,levels:s.blob.levels,selections:s.blob.selections}})),last=items.at(-1);
      return send(res,200,{items,nextCursor:rows.length>20?Buffer.from(JSON.stringify({date:last.cree_le,id:last.id})).toString('base64url'):null});
    }
    if (req.method === 'POST') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw); events.push({ path: url.pathname, body });
      if (url.pathname === '/api/prospect-event' || url.pathname === '/api/access') return send(res, 202, {});
      if (control.offline) return send(res, 503, { erreur: 'Réseau indisponible pour ce test.' });
      if(url.pathname==='/api/tour'){
        const id=body.uuid.toLowerCase();
        if(!tourCompletions.has(id))tourCompletions.set(id,new Date().toISOString());
        return send(res,200,{completed:true,completedAt:tourCompletions.get(id)});
      }
      if(url.pathname==='/api/journal'){
        const parsed=Journal.validerEntree(body);
        if(parsed.erreurs.length)return send(res,400,{erreur:parsed.erreurs.join(' ')});
        const all=journal.get(parsed.clientId)||[],existing=all.find(e=>e.id===parsed.entry.id);
        if(existing)return Journal.memeEntree(Journal.publicEntry(existing),parsed.entry)?send(res,200,{entry:Journal.publicEntry(existing)}):send(res,409,{erreur:'Cet identifiant correspond déjà à une autre observation.'});
        const validated=Journal.validerEntree(body,realReference);
        if(validated.erreurs.length)return send(res,400,{erreur:validated.erreurs.join(' ')});
        const e=validated.entry,row={client_id:validated.clientId,id:e.id,date_observation:e.date,code:e.code,texte:e.text,competence_nom:e.code?realReference.competencies.find(c=>c.id===e.code).name:null,referential_version:realReference.version,cree_le:new Date().toISOString()};
        journal.set(validated.clientId,[...all,row]);
        if(control.journalDelay)await new Promise(r=>setTimeout(r,control.journalDelay));
        return send(res,201,{entry:Journal.publicEntry(row)});
      }
      if (url.pathname === '/api/snapshot') {
        const normalized = validerEtNormaliser({ referentiel: realReference, corps: body });
        if (normalized.erreurs.length) return send(res, 400, { erreur: normalized.erreurs.join(' ') });
        if (control.beforeSnapshot) await control.beforeSnapshot(body);
        if(normalized.blob.checkpoint){
          const existing=(snapshots.get(body.uuid)||[]).find(s=>s.blob.checkpoint?.id===normalized.blob.checkpoint.id);
          if(existing){
            const intent=blob=>{const copy=clone(blob);delete copy.audit?.maj;copy.checkpoint={id:copy.checkpoint.id,observation:copy.checkpoint.observation};return copy;};
            const same=require('node:util').isDeepStrictEqual(intent(existing.blob),intent(normalized.blob))&&existing.libelle===normalized.libelle;
            return same?send(res,201,composerEtat({referentiel:realReference,snapshot:existing})):send(res,409,{code:'checkpoint_reused',erreur:'Identifiant déjà utilisé.'});
          }
        }
        if ((latest(body.uuid)?.id || null) !== body.base_snapshot_id) return send(res, 409, { current: latest(body.uuid) });
        const snapshot = { id: randomUUID(), cree_le: new Date().toISOString(), libelle: normalized.libelle, blob: normalized.blob };
        snapshots.set(body.uuid, [...(snapshots.get(body.uuid) || []), snapshot]);
        if (control.snapshotDelay) await new Promise(r => setTimeout(r, control.snapshotDelay));
        return send(res, 201, composerEtat({ referentiel: realReference, snapshot }));
      }
      if (url.pathname === '/api/note') {
        const all = notes.get(body.uuid) || {};
        const previous = all[body.code] || null;
        if (previous?.texte === body.texte.trim()) return send(res, 200, { note: previous });
        const note = { texte: body.texte.trim(), revision: (previous?.revision || 0) + 1, maj_le: new Date().toISOString() };
        notes.set(body.uuid, { ...all, [body.code]: note });
        if (control.noteDelay) await new Promise(r => setTimeout(r, control.noteDelay));
        return send(res, 201, { note });
      }
    }
    const filename = url.pathname === '/suivi' ? 'suivi.html' : url.pathname === '/' ? 'spherier-v2.html' : url.pathname.slice(1);
    if (!/^[a-z0-9.-]+\.(html|js|css)$/.test(filename)) { res.writeHead(404); return res.end(); }
    const file = path.join(__dirname, '../public', filename);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': filename.endsWith('.css') ? 'text/css' : filename.endsWith('.js') ? 'text/javascript' : 'text/html' });
    const contents=fs.readFileSync(file);
    res.end(!tour&&filename.endsWith('.html')?require('./tour-helpers').withoutTour(contents.toString()):contents);
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}`, snapshots, notes, journal, tourCompletions, control, events, latest, referential: realReference };
}
module.exports = { startFixture, referential };
