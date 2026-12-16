# Contrôle des marchés du 16 décembre 2026

Le fichier `data/contrats.json` conserve les avis et les attributions, y compris les références en attente de preuve. Le site publie la sélection calculée par `scripts/catalogue.py`. Les fichiers de travail doivent rester hors du dépôt.

## Rejouer le relevé

Depuis la racine du dépôt, ces commandes préparent la base historique et les propositions de mise à jour dans des répertoires voisins. Le premier appel écrit le fichier de départ en UTF-8 sans dépendre de l’encodage du terminal.

```sh
python -c "import pathlib,subprocess; pathlib.Path('../contrats-avant-1612.json').write_bytes(subprocess.check_output(['git','show','45061c0bde70e2a238c69b7973b13540f77b8636:data/contrats.json']))"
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
