# Veille nationale sur les marchés de colis

Le relevé courant ajoute des pistes à [la liste à relire](../../data/marches-a-relire.json). Cette liste est visible sur GitHub pour la relecture. Le site ne présente une fiche de cette liste qu’après une décision contrôlée associant son identifiant, son empreinte et les justificatifs. Le relevé ne modifie ni `data/contrats.json` ni les exports en ligne. Il ne prouve aucune remise et aucun paiement.

## Relever les sources officielles

Depuis la racine du dépôt, avec Python 3.11 ou plus, exécuter les deux sources séparément pour conserver les résultats disponibles si un service est en panne.

```sh
python3 -B scripts/marches/actualiser.py --telecharger --source decp
python3 -B scripts/marches/actualiser.py --telecharger --source boamp
python3 -B scripts/marches/actualiser.py --verifier
```

Le contrôle final compare la liste à celle de la révision Git courante. Il refuse tout retrait, toute modification et tout déplacement d’une ancienne ligne. Les nouveaux lots sont ajoutés à la fin, en commençant par 2025, puis par année décroissante, code INSEE et identifiant. Le fichier contient un tableau de fiches au format de `data/contrats.json`. Les preuves déjà approuvées restent dans `data/marches-valides/`. Un changement de leur fiche d’origine invalide leur empreinte.

Le relevé interroge les [déclarations nationales validées](https://data.economie.gouv.fr/explore/dataset/decp-2022-marches-valides/) et le [BOAMP](https://www.boamp.fr/explore/dataset/boamp/). Les requêtes recherchent les colis, paniers, coffrets et corbeilles dans l’objet. Le script reprend les notifications et parutions depuis janvier 2025, y compris les déclarations publiées tardivement. Les dates sont celles des marchés. Elles ne datent pas la distribution. Ce passage ne reconstruit pas tout l’historique Colibre.

Le rapprochement communal utilise le SIREN municipal de BANATIC, les SIRET d’acheteurs déjà identifiés dans le fonds historique et, pour les avis, les noms et départements concordants. Les acheteurs ambigus, les avis annulés et les résultats sans attribution identifiable restent hors de la liste. Une correction de la source ne remplace jamais une ligne existante. Les références antérieures à 2025, les modifications et les achats aux intitulés trop génériques demandent un examen distinct. La relecture doit vérifier les lots et les éventuels doublons entre consultation, résultat et déclaration.

## Rejouer sans réseau

L’option `--simuler` interdit toute écriture. Pour réutiliser les relevés historiques, désigner le dossier parent qui contient `actualisation-decp/decp-2022-marches-valides.json` et `actualisation-boamp/cache/` avec `banatic.csv` et les lots triennaux produits par le collecteur BOAMP.

```sh
python3 -B scripts/marches/actualiser.py --cache ../ --jusquau 2026-12-16 --simuler
python3 -B -m unittest discover -s tests -p '*marches*.py'
```

# Contrôle historique du 16 décembre 2026

Le fichier `data/contrats.json` conserve les avis et les attributions, y compris les références en attente de preuve. Le site publie la sélection calculée par `scripts/catalogue.py`. Les fichiers de travail doivent rester hors du dépôt.

## Rejouer le relevé

Depuis la racine du dépôt, ces commandes préparent la base historique et les propositions de mise à jour dans des répertoires voisins. Le premier appel écrit le fichier de départ en UTF-8 sans dépendre de l’encodage du terminal.

```sh
python -c "import pathlib,subprocess; pathlib.Path('../contrats-avant-1612.json').write_bytes(subprocess.check_output(['git','show','d792b25e9b3abdfe6c17086ca3abe101e5685889:data/contrats.json']))"
python -B scripts/marches/decp.py --travail ../actualisation-decp --base ../contrats-avant-1612.json --telecharger
python -B scripts/collecte/boamp.py --registre ../contrats-avant-1612.json --communes public/donnees/communes.json --jusquau 2026-12-16 --cache ../actualisation-boamp/cache --sortie ../actualisation-boamp/boamp.json
python -B scripts/marches/boamp.py --dossier ../actualisation-boamp --base ../contrats-avant-1612.json --telecharger
```

Le téléchargement des déclarations consolidées représente environ 444 Mo. Pour relire les fichiers déjà téléchargés, omettre `--telecharger` dans les deux scripts de ce dossier. Le cache des lots de collecte BOAMP est distinct. Les sources distantes peuvent évoluer ou disparaître. Les empreintes des extractions et les limites sont détaillées dans les deux bilans de l’édition.

## Du fonds au registre

Les fichiers `ajouts.json` et `corrections.json` de chaque source se rapprochent par identifiant stable. Le 16 décembre, les deux relevés ajoutent 15 références et en enrichissent 28. Une autre relecture complète la fiche toulousaine `decp-213105554000172525V3_15897300` à partir de la [pièce 25-136004](https://www.boamp.fr/telechargements/FILES/PDF/2025/12/25-136004.pdf) et de la déclaration ministérielle 2525. Les deux pièces restent attachées au même identifiant. Le champ `audience` conserve la mention du public âgé décrite par l’acheteur. Les scripts de contrôle laissent ces décisions dans le fonds versionné.

Après rapprochement, régénérer les exports et identifier les avis BOAMP restant à instruire.

```sh
python -B scripts/catalogue.py
python -B scripts/collecte/boamp.py --registre data/contrats.json --communes public/donnees/communes.json --jusquau 2026-12-16 --cache ../actualisation-boamp/cache --sortie ../actualisation-boamp/boamp-apres.json
```

Le bilan BOAMP décrit le premier passage. La collecte publiée est celle du second passage, après le rattachement de six avis. Les dates de relève sont celles des exécutions. Pour la comparaison, utiliser les identifiants, les champs des avis et les empreintes des lots.
