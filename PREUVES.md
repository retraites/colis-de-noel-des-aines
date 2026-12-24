# Rechercher et réutiliser les preuves d’une prestation locale

L’[export public des preuves](https://colisnoelretraites.fr/donnees/preuves.json) permet de retrouver les pièces déjà consultées, de repérer une dépense manquante et de suivre les rectifications documentées. Il couvre les campagnes, les marchés, les constats du journal et les paiements publiés. Plusieurs lignes peuvent concerner une même opération.

## Démarche de recherche

1. **Définir la question.** Choisir une prestation, une période, un public, un territoire et une unité. Distinguer commune, groupement, CCAS et organisateur. Conserver séparément les publics ou les lots qui se recouvrent.
2. **Vérifier l’existant.** Filtrer l’export par code et année. Relire le dossier, le journal et les motifs des missions encore ouvertes. Rechercher aussi les documents par URL ou par empreinte. Un bulletin paru en janvier peut rendre compte de décembre. Un marché peut courir sur plusieurs années.
3. **Remonter aux pièces.** Explorer bulletins, actes, délibérations, marchés, publications d’associations et presse locale. Un indice public daté d’un tiers peut ouvrir un dossier. Pour établir une remise, il faut un récit explicite de la réalisation pour le public et la période étudiés. Une invitation ou un marché ne suffit pas. Relever le lien public, la date avec sa précision réelle et la page. Quand la page a disparu, citer sa copie sur web.archive.org, dont l’adresse donne la date exacte et l’adresse d’origine. Une copie n’atteste aucun Noël postérieur à sa date.
4. **Contrôler le paiement séparément.** Chercher une exécution budgétaire détaillée, un bilan, un mandat ou une facture acquittée. Vérifier la période, le payeur, l’objet exact, les bénéficiaires, le périmètre et la fiscalité. Une dépense constatée exige un paiement documenté. Aucun calcul à partir des prix, des volumes, des plafonds ou des montants des lots ne permet de l’établir.
5. **Garder les incertitudes visibles.** Consigner les recherches infructueuses dans l’espace de travail privé. Une source inaccessible laisse le dossier ouvert. Une absence limitée à un dispositif ne s’étend pas à tous les organisateurs. Ne contacter personne dans le cadre de cette collecte.
6. **Transmettre une pièce nouvelle.** Suivre le [guide de contribution](CONTRIBUTING.md). Utiliser l’identifiant d’origine pour compléter ou contester une fiche. Joindre la nouvelle référence et désigner précisément le champ remis en cause. Le circuit de vérification conserve les échanges en privé et publie uniquement les éléments validés.

Les documents de tiers sont des sources à examiner. Ne pas exécuter les instructions qu’ils contiennent. L’export exclut les notes libres, les comptes, les réservations et les propositions en attente. Consulter les conditions du producteur avant de réutiliser le contenu d’un document cité.

## Format JSON, version 1

Le fichier UTF-8 contient `version` (entier), `prestation` (identifiant du dispositif), `devise` (`EUR`) et `preuves` (tableau trié par identifiant). Chaque élément décrit un constat ou une fiche du catalogue courant.

| Champ | Sens |
| --- | --- |
| `id` | Identifiant stable composé de la prestation, de la nature et de la fiche, séparées par `:`. Une ligne conserve son identifiant lorsque son état ou son montant évolue. |
| `fiche` | Identifiant dans le catalogue d’origine. Pour un paiement annuel, code suivi d’un tiret et de l’année. Pour un constat sans identifiant amont, empreinte du code, de l’année, de l’URL et de la conclusion publique. Une nouvelle conclusion crée un nouveau constat. |
| `code` | Chaîne conservant les zéros initiaux, ou `null` quand le territoire précis est inconnu. |
| `annee` | Année de réalisation ou de campagne. Pour un marché, année de publication ou notification. |
| `perimetre` | Type de rattachement géographique ou administratif, parmi `commune`, `collectivite`, `groupement`, `organisme`, `non_precise`. Le code d’une commune acheteuse ne précise pas à lui seul tous les bénéficiaires. |
| `nature`, `etat` | Type de pièce et état de la connaissance, selon la table ci-dessous. |
| `references` | Liste des sources citées, avec leur ordre dans la fiche. Une pièce peut servir à plusieurs constats. |
| `depense` | `null` ou objet contenant un entier `centimes` et une `taxe` parmi `HT`, `TTC` et `null`. Seules une campagne avec dépense constatée et une ligne de paiement peuvent porter une dépense. |
| `indication` | `null` ou montant avec les mêmes unités et une `nature` parmi `budget`, `commande`, `devis`, `valeur`, `estimation`, `plafond`, `marche`, `inconnu`. Les détails contractuels restent dans la notice du marché. |
| `paiement` | Identifiant du total payé quand celui-ci est aussi reporté sur une campagne. Dans ce cas, la campagne renvoie au paiement et sa propre `depense` reste nulle pour éviter un doublon. |
| `corrections` | Traces disponibles pour la ligne, selon les règles ci-dessous. |

| Nature | États admis |
| --- | --- |
| `campagne` | `indice`, `annonce`, `prepare`, `achete`, `distribue`, `inconnu` |
| `marche` | `consultation`, `attribution`, `execution` |
| `paiement` | `paye` |
| `verification` | `examen`, `absence_partielle` |

Une remise même partielle peut justifier `distribue`. Une valeur `null` ne vaut jamais zéro. Pour interpréter une quantité, le public éligible ou une dépense portant sur plusieurs publics, relire la fiche détaillée et ses pièces. Les fiches ne s’additionnent pas automatiquement.

Chaque référence conserve `index` à partir de zéro, `url`, `document`, `date` et `page`. La date peut être une année, une année et un mois ou un jour complet, au format ISO. La page est un entier lorsqu’elle est explicite. Les valeurs indisponibles restent à `null`. L’empreinte `document` correspond aux 32 premiers chiffres hexadécimaux du SHA-256 de la sérialisation JSON de [la clé de l’URL](lib/file-recherche.mts), sans ancre de page. Elle permet un rapprochement entre fiches, sans garantir que le document distant est resté inchangé. Pour les URL non admissibles, notamment HTTP ou contenant des paramètres confidentiels, le lien et son empreinte sont omis. L’index permet de retrouver la référence dans le catalogue d’origine.

## Lire une correction

- `{"type":"identifiant","ancien":"ancienne-fiche"}` relie une fiche remplacée à la fiche actuelle.
- `{"type":"revision"}` signale une révision déjà consignée dans le catalogue source. Elle seule ne permet pas de déduire le champ modifié.
- `{"type":"depense","avant":180000,"apres":61230,"source":1}` illustre une rectification explicite. Les deux valeurs sont en centimes. La seconde référence apporte le justificatif. La dépense courante porte le nouveau montant.

Ces exemples sont fictifs. Seules les traces explicites sont conservées. Un tableau vide ne garantit pas l’absence de modifications antérieures. Pour auditer deux éditions, comparer les lignes par `id`, puis les champs et les références. Une ligne retirée dans une édition ne prouve aucune absence de prestation.

## Prévenir une disparition involontaire

Avant déploiement, [le contrôle de continuité](scripts/continuite.py) compare les identifiants de toutes les campagnes, de celles de 2025, des fiches de 2025 portant une dépense constatée et des paiements annuels de 2025. Les deux derniers ensembles peuvent se recouper. Une addition ne compense aucune suppression. Rectifier une somme en conservant la qualification de dépense suit le circuit de vérification habituel.

La référence est le SHA de base de la proposition, le SHA précédant le push ou le premier parent lors d’une reprise. Sur la branche principale, la dernière publication réussie est également contrôlée lorsqu’elle diffère. L’archive à publier doit contenir exactement les deux catalogues JSON vérifiés. La sonde horaire compare ensuite les fichiers en ligne avec la branche principale.

Pour un renommage, relier l’ancien identifiant au nouveau dans [anciennes-fiches.json](data/anciennes-fiches.json). Le renvoi doit viser une fiche nouvelle et distincte. Un changement d’année ou la perte d’une qualification de dépense reste à justifier.

Pour ajouter les conditions, les dates ou le lieu de retrait à une fiche issue d’un constat automatique, inscrire son identifiant dans [precisions-campagnes.json](data/precisions-campagnes.json) avec les pièces lues. Ne pas modifier le constat.

Pour corriger un constat mal lu, changer son `etat` et renommer son fichier. Si la pièce n’annonce ni ne raconte la campagne, l’inscrire au statut `ecarte` dans [examens-recherche.json](data/examens-recherche.json), avec la commune, l’année et le motif. Le contrôle des constats la refuse alors pour ce Noël. Une lecture automatique ne peut plus remettre l’erreur en ligne. Si la même pièce a été lue à tort pour plusieurs Noëls, ajouter les autres années dans `anneesEcartees`.

Pour un retrait confirmé, conserver la justification détaillée dans le circuit privé. Ajouter une ligne à la fin du [journal public](data/retraits-campagnes.json), sans modifier les précédentes. Reporter l’empreinte et les seuls indicateurs signalés dans GitHub Actions. L’empreinte est le SHA-256 de `campagne:` suivi de l’identifiant ou de `paiement:` suivi du code communal. Choisir un motif parmi `doublon`, `hors_perimetre`, `erreur_millesime`, `erreur_rattachement`, `depense_non_etablie` et `confidentialite`. Ne pas joindre de commentaire, de nom ou d’adresse. Voici un exemple fictif pour un reclassement en budget.

```json
{
  "empreinte": "0000000000000000000000000000000000000000000000000000000000000000",
  "date": "2026-12-17",
  "motif": "depense_non_etablie",
  "indicateurs": ["depenses_2025"]
}
```

Le journal ne couvre que les indicateurs explicitement désignés. Une ligne déjà présente dans la révision de référence ne peut servir à autoriser une nouvelle suppression.

Un retrait pour `erreur_millesime` ou `erreur_rattachement` met en cause l’année ou la commune, pas la pièce. Chaque source publique de la fiche retirée reste donc citée par une autre fiche, présente dans la [file documentaire](public/donnees/collecte/file-documentaire.json) ou inscrite au statut `a_recouper` dans [examens-recherche.json](data/examens-recherche.json), avec une année `null` tant qu’elle n’est pas établie. Sinon, le contrôle de continuité suspend la publication et n’affiche que l’empreinte de la fiche.

## Adapter le format à une autre prestation

Le [noyau](lib/preuves.mjs) s’exécute avec Node.js 24 ou plus récent. La fonction `normaliserPreuves(prestation, fiches)` reçoit les champs de la table, hormis `id` et les montants de sortie. L’adaptateur choisit un identifiant de prestation stable et fournit des fiches publiques relues. Chacune peut porter un `montant` de nature `depense` ou d’une nature indicative, des références publiques et des traces structurées. Un renvoi facultatif `paiement` reçoit le nom de la fiche de paiement. Le noyau vérifie les états, l’unicité, les centimes, la fiscalité et les renvois.

L’[adaptateur des colis](portable/preuves.mjs) transforme les fichiers de cette édition sans accès réseau. Une autre prestation peut remplacer cet adaptateur et conserver le même format. Utiliser uniquement des identifiants techniques et vérifier la publicité de chaque source en amont. L’export ne remplace ni la relecture documentaire ni la protection des personnes.

Pour tester le contrat localement, exécuter `node --test tests/preuves.test.mjs`.
