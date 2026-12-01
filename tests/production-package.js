// Build the actual Netlify handlers, without the staging wrappers or any secrets.
// This check never deploys and never calls a remote service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const expected = ['access', 'history', 'journal', 'note', 'prospect-event', 'referential', 'refresh', 'snapshot', 'state', 'timeline', 'tour'];

function localAsset(value) {
  if (/^(?:https?:|data:|#)/i.test(value)) return;
  const pathname = value.split(/[?#]/)[0];
  const file = path.resolve(publicDir, pathname.replace(/^\//, ''));
  assert(file.startsWith(publicDir + path.sep), `Ressource hors du site public : ${pathname}`);
  assert(fs.statSync(file).isFile(), `Ressource manquante : ${pathname}`);
}

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'spherier-production-package-'));
  try {
    for (const page of ['spherier-v2.html', 'suivi.html']) {
      const html = fs.readFileSync(path.join(publicDir, page), 'utf8');
      for (const [, asset] of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi)) localAsset(asset);
    }
    const config = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
    assert.match(config, /publish\s*=\s*"public"/);
    const redirects = new Map([...config.matchAll(/\[\[redirects\]\]([\s\S]*?)(?=\[\[|$)/g)].map(([, block]) => [
      block.match(/from\s*=\s*"([^"]+)"/)?.[1], block.match(/to\s*=\s*"([^"]+)"/)?.[1],
    ]));
    assert.equal(redirects.get('/'), '/spherier-v2.html');
    assert.equal(redirects.get('/suivi'), '/suivi.html');
    for (const name of expected) assert.equal(redirects.get('/api/' + name), '/.netlify/functions/' + name);

    const { zipFunctions } = await import('@netlify/zip-it-and-ship-it');
    const entries = await zipFunctions(path.join(root, 'netlify/functions'), scratch, { basePath: root, archiveFormat: 'none' });
    assert.deepEqual(entries.map(entry => entry.name).sort(), expected);
    for (const entry of entries) {
      for (const input of entry.inputs) {
        const relative = path.relative(root, input);
        assert(!/(^|[/\\])(?:\.local|\.env(?:\.[^/\\]+)?|\.git|tests|design)([/\\]|$)/.test(relative), `Fichier privé ou de test dans ${entry.name}`);
      }
      // Load each artifact from its own directory with a clean environment.
      // Missing shared modules fail here instead of on the first member request.
      execFileSync(process.execPath, ['-e', `
        const assert = require('node:assert/strict');
        const blocked = () => { throw new Error('Appel réseau interdit pendant le contrôle du paquet'); };
        global.fetch = blocked;
        for (const module of ['node:http', 'node:https']) {
          require(module).request = blocked; require(module).get = blocked;
        }
        assert.equal(typeof require(process.argv[1]).handler, 'function');
      `, path.join(entry.path, entry.entryFilename)], {
        cwd: entry.path, env: { PATH: process.env.PATH, CLUB: 'coachs' }, stdio: 'pipe', timeout: 15000,
      });
    }
    const referenceFiles = entries.find(entry => entry.name === 'referential').inputs.map(file => path.relative(root, file));
    for (const file of ['markers-first-person.js', 'data/markers-first-person.json']) assert(referenceFiles.includes(file), `${file} absent du référentiel empaqueté`);
    console.log('Paquet Netlify de production : 11 fonctions chargées sans secrets ni réseau, ressources des deux pages, routes et marqueurs présents, fichiers privés exclus : OK');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
