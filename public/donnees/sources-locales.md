# Délibérations locales et comptes des CCAS

Deux ressources aident à chercher les justificatifs. Aucune ne crédite automatiquement une commune d’une distribution ou d’un paiement.

## Retrouver les actes à lire

Les [pistes SCDL](pistes-scdl-2025.json) proviennent du [catalogue national au schéma des délibérations](https://www.data.gouv.fr/api/1/datasets/?schema=scdl%2Fdeliberations&sort=created&page_size=100) et de six recherches complémentaires. Elles couvrent les intitulés « délibération » et « délibérations », les conseils municipaux, les CCAS et les actes réglementaires. Le catalogue ne recense pas toutes les délibérations françaises. Les communes qui n’y déposent aucun fichier peuvent elles aussi distribuer des colis.

La couverture reste très inégale. Les [délibérations des organismes adhérents de Mégalis Bretagne](https://www.data.gouv.fr/datasets/60645c94e2bfd21cdc16c0be) fournissent l’essentiel des pistes. En Centre-Val de Loire, le [fichier régional du GIP RECIA](https://www.data.gouv.fr/datasets/deliberations-des-organismes-adherents-du-gip-recia) disponible pour 2025 lors du relevé de décembre 2026 date du 27 août 2025. Les décisions ultérieures de l’année peuvent manquer. Une délibération de juin consacrée au repas des aînés et à la distribution de colis au Malesherbois est une piste mixte. L’objet seul n’établit aucun rattachement à Noël.

Le traitement examine l’objet des actes selon les [champs du SCDL](https://schema.data.gouv.fr/scdl/deliberations/). Il recherche une mention de Noël, de la fin de l’année ou des aînés à proximité d’un colis ou d’un cadeau pertinent. L’acte est rattaché au Noël cité dans son objet, sinon à celui de l’année de la séance. Les PDF de Mégalis que le registre ne cite pas encore rejoignent la [liste des actes à lire](https://github.com/retraites/colis-de-noel-des-aines/blob/main/data/actes-a-lire.json), toutes années confondues. Les pistes SCDL ne conservent que Noël 2025, seul exercice ouvert aux paiements. La lecture de la pièce reste indispensable dans tous les cas.

Chaque piste contient son identifiant stable, le code INSEE, la date de l’acte, la campagne recherchée, le type d’organisme émetteur et des indices lexicaux. L’indice `perimetreMixte` avertit que l’objet mentionne aussi une autre prestation. Ne pas attribuer aux colis un total qui comprendrait des repas, bons ou chèques.

Le champ `url` renvoie directement au PDF de Mégalis ou du GIP RECIA lorsque son adresse respecte le format documentaire attendu et correspond au SIREN de l’émetteur. Sinon il renvoie au jeu public identifié par `source`. Dans ce cas retrouver le fichier par son identifiant `ressource`, puis filtrer sa date et son émetteur. Les intitulés libres, les noms de personnes, les votes et les coordonnées ne sont pas repris.

## Lire les comptes annuels

Le [contexte des CCAS](contexte-ccas-2025.json) reprend uniquement l’agrégat « Achats et charges externes » du budget principal pour 2025. L’[OFGL](https://www.data.gouv.fr/datasets/comptes-des-ccas-cias-2018-2025) le calcule à partir des balances de la DGFiP. Il couvre de nombreuses activités du centre. Le champ `achatsChargesExternesCentimes` est en centimes d’euro. Il ne permet de déduire ni la dépense de Noël, ni le nombre de colis, ni leur prix. Une mairie peut également financer directement l’opération.

Le rapprochement utilise les neuf premiers chiffres du SIRET des organismes de l’[annuaire de l’administration](https://api-lannuaire.service-public.fr/explore/dataset/api-lannuaire-administration/) et la [correspondance communale BANATIC](https://www.data.gouv.fr/api/1/datasets/r/5d3cfdd0-00de-43fe-a5db-dffeacec6fc7). Le compte doit concerner un CCAS autonome, un code INSEE du millésime 2025 et un seul budget principal. Sont exclus les CIAS, les correspondances absentes ou ambiguës, les départements discordants et les communes associées à plusieurs budgets de centres. Aucune somme n’est répartie entre communes. L’annuaire courant peut diverger des rattachements de 2025. Les centres absents de l’export ne sont jamais comptés comme ayant effectué zéro achat.

## Reproduire et actualiser la collecte

Depuis la racine du dépôt, avec Python 3.11 ou ultérieur et sa bibliothèque standard, exécuter `python -B scripts/sources_locales.py`. Les deux exports JSON incluent les requêtes des sources et les empreintes SHA-256 des fichiers lus. Les agrégats annuels et les référentiels sont contrôlés à chaque exécution. Le script rapproche les communes et leurs CCAS par identifiant institutionnel. Il n’effectue aucune recherche de particulier et ne contacte aucun service municipal.

La collecte réutilise les CSV déjà traités lorsque leurs métadonnées, les rattachements et les règles de sélection sont inchangés. Le paramètre `--complet` force leur relecture. Le paramètre facultatif `--controle-ofgl chemin.csv` vérifie la concordance au centime avec un extrait antérieur des budgets principaux comprenant les colonnes `siren`, `ident`, `exer`, `agregat` et `montant`. Les résultats ne sont pas modifiés tant que les contrôles essentiels ne sont pas terminés.

Seules les ressources CSV des hôtes publics autorisés, sous 58 Mio, peuvent être lues. Le relevé distingue les ressources lues, indisponibles, trop grandes, hors des hôtes admis et sans les colonnes nécessaires. En cas de chevauchement de pages du catalogue, un second parcours inverse avec une autre taille de page recherche les jeux manquants. Les champs `jeux` et `totalAnnonce` permettent de repérer les écarts restants.

Les exports techniques des portails sont privilégiés pour conserver les colonnes SCDL. Un SIRET tronqué par le tableur n’est jamais reconstitué. Sur les portails qui indiquent le SIREN dans l’adresse du jeu, cet identifiant entier peut établir le rattachement si la ligne ne le contredit pas. Si seule la référence de la délibération donne l’année 2025, la date reste vide avec l’indice `anneeIdentifiant`. Les compteurs de lignes précèdent la déduplication. L’identifiant d’une piste dépend de l’émetteur communal, de la date et de la référence de l’acte, à défaut de son objet normalisé. L’option `--actes-seuls` limite l’écriture aux pistes des actes.

Si un téléchargement de Mégalis échoue temporairement, le dernier relevé contrôlé de la même ressource reste disponible. L’état `aRetenter` et le champ `reemploi` le signalent. Les autres régions peuvent être actualisées et le prochain passage réessaie la source en panne. Une disparition du catalogue, une réponse 404 ou l’absence de relevé antérieur contrôlé suspendent le remplacement. Les pièces déjà intégrées au registre restent identifiables dans `archivesValidees`.

Les jeux vivants peuvent être corrigés ou retirés. Une empreinte permet de vérifier une version, sans garantir que le producteur en conserve une copie. Pour contrôler le traitement sur des exemples synthétiques hors ligne, exécuter `python -B -m unittest discover -s tests -p test_sources_locales.py`.
