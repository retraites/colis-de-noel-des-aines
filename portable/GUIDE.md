# Panier public · Édition autonome

La consultation et le suivi des communes fonctionnent sans compte. Vous pouvez changer d’hébergement en recopiant les fichiers publics. Gardez une copie séparée des sources et de vos sauvegardes de rédaction.

## Choisir une formule

| Besoin | Ce que vous publiez | Comment arrivent les propositions |
| --- | --- | --- |
| Hébergement de fichiers, par exemple GitHub Pages | Le contenu du dossier `out/` ou du ZIP statique décompressé | Le visiteur télécharge un fichier à transmettre à la rédaction |
| Serveur JavaScript avec disque persistant | Le projet autonome construit, lancé avec Node.js 24 | Le formulaire dépose la proposition dans SQLite |
| Fichiers et serveur sur deux domaines | Le contenu de `out/` chez un hébergeur et le service chez un autre | Le formulaire utilise l’adresse configurée pour les dépôts |

## 1. Mettre la version statique en ligne

Si vous avez déjà l’archive statique, décompressez-la et publiez son contenu. Le fichier `index.html` doit être au premier niveau, avec les répertoires `assets`, `donnees`, `fonts` et `visuels`. Conservez le fichier `.nojekyll` pour GitHub Pages. Le site peut être placé dans un sous-dossier. Aucune réécriture d’URL n’est nécessaire.

Pour GitHub Pages, déposez ces fichiers dans la racine d’une branche de publication dédiée et sélectionnez cette branche et sa racine dans les paramètres Pages du dépôt. [Documentation GitHub Pages](https://docs.github.com/fr/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Pour tout autre hébergeur de fichiers, choisissez le même dossier comme racine publique.

Le site se consulte en HTTP ou HTTPS avec JavaScript activé. Pour un essai local, lancez `python3 -m http.server 8080 --bind 127.0.0.1 --directory out` depuis le projet construit. Ouvrez ensuite [le site local](http://127.0.0.1:8080/). Un double-clic sur le fichier HTML ne garantit pas le chargement des modules et des données.

### Recevoir les fichiers par un canal existant

Le fichier `configuration.json` publié contient par défaut deux champs vides. Vous pouvez renseigner `contact` avec une adresse de type `mailto:` ou une page HTTPS de contact pour guider la personne qui vient de télécharger son fichier. Le visiteur doit joindre lui-même sa proposition. Le formulaire ne prétend jamais qu’un fichier a été transmis si aucun serveur n’est configuré.

## 2. Reconstruire le site et actualiser les données

La distribution des sources contient son propre projet npm. Utilisez Node.js 24 et exécutez ces commandes dans le dossier contenant ce guide.

```sh
npm ci
npm run build
npm test
```

Le résultat public est dans `out/`. Pour conserver votre configuration entre deux constructions, modifiez `portable/configuration.json`. Le projet utilise React et Vite pour la compilation. L’hébergeur statique ne fait qu’envoyer les fichiers.

Les fiches de référence sont dans `data/campagnes/`, les marchés dans `data/contrats.json` et les tarifs complémentaires dans `data/tarifs-campagnes.json`. Conservez les identifiants des fiches lors d’une correction. Une nouvelle fiche a un identifiant distinct. Indiquez la pièce justificative et laissez les montants inconnus à `null`. Les champs sont décrits dans `public/donnees/dictionnaire.csv`.

Après une mise à jour éditoriale, depuis une machine avec Python 3.11 ou plus récent et les données de fuseaux horaires, exécutez les commandes suivantes.

```sh
python3 -B scripts/catalogue.py
npm run build
```

Remplacez ensemble les pages, les scripts et les données de `out/`. Une modification du seul fichier CSV ne met pas à jour l’interface. Les dossiers communaux et le carnet utilisent les pièces et le journal fournis avec l’édition. Les décisions privées de clôture restent hors du site public.

### Continuer la collecte sur la plateforme de votre choix

Séparez les deux fonctions. Le site public peut rester sur un hébergement de fichiers. La collecte tourne sur une machine disposant de Python 3.11 ou plus récent, d’un accès Internet et du fuseau Europe/Paris. Elle peut être hébergée ailleurs. Elle utilise la bibliothèque standard, sans clé obligatoire. Une copie persistante des sources conserve l’historique entre deux passages.

| Action depuis la racine du kit | Commande |
| --- | --- |
| Vérifier le fonctionnement sans réseau | `npm run test:collecte` |
| Rapprocher les documents déjà enregistrés et les fiches du registre | `python3 -B scripts/collecte/passage.py --hors-ligne` |
| Lancer le passage quotidien | `python3 -B scripts/collecte/passage.py` |
| Limiter la collecte à deux familles | `python3 -B scripts/collecte/passage.py --canal mairies --canal flux` |
| Préparer des recherches complémentaires sur les marchés sans preuve de remise | `python3 -B scripts/collecte/priorites.py --heure 8` |

Un passage examine jusqu’à 36 sites municipaux, huit sites de presse et leurs flux, des sommaires quotidiens, des plans de sites, des pages vidéo et des citations publiques. La sélection des communes tourne entre les départements. Les marchés récents sans remise confirmée sont prioritaires. Les collecteurs BOAMP, SCDL et OpenAgenda restent disponibles séparément dans `scripts/collecte/` pour les enquêtes de fond.

Le rapport `work/dernier-passage.json` distingue les lectures et les incidents. Une URL nouvelle reste une piste. Une panne générale ou une file incohérente entraîne un code de sortie non nul et bloque l’installation du nouveau relevé. Un échec isolé laisse les autres collectes avancer. Relancez la même commande pour reprendre les familles en échec. Les familles terminées, y compris les lectures partielles, attendent le jour suivant. Ne lancez pas d’autres scripts de mise à jour sur la même copie pendant un passage.

Conservez `public/donnees/collecte/`, `data/suivi-collecte.json`, `data/recherche-bilan.json` et les décisions dans `data/examens-recherche.json` avec vos sources. Le suivi quotidien est créé au premier passage en ligne réussi. Les relevés et leurs journaux sont publics dans le site construit. Ne placez aucune donnée privée dans ces fichiers.

#### Avec un planificateur classique

Voici un exemple de tâche quotidienne à 5 h 37, heure du serveur. Adaptez le dossier et vérifiez que le planificateur dispose de Python et de Node. Exécutez `npm ci` lors de l’installation. Faites surveiller le code de sortie par le planificateur.

```cron
37 5 * * * cd /srv/panier-public && python3 -B scripts/collecte/passage.py && npm test
```

Le test reconstruit `out/` et vérifie les pages et les liens. Utilisez un dossier de travail distinct de la version publique. Transférez le contenu de `out/` après réussite, selon le mode de publication de votre hébergeur. Exécutez la collecte en dehors du conteneur web minimal.

#### Avec GitHub Actions, si vous le choisissez

Le fichier [collecte.yml](portable/collecte.yml) est un modèle inactif. Dans le dépôt **des sources autonomes**, copiez-le dans `.github/workflows/collecte.yml` sur la branche par défaut et autorisez le flux à enregistrer les résultats sur cette branche. Il prévoit un lancement manuel et un passage quotidien à 4 h 37 UTC. Les résultats incluent le rapport et le site compilé. Seuls les relevés, le suivi et la file sont ajoutés au dépôt. L’étape de publication chez votre hébergeur reste à votre choix. Vérifiez le premier passage dans Actions et surveillez les interruptions de [programmation](https://docs.github.com/fr/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

### Relire les trouvailles

La rubrique **Recherches → Pièces à examiner** présente les pistes pertinentes après reconstruction. Le script `priorites.py` accepte quatre horaires de recherche. Le créneau de 2 h cible la métropole, celui de 8 h les remises à confirmer après commande ou annonce, celui de 14 h les archives et celui de 20 h l’outre-mer.

Ouvrez la source d’origine. Vérifiez la commune, l’année de remise, le public et la distribution effective. Ne comptez ni les inscriptions ni les personnes comme des colis. Laissez les quantités et montants non établis vides. Cherchez une seconde pièce en cas de doute. Avant d’ajouter une fiche, vérifiez l’absence de doublon dans le registre. Après une décision, mettez à jour les fichiers éditoriaux puis exécutez `python3 -B scripts/catalogue.py`, le passage hors ligne et `npm test`.

Les tâches de recherche et de relecture assistées du site actuel restent attachées au compte qui les exécute. Le kit automatise la découverte, le regroupement et la préparation des pistes. Pour une exploitation indépendante, la vérification éditoriale se fait dans votre propre organisation. Avant la bascule, transférez les propositions privées selon la section 4, testez un passage complet et contrôlez les résultats. Désactivez les anciennes tâches seulement lorsque le relais fonctionne.

## 3. Activer la réception sur un serveur

Cette étape est facultative. Une fois la construction terminée, `npm start` sert les pages et le formulaire sur [le port local 8080](http://127.0.0.1:8080/). Seul le répertoire `out/` est exposé. Le serveur repose sur les modules standard de Node.js 24, dont SQLite.

| Variable du serveur | Fonction |
| --- | --- |
| `HOST` et `PORT` | Écoute sur 127.0.0.1 et 8080 par défaut. Utilisez 0.0.0.0 dans un conteneur ou si l’hébergeur le demande. |
| `PANIER_URL` | Origine publique exacte du serveur avec le protocole, notamment derrière un relais HTTPS |
| `PANIER_DB` | Chemin du fichier SQLite sur un disque persistant. Par défaut `prive/redaction.sqlite` |
| `PANIER_ORIGINE` | Origine HTTPS autorisée si la page de contribution est sur un domaine distinct |

Pour séparer le site et son serveur, donnez à `depot` dans le fichier public de configuration l’URL HTTPS complète de l’API terminée par `/api/propositions`. Définissez `PANIER_ORIGINE` côté serveur sur l’origine de la page, sans chemin. Pour un déploiement commun, le serveur configure automatiquement le formulaire. L’API accepte une proposition JSON par POST, renvoie une référence et limite le nombre de demandes par adresse réseau. Derrière un relais, plusieurs visiteurs peuvent partager le même quota.

Le Dockerfile est une option. Conservez le volume de données et configurez l’adresse publique du service si vous utilisez HTTPS.

```sh
docker build -t panier-public .
docker run --rm -p 8080:8080 -v panier-redaction:/panier/prive panier-public
```

## 4. Administrer et transférer les contributions

Les commandes ci-dessous s’exécutent sur la machine qui conserve la base. Pour un conteneur, exécutez-les dans le conteneur avec le même volume. Aucun écran d’administration n’est exposé au public. Conservez les sauvegardes dans un répertoire privé hors du site, du dépôt et des fichiers synchronisés avec l’hébergeur statique.

```sh
node portable/gestion.mjs liste
node portable/gestion.mjs importer proposition.json
node portable/gestion.mjs liste a_verifier
node portable/gestion.mjs decider IDENTIFIANT retenue "Source vérifiée"
node portable/gestion.mjs exporter prive/sauvegarde-01.json
```

Remplacez IDENTIFIANT par la référence de la proposition. Les décisions possibles sont `a_verifier`, `retenue`, `classee` et `integree`. Cette dernière attend comme argument supplémentaire l’identifiant d’une fiche déjà publiée de la bonne commune et de la bonne année. Une décision ne publie jamais automatiquement un contenu. Après vérification, ajoutez ou corrigez la fiche de référence, puis reconstruisez le catalogue.

Pour transférer une rédaction existante, téléchargez le JSON privé depuis l’espace de relecture de l’ancien site, ou utilisez la commande d’export sur l’ancien serveur autonome. Importez-le avec `node portable/gestion.mjs importer sauvegarde.json` vers une base vide. Comparez les nombres de propositions et de décisions avant de changer d’adresse. Un nouvel import identique ne crée pas de doublon. Une divergence pour un identifiant existant annule l’import. Les comptes des contributeurs ne sont pas transférés.

## 5. Conserver les alertes et vérifier le changement d’adresse

Dans **Mes alertes**, récupérez d’abord les anciens suivis du compte si nécessaire, puis utilisez **Exporter mes alertes**. Sur le nouveau site, utilisez **Importer un fichier**. Cette opération est propre à chaque visiteur. Les alertes locales sont liées au profil du navigateur, à l’origine du site et à son dossier. Effacer les données du site ou fermer la navigation privée peut les supprimer.

La cloche compare les identifiants des campagnes publiées aux lectures mémorisées. Elle s’actualise lors de la visite, au retour sur l’onglet et toutes les deux minutes quand il est visible. Aucun e-mail ni aucune notification hors du site ne sont envoyés.

Avant de basculer le domaine, essayez une recherche par code postal, ouvrez une fiche et sa source, testez le téléchargement CSV, puis vérifiez l’import des alertes et le mode de dépôt choisi. Les liens autonomes utilisent des fichiers HTML et des paramètres, par exemple `commune.html?code=62099`. Les anciens liens de type `/commune/62099` nécessitent des redirections si vous souhaitez les conserver.
