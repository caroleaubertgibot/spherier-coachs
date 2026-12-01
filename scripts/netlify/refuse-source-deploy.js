'use strict';

// The development tree contains handlers for more than one product. Publishing
// it directly would bypass the membership/environment wrappers of a prepared
// package. No environment flag may turn this source tree into a release.
process.stderr.write(
  'Publication directe des sources du Sphérier refusée.\n' +
  'Prépare un paquet pour la destination voulue avec prepare:members, ' +
  'prepare:recette ou prepare:lead-magnet, puis vérifie ce paquet avant publication.\n' +
  'Ne relie pas cette branche au déploiement automatique du lead magnet.\n'
);
process.exitCode = 1;
