# Sphérier des coachs

Ce dépôt contient les sources de l’évaluation des compétences, de l’espace membres et des outils qui préparent leurs publications. Les données personnelles restent dans les bases Supabase correspondantes. Les secrets, liens personnels, listes de membres, exports et paquets configurés restent hors de Git.

## Deux produits, des publications séparées

| Produit | Sources utilisées | Publication |
| --- | --- | --- |
| Lead magnet | Version historique `a335e91`, complétée par les adaptations de présentation, de fiabilité et d’orientation des membres dans `members/` | Paquet dédié préparé par `prepare:lead-magnet` |
| Membres | Interface actuelle dans `public/`, fonctions serveur et contrôles d’accès de `members/` | Paquet dédié préparé par `prepare:members` |
| Recette privée | Même interface, base et comptes de test distincts, contrôle de destination de `scripts/recette/` | Paquet dédié préparé par `prepare:recette` |

La branche `main` historique reste distincte de la branche des nouvelles sources. Ne pas fusionner toute l’interface membres dans `main` pour publier le lead magnet.

**La racine de cette branche de sources ne doit pas être publiée directement.** Sa commande de construction Netlify échoue volontairement. Les générateurs membres et recette installent dans leur paquet une commande qui vérifie son manifeste et sa destination. Cette protection de construction ne remplace pas le contrôle du paquet avant une publication manuelle qui sauterait la construction.

## Développer et vérifier

Utiliser Node 22.13 ou une version 22 plus récente, puis les dépendances verrouillées :

```sh
npm ci
npx playwright install chromium webkit
npm run test:release
npm run test:webkit
```

Ces suites utilisent des fixtures locales. Les commandes optionnelles `test:notion` et `test:prospects` concernent des intégrations externes ; elles ne font pas partie de cette recette locale.

Le test `npm run test:members:concurrency` utilise PostgreSQL jetable via Docker, avec données fictives. Les outils de sauvegarde et de surveillance dans `scripts/operations/` ont leurs propres prérequis. Une sauvegarde de données réelles ou une publication demande les accès de l’environnement explicitement choisi.

La CI ne possède aucun secret de production ni commande de déploiement. Les sources Git et la publication Netlify sont deux opérations distinctes.

Le test `npm run test:lead-magnet:postgres` vérifie les écritures concurrentes du lead magnet dans un cluster PostgreSQL 17 local jetable. Il exige les chemins absolus `SPHERIER_BACKUP_PG_BIN` et `SPHERIER_BACKUP_PG_SHARE`. Il n’accepte aucune connexion à une base distante et reste distinct du job PostgreSQL actuel de la CI.

## Préparer une publication

L’opérateur conserve les fichiers de configuration sous `.local/`, ignoré par Git. Ils désignent un environnement et une destination précis. Les identifiants de membres et les correspondances d’anciens liens restent dans cette zone privée ou dans la configuration serveur du paquet. Ne pas placer un fichier de cible contenant ces informations dans `public/`.

```sh
# Exemples de chemins privés à adapter à la destination réellement vérifiée.
npm run prepare:members -- .local/cible-membres.json
npm run prepare:recette -- .local/cible-recette.json .local/comptes-recette.json
npm run prepare:lead-magnet -- .local/source-lead-magnet.json
```

Chaque génération produit un dossier identifié avec son manifeste. Ne pas modifier ce dossier après vérification. Vérifier le site, la base, les fichiers et leurs empreintes avec les outils de `scripts/netlify/`, puis utiliser uniquement ce dossier comme source de publication. Les clés serveur viennent du gestionnaire de secrets et de la configuration privée du site ; elles ne vont jamais dans le navigateur ou dans le dépôt.

La publication suit la recette, une sauvegarde restaurable, la validation du paquet et du créneau, puis les contrôles sur le site effectivement servi. Le registre d’accès et les outils d’import distinguent la copie d’un membre de son activation. Une préparation n’ouvre pas son accès.

### Recette isolée du lead magnet

`node scripts/recette/prepare-legacy.js .local/configuration-recette-lead.json` fabrique un paquet de test à partir du même générateur que le lead magnet. La configuration contient `target` (environnement `staging`, projet Supabase, site Netlify et URL explicites), `accounts` (trois profils fictifs issus de `createAccounts`) et éventuellement `destination`. Les secrets restent dans la configuration privée de l’hébergeur.

Utiliser une base séparée portant le schéma historique et la migration `legacy-cas-v1`. Le paquet fournit `admin/fixture-accounts.sql`, qui refuse une base contenant déjà des réponses ou notes. La page `/recette.html` donne accès aux comptes fictifs. L’environnement refuse les bases de production connues, les identifiants absents de sa liste et les intégrations Notion/email. Le site Netlify doit rester privé pour la publication stable et les aperçus ; ce réglage d’hébergement est vérifié séparément du code. `test:recette` contrôle aussi l’assemblage, l’inclusion des dépendances des fonctions et ces refus, sans réseau ni données réelles.

### Contrat de sauvegarde du lead magnet

Le candidat sauvegarde chaque réponse et chaque choix de priorité, avec comparaison atomique de la version de départ. Le manifeste impose la migration dédiée `admin/lead-magnet-snapshot-cas.sql`, générée depuis `members/sql/lead-magnet-snapshot-cas.sql`. Elle doit être vérifiée et installée sur la seule base historique concernée avant les nouveaux handlers de lecture et d’écriture. Le routage depuis une archive ne dispense pas de cette migration de sauvegarde.

Avant installation, contrôler l’identité de la source, son schéma, ses droits et les autres chemins d’écriture, puis restaurer une sauvegarde dans un espace isolé. Ne pas appliquer les migrations membres complètes à la base des prospects. Les anciens clients sans version reçoivent une erreur 428 demandant un rechargement ; un conflit de version produit 409. Après installation, tout retour applicatif conserve ce contrat et les données courantes.

## Repères dans le code

- `public/` : interface, thèmes, évaluation, notes, priorités, suivi, journal et visite.
- `netlify/functions/` et modules serveur à la racine : traitements des API, intégrés dans les paquets propres à chaque environnement.
- `members/` : accès membres, import, transitions, fabrication des paquets et adaptations du lead magnet.
- `supabase/` : schéma et migrations. Aucune migration ne doit être appliquée à une base source par simple copie du dossier.
- `scripts/recette/` : fabrication de l’environnement de test et contrôle de sa destination.
- `tests/` et `design/` : tests et aperçus locaux, avec données fictives et référentiel de travail.

Les essais, reçus de sauvegarde, validations de transfert et consignes privées d’exploitation sont conservés séparément du code destiné au dépôt public.
