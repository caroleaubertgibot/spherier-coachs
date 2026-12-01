'use strict';
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const { validateTarget: validateMembers, UUID } = require('../../members/runtime');
const { validateTarget: validateStaging } = require('../recette/runtime');
const hash = data => createHash('sha256').update(data).digest('hex');

function verifyPackage(directory) {
  const root = fs.realpathSync(directory);
  const manifestBytes = fs.readFileSync(path.join(root, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  if (!UUID.test(manifest.buildId || '') || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) throw Error('Manifeste invalide');
  let kind;
  if (manifest.kind === 'members-production') {
    validateMembers(manifest.target);
    if (manifest.target.hosting !== 'netlify') throw Error('Paquet membres Netlify requis');
    kind = 'members';
  } else if (manifest.target?.environment === 'staging') {
    validateStaging(manifest.target);
    if (manifest.target.hosting) throw Error('Paquet recette Netlify requis');
    kind = 'staging';
  } else if (manifest.kind === 'lead-magnet-handoff' && manifest.source?.siteUrl === 'https://spherier-coachs.netlify.app') {
    kind = 'lead-magnet';
  } else throw Error('Type de paquet inconnu');
  for (const [file, expected] of Object.entries(manifest.files)) {
    if (!file || file.includes('\\') || path.posix.normalize(file) !== file || path.isAbsolute(file) || file.split('/').includes('..') || !/^[a-f0-9]{64}$/.test(expected)) throw Error('Chemin ou empreinte invalide');
    const location = path.join(root, file);
    const real = fs.realpathSync(location);
    if (real !== location || !fs.lstatSync(location).isFile()) throw Error('Lien symbolique interdit dans le paquet');
    if (hash(fs.readFileSync(location)) !== expected) throw Error('Paquet modifié : ' + file);
  }
  // A correct manifest is insufficient if an extra private file was accidentally
  // added under public/ or functions/ after verification.
  for (const folder of ['public', 'netlify/functions']) {
    const visit = relative => {
      for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
        const file = path.posix.join(relative, item.name);
        if (item.isSymbolicLink()) throw Error('Lien symbolique dans les fichiers à publier');
        if (item.isDirectory()) visit(file);
        else if (!Object.hasOwn(manifest.files, file)) throw Error('Fichier non prévu dans la publication : ' + file);
      }
    };
    visit(folder);
  }
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  if (!/^\s*publish\s*=\s*"public"\s*$/m.test(toml) || !/^\s*functions\s*=\s*"netlify\/functions"\s*$/m.test(toml)) throw Error('Répertoires de publication incorrects');
  if (Object.keys(manifest.files).some(file => /^public\/(?:\.env|.*config\.json|manifest\.json|admin\/)/.test(file))) throw Error('Fichier privé dans la partie publique');
  return { root, kind, buildId: manifest.buildId, manifestSha256: hash(manifestBytes), target: manifest.target || manifest.source, filesVerified: Object.keys(manifest.files).length };
}
if (require.main === module) {
  try { console.log(JSON.stringify(verifyPackage(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { verifyPackage };
