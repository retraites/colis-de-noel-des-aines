# Les colis de Noël des aînés

## Collecte et publication automatisées

Chaque heure, le [contrôle de publication](.github/workflows/coherence-pages.yml) compare la révision de `main` à celle servie par GitHub Pages. Après le délai de propagation et trois lectures infructueuses du marqueur, il peut demander une seule republication par révision. La publication repasse tous les tests. Un écart persistant déclenche une erreur visible dans GitHub Actions.

Chaque jour à 03 h 17 UTC, la [collecte nationale](.github/workflows/sources.yml) relève les déclarations DECP et les avis BOAMP, les [délibérations et les comptes de CCAS](public/donnees/sources-locales.md), les compléments à l’annuaire DILA et les révisions du recensement Insee de 2023. Les rapprochements se font par identifiants institutionnels. Les différents millésimes géographiques restent distincts. Un changement de série ou de périmètre suspend l’import concerné.

Trois fois par jour, la [collecte des mairies et de la presse](.github/workflows/collecte.yml) relève les actualités des sites municipaux, par rotation, et les publications en accès ouvert. Elle n’ajoute aucune campagne. Elle alimente la [file de lecture](public/donnees/collecte/file-documentaire.json), pour toutes les années. Elle cherche aussi, commune par commune, les [anciennes pages et les anciens bulletins gardés par Internet Archive](public/donnees/collecte/pages-archivees.json) qui montrent un colis à un Noël encore absent du registre. Un relevé que l’intégration n’a pas publié est gardé trente jours. Le passage suivant reprend ses pistes sans en retirer aucune.

La [veille des mairies](.github/workflows/veille-publique.yml) ouvre par lots tous les sites officiels, puis leurs bulletins et leurs comptes rendus. Elle cherche un document par Noël avant d’en lire un second. Elle ne relève que l’adresse et la page où un même passage réunit le colis, Noël et les aînés.

Les [avis à relire](data/marches-a-relire.json) et les [délibérations à lire](data/actes-a-lire.json) orientent les recherches. Seule la lecture d’une pièce peut conduire à une nouvelle fiche ou à une dépense attestée. Un doute abaisse le niveau affiché, « indice » ou « annonce ». Les totaux annuels des CCAS ne sont jamais imputés aux colis. Une source inaccessible est réessayée séparément. Le registre conserve ses dernières données vérifiées.

La [rectification des dépenses](.github/workflows/rectifications.yml) exige deux avis concordants, un nouveau justificatif officiel et une fiche de départ inchangée. Elle conserve le montant antérieur dans la trace de correction. Les cas ambigus restent hors publication.

[Consulter le registre](https://colisnoelretraites.fr/) · [Proposer une source](https://colisnoelretraites.fr/contribuer.html) · [Méthode](https://colisnoelretraites.fr/methode.html)

Notre collectif citoyen recense les colis de Noël distribués aux aînés et retraités par les collectivités françaises. Les fiches précisent le public concerné, les quantités, les coûts connus et les pièces qui les établissent.

## Contester une donnée ou réutiliser le registre

Consultez la [charte éditoriale](https://colisnoelretraites.fr/charte.html). Pour [signaler une erreur](https://colisnoelretraites.fr/contribuer.html?correction=1), indiquez la commune et le lien public du justificatif. Précisez si possible l’année, la page et la correction demandée. Utilisez le [formulaire confidentiel](https://colisnoelretraites.fr/confidentialite.html#demande) pour vos droits sur vos données personnelles.

Le collectif applique la [Licence Ouverte 2.0](https://www.data.gouv.fr/pages/legal/licences/etalab-2-0) aux seules données du registre qu’il est habilité à placer sous cette licence. Cette mention ne cède aucun droit sur les documents sources, les marques, les visuels ou le code. Les données de tiers gardent leurs propres conditions de réutilisation. La [notice téléchargeable](https://colisnoelretraites.fr/donnees/licence.txt) donne un exemple d’attribution avec le nom du collectif, l’adresse du site et la date de mise à jour du catalogue. Utilisez la date de l’édition que vous reprenez.

## Chercher ou vérifier une preuve avec son agent IA

1. [Choisir une mission](https://colisnoelretraites.fr/missions.html). Consultez les sources déjà examinées et réservez une recherche pendant deux heures.
2. Copiez la consigne dans votre agent, puis ouvrez le document et vérifiez le passage cité. Vous pouvez [déposer un lot de résultats](https://colisnoelretraites.fr/missions.html#lot) sans compte.
3. Une proposition individuelle peut se limiter à la commune et au lien public. Le [site du collectif](https://colisnoelretraites.fr/) et les données de la branche principale de ce dépôt constituent le registre de référence. Les dossiers de travail sont privés.

Le [guide de contribution](CONTRIBUTING.md) explique le format des preuves. Les [instructions pour les agents](AGENTS.md) et le [fichier public des missions](https://colisnoelretraites.fr/donnees/missions.json) permettent de répartir les recherches. Ne publiez jamais de clé ni de correspondance privée sur GitHub.

Le [répertoire de liens pour les agents](https://colisnoelretraites.fr/llms.txt) rassemble les consignes, les fichiers de données et le journal des vérifications.

## Participer sans compte

Cherchez votre commune. Sur une fiche existante, choisissez « Soumettre une source ». Indiquez l’adresse publique du document. Si vous les connaissez, précisez l’année et la page. Pour un prix, précisez le format, la fiscalité quand elle est connue et la différence entre budget, commande et dépense.

La lecture se fait en privé, avec l’aide de Dot. Une page publique qui atteste les colis suffit pour une campagne, quelle que soit l’année. Une dépense n’est ajoutée que si un PDF officiel en donne le total payé, après contrôle de la page et des données de la commune. Ne joignez aucun renseignement privé. Lorsque la réception en ligne est indisponible, le bouton de téléchargement conserve la proposition sur votre appareil. Seul un accusé de réception confirme un envoi.

## Données

- [Campagnes](public/donnees/campagnes.csv) et [tarifs par formule](public/donnees/tarifs.csv)
- [Avis et lots de marché](public/donnees/marches.csv)
- [Actualisation du 16 décembre](public/donnees/methode-marches.md) et [scripts de contrôle](scripts/marches). Les bilans DECP et BOAMP conservent les dates, les empreintes des fichiers et les limites des rapprochements.
- [Population de 65 ans ou plus par commune](public/donnees/population-65-plus.csv) et [provenance Insee](public/donnees/population-65-plus-source.json). La commande `python -B scripts/population_seniors.py --help` décrit la régénération et la vérification à partir des archives du recensement 2023.
- [Dictionnaire des champs](public/donnees/dictionnaire.csv)

Les comptes annuels d’un CCAS ne suffisent pas à établir le coût de ses colis. Une valeur absente reste inconnue. Les montants des accords-cadres et les plafonds demeurent séparés des dépenses constatées.

## Développement

GitHub Pages publie le site à la racine de [colisnoelretraites.fr](https://colisnoelretraites.fr/). Conserver les liens relatifs pour que la version portable fonctionne aussi dans un sous-dossier. Utiliser Node.js 24 ou plus et Python 3.11 ou plus. Sous Windows, activer le mode UTF-8 de Python pour les sous-processus de collecte.

```sh
npm ci --ignore-scripts
npm test
python3 -B -m unittest discover -s tests -p 'test_*.py'
```

Le dossier de publication est `out/`. Pour une modification de campagne, conserver son identifiant, relire les justificatifs puis lancer `python3 -B scripts/catalogue.py` et les tests. Les vérifications GitHub Actions sont lancées à chaque proposition de modification du code et à chaque mise à jour de la branche principale. Seule la branche principale est publiée.

## Contrôler le site avec Lighthouse

Lancer [le contrôle dans GitHub Actions](https://github.com/retraites/colis-de-noel-des-aines/actions/workflows/lighthouse.yml) avec « Run workflow ». Chaque exécution produit des tableaux pour le mobile et l’ordinateur. Ils couvrent les pages publiques, des exemples de fiches et les pages sans sélection. Un score sous 100 ou une mesure incomplète signale le contrôle en échec. La publication du registre reste indépendante.

Pour rechercher un effet du premier chargement, lancer une seconde fois le contrôle en choisissant l’ordre « inverse ». Les URL, le profil Lighthouse et le seuil restent identiques. Conserver les deux relevés et comparer en particulier la première et la dernière page.

Pour mesurer en local avec Chrome installé, exécuter ces commandes depuis la racine du dépôt. Le navigateur ouvre le **site en ligne** avec un profil temporaire. Ajouter des noms de page à la commande de mesure, par exemple `index missions relecture`, pour limiter le contrôle. La synthèse et les relevés restent dans `work/lighthouse/`.

```sh
npm install --prefix work/lighthouse --ignore-scripts --no-save --no-audit --no-fund lighthouse@13.5.0 chrome-launcher@1.2.3
node scripts/lighthouse.mjs
node scripts/lighthouse.mjs --bureau
```

## Réception des sources

Le [service Cloudflare](cloudflare/README.md) reçoit les formulaires sans compte dans une base de relecture privée. Le site et les données publiques sont indépendants de ce service. Le formulaire ne demande ni identité ni coordonnées. Les hébergeurs traitent les requêtes réseau. Les échanges publics sur GitHub sont associés aux pseudonymes de leurs auteurs.

Après le déploiement du service, définir la variable de dépôt GitHub Actions `DEPOT_PUBLIC` avec l’URL complète du point de réception et relancer le workflow de publication. Le fichier public de configuration ne contient que des adresses publiques. Conserver les identifiants de déploiement, les propositions brutes et les fichiers de modération hors du dépôt. Actualiser le service avec le catalogue si les identifiants des fiches changent.

Voir également le [guide des autres modes d’hébergement](portable/GUIDE.md).
