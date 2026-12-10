'use strict';

// Historical lead-magnet behaviour, real public reference, fictional data in RAM.
// This preview has no credentials and never connects to Notion or Supabase.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { applyDesign, assets } = require('../members/lead-magnet-design');
const { applyClient: applyReliability, assets: reliabilityAssets } = require('../members/lead-magnet-client');
const { createHandler } = require('../members/legacy-snapshot-handler');
const ROOT = path.resolve(__dirname, '..');
const BASELINE = 'a335e91e5db5dfdab2f0620aa4aed9ef6849997a';
const USER = '00000000-0000-4000-8000-000000000097';
const historical = name => execFileSync('git', ['show', BASELINE + ':' + name], { cwd: ROOT, encoding: 'utf8' });

async function startPreview({ port = 0 } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-lead-design-'));
  for (const file of ['snapshot-v2.js', 'supabase-client.js', 'club.config.js', 'ouverture-v2.js']) fs.writeFileSync(path.join(scratch, file), historical(file));
  const snapshotBaseline = historical('snapshot-v2.js');
  fs.writeFileSync(path.join(scratch, 'snapshot-v2.js'), require('../members/lead-magnet-priorities').applySnapshot(snapshotBaseline, snapshotBaseline));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(scratch, 'node_modules'), 'dir');
  const model = require(path.join(scratch, 'snapshot-v2.js'));
  const reference = JSON.parse(fs.readFileSync(path.join(ROOT, 'design/2026-10-23-couleurs/reference.json')));
  reference.bookingUrl = '/reservation-apercu';
  const original = historical('public/spherier-v2.html');
  const visualAssets = {...assets(), ...reliabilityAssets()};
  let snapshot = null;
  const snapshots = [], snapshotGates = [], pendingGates = new Set();
  const clone = value => JSON.parse(JSON.stringify(value));
  const snapshotHandler = createHandler({
    getReferential: async () => reference,
    model: { ...model, async ecrireSnapshotV2({ clientId, libelle, blob, baseSnapshotId }) {
      // The compare and append run together, without an await between them.
      // PostgreSQL locking itself is covered by lead-magnet-concurrency.js.
      if ((snapshot?.id || null) !== baseSnapshotId) throw Object.assign(Error('Fixture CAS conflict'), { status: 409 });
      snapshot = { id: randomUUID(), client_id: clientId, cree_le: new Date().toISOString(), libelle, blob: clone(blob) };
      snapshots.push(clone(snapshot));
      return clone(snapshot);
    } },
    limiter: { depasse: () => false }, clientIp: () => '127.0.0.1',
  });
  // Node-only fixture controls. No HTTP endpoint can change transport behaviour.
  const holdNextSnapshot = ({ afterCommit = false, loseResponse = false } = {}) => {
    let arrive, release, finish;
    const arrived = new Promise(resolve => { arrive = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    const finished = new Promise(resolve => { finish = resolve; });
    const gate = { afterCommit, loseResponse, arrive, held, release, finish };
    snapshotGates.push(gate); pendingGates.add(gate);
    return { arrived, release, finished };
  };
  const notes = {}, events = [];
  const send = (res, status, value, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.end(type === 'application/json' ? JSON.stringify(value) : value);
  };
  const previewPage = source => source.replace('</head>', `<style>.preview-label{position:relative;z-index:40;padding:10px 20px;background:#2d3a2e;color:#fffdf9;font:14px/1.5 sans-serif;display:flex;gap:18px;flex-wrap:wrap;align-items:center}.preview-label a{color:inherit}.preview-label strong{margin-right:auto}</style></head>`).replace(/(<body\b[^>]*>)/, `$1<nav class="preview-label" aria-label="Comparaison visuelle"><strong>Aperçu local du lead magnet · données fictives</strong><a href="/avant?c=${USER}">Avant</a><a href="/?c=${USER}">Nouvel habillage</a><a href="/">Formulaire d’accès</a></nav>`);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (['/', '/avant', '/spherier-v2.html'].includes(url.pathname)) return send(res, 200, previewPage(url.pathname === '/avant' ? original : applyReliability(applyDesign(original), original)), 'text/html');
      const filename = url.pathname.slice(1);
      if (Object.hasOwn(visualAssets, filename)) return send(res, 200, visualAssets[filename], filename.endsWith('.css') ? 'text/css' : 'text/javascript');
      if (url.pathname === '/reservation-apercu') return send(res, 200, '<p>Aperçu local : aucune réservation effectuée.</p>', 'text/html');
      if (url.pathname === '/api/referential') return send(res, 200, reference);
      if (url.pathname === '/api/state') {
        if (url.searchParams.get('uuid') !== USER) return send(res, 403, { erreur: 'Utilise uniquement le compte fictif de cet aperçu.' });
        const ack = url.searchParams.get('ack');
        if (ack !== null && !model.estUuidV4(ack)) return send(res, 400, { erreur: 'Identifiant de confirmation fictive invalide.' });
        // Both values are captured synchronously, with no await between reads.
        const current = snapshot;
        const acknowledged = ack === null ? undefined : snapshots.find(row => row.blob.client_save_id === ack.trim().toLowerCase()) || null;
        return send(res, 200, { ...model.composerEtat({ referentiel: reference, snapshot: current }), notes,
          ...(ack === null ? {} : { acknowledged }) });
      }
      if (req.method === 'POST') {
        let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 2000000) return send(res, 413, {}); }
        const body = JSON.parse(raw || '{}');
        if (url.pathname === '/api/prospect-event') return send(res, 202, { ok: true });
        if (url.pathname === '/api/access') return send(res, 202, { ok: true, message: 'Aperçu local : aucun email envoyé.' });
        if (body?.uuid !== USER) return send(res, 403, { erreur: 'Compte fictif requis.' });
        events.push({ path: url.pathname, body });
        if (url.pathname === '/api/snapshot') {
          const gate = snapshotGates.shift();
          if (gate && !gate.afterCommit) { gate.arrive(); await gate.held; }
          const result = await snapshotHandler({ httpMethod: req.method, body: raw, headers: {} });
          if (gate?.afterCommit) { gate.arrive(); await gate.held; }
          if (gate) { pendingGates.delete(gate); gate.finish({ statusCode: result.statusCode }); }
          if (gate?.loseResponse) { res.destroy(); return; }
          return send(res, result.statusCode, JSON.parse(result.body));
        }
        if (url.pathname === '/api/note') {
          const note = { code: body.code, texte: String(body.texte || '').trim(), maj_le: new Date().toISOString(), supprimee: !body.texte };
          if (note.texte) notes[body.code] = note; else delete notes[body.code];
          return send(res, 200, { note });
        }
      }
      return send(res, 404, { erreur: 'Route absente de cet aperçu.' });
    } catch { send(res, 400, { erreur: 'Requête invalide dans l’aperçu.' }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const close = async () => {
    for (const gate of pendingGates) gate.release();
    server.closeAllConnections(); await new Promise(r => server.close(r)); fs.rmSync(scratch, { recursive: true, force: true });
  };
  return { server, close, url: `http://127.0.0.1:${server.address().port}`, user: USER, reference, notes, events,
    holdNextSnapshot, snapshots, latestSnapshot: () => clone(snapshot) };
}

if (require.main === module) startPreview().then(instance => {
  console.log(`Aperçu lead magnet : ${instance.url}/?c=${instance.user}`);
  process.on('SIGTERM', () => instance.close().then(() => process.exit()));
}).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { startPreview };
