# Marchés des paniers de Noël et de fin d’année

Les achats retenus concernent les paniers de Noël et de fin d’année destinés aux aînés et aux retraités. La sélection porte sur l’objet du marché, le lot et sa description. La date de notification seule ne suffit pas. Si un contrat regroupe plusieurs fêtes, seuls les lots rattachables à Noël ou à la fin de l’année figurent au registre. Le [manifeste de contrôle](marches-manifeste.json) donne les effectifs par catégorie et l’empreinte du registre publié.

## Actualisation du 16 décembre 2026

Le relevé reprend les 1 731 notices et lots du fonds initial. La recherche sur les 3 400 023 lignes du fichier consolidé de Colmo, les déclarations du ministère et les avis du BOAMP ajoute 15 références au fonds. Les doublons sont rapprochés sur l’acheteur, le titulaire, l’objet, la durée et les dates. Les identifiants anciens restent disponibles lorsque le producteur modifie sa déclaration.

Le registre passe de 852 à 863 références. Six attributions et quatre consultations de 2026 sont retrouvées dans des publications antérieures. Le rapprochement de la procédure toulousaine 24VC0245AOO avec [l’avis 25-136004](https://www.boamp.fr/telechargements/FILES/PDF/2025/12/25-136004.pdf) permet de réintégrer une attribution de 2025. Les 175 001 € HT déclarés sur douze mois et le plafond de 253 500 € figurent dans une même fiche. Aucun montant payé pour Noël 2025 n’en est déduit.

Treize références déjà publiées ont été enrichies, dont la consultation de Martigues désormais assortie d’un résultat d’attribution. Les trois déclarations repérées après le 6 décembre à Drancy et Canteleu attendent une preuve de la période festive. Sur les 2 822 avis parus du 8 au 16 décembre au BOAMP, aucun des sept nouveaux intitulés repérés ne correspond aux colis de Noël des aînés.

Le [bilan DECP](marches-decp-2026-12-16.json) et le [bilan BOAMP](marches-boamp-2026-12-16.json) détaillent les ressources, critères, empreintes et limites. Sur les 507 pistes BOAMP identifiées avant rapprochement, six ont rejoint les sources du fonds. Les [501 autres avis](collecte/boamp.json) demeurent des pistes documentaires.

## Réintégrations après relecture

Lorsque l’intitulé ne suffit pas, Dot examine les pièces publiques de l’achat et les publications de la collectivité. Seuls les avis explicitement retenus peuvent rejoindre le registre. Le contrôle automatique rapproche la référence du fonds, la commune, le lot, les dates, le montant et les justificatifs. Il écarte les décisions contradictoires, les doublons et les dossiers dont les liens ne peuvent pas être publiés. Le texte privé de la relecture reste confidentiel.

Les fiches ainsi retrouvées portent une note de rapprochement. Une publication municipale peut confirmer le public d’une opération sans préciser la part du marché consacrée aux aînés. La fiche conserve le montant et la période du contrat. Les campagnes, le coût des distributions et les ratios par habitant restent inchangés. Le [manifeste](marches-manifeste.json) distingue ces réintégrations du relevé initial.

### Paiements documentés

Dot recherche séparément une pièce publique qui donne le total payé pour les colis de Noël des aînés. Le contrôle automatique recoupe la commune, le payeur, le millésime et les éventuelles références de marché avec la page du PDF. Les plafonds, crédits votés, montants mandatés et règlements partiels restent exclus. Une année sans justificatif conserve un montant inconnu.

Les [paiements en CSV](paiements.csv) et [en JSON](paiements.json) associent chaque total en centimes à une commune et à un Noël. Les références des marchés permettent de remonter aux lots concernés. Si aucun marché n’a pu être rattaché à la dépense, le champ `marches` vaut `[]` en JSON. Le registre accepte alors le paiement uniquement si une campagne du même code INSEE et de la même année est déjà publiée.

Le total est affiché dans le dossier communal et complète la fiche lorsqu’une seule distribution du même payeur est identifiée sans montant. Il faut alors compter cette dépense une seule fois dans les deux fichiers. Les montants des contrats restent ceux des sources d’origine.

Un marché regroupant plusieurs saisons exige une ventilation attestée dans le fonds du site. Le relais ne transmet aucun prix. À Clamart, [l’avis 25-3529, pages 1 et 2](https://www.boamp.fr/telechargements/FILES/PDF/2025/01/25-3529.pdf#page=2) sépare le plafond provisoire du lot de décembre de celui du printemps. La fiche de Noël conserve uniquement le premier.

Un marché dont le public, la période ou le lot restent incertains fait l’objet d’une recherche complémentaire. Dot cherche une nouvelle pièce, par exemple un avis d’attribution, une délibération du CCAS ou le programme municipal de la même campagne. Le contrôle vérifie que le complément se rapporte au premier examen et apporte une source nouvelle. Deux pages d’un même PDF ou deux présentations du même avis ne constituent qu’une pièce. Les incertitudes non levées restent hors du registre.

## Ce que les pièces établissent

Un avis de consultation décrit le besoin de l’acheteur. Une notification renseigne sur l’attribution d’un contrat à un fournisseur. Les bons de commande, mandats, factures et bilans de distribution permettent d’établir les dépenses exécutées et les volumes remis. Plusieurs lots peuvent concourir à la même opération. Un plafond pluriannuel peut couvrir plusieurs distributions. Ces particularités rendent l’addition générale des montants ininterprétable. Une campagne peut apparaître dans les fiches de distribution et dans les pièces de son marché.

## Ressources réutilisées

| Ressource | Apport | Limite |
| --- | --- | --- |
| [Données essentielles consolidées par Colibre / Colmo](https://www.data.gouv.fr/datasets/donnees-essentielles-de-la-commande-publique-consolidees-format-tabulaire) | Identifiants de marché et d’acheteur, dates de notification, lots, titulaires, montants, origine des déclarations et localisation du siège | La donnée d’attribution peut être modifiée par un avenant. Le lieu du siège peut différer des communes desservies. |
| [Données du ministère de l’Économie](https://data.economie.gouv.fr/explore/dataset/decp-2022-marches-valides/) | Vérification de l’enregistrement à partir du SIRET de l’acheteur, de l’identifiant du contrat et de sa date | Les profils d’acheteur et les générations de schémas ont des couvertures différentes. |
| [Archives des données ministérielles](https://data.economie.gouv.fr/explore/dataset/decp-v3-marches-valides/) et [fichier enrichi historique](https://data.economie.gouv.fr/explore/dataset/decp_augmente/) | Raccordement aux anciennes notifications | Le nom des colonnes et la représentation des modifications ont évolué. |
| [BOAMP / DILA](https://www.boamp.fr/pages/donnees-ouvertes-et-api/) | Avis identifiés par un numéro stable. Les avis peuvent préciser les destinataires, les modalités des lots, les prix et les quantités prévus. | Les consultations, les attributions et les rectificatifs correspondent à des étapes différentes. Certains achats de faible montant échappent à ce canal. |
| [Code officiel géographique de l’Insee, édition 2026](https://www.insee.fr/fr/information/8740222) | Identification des communes et reprise des arrondissements municipaux dans la commune mère | Une nomenclature de territoires ne renseigne pas sur l’existence d’une opération. |

Le fichier Colibre a été produit le 6 décembre 2026. Le modèle repris de ce projet identifie un lot par l’acheteur, l’identifiant local du marché et le code CPV. Les sources complémentaires restent accessibles dans chaque fiche. La documentation technique ministérielle détaille les montants à renseigner, la durée de référence et le régime des accords-cadres. [Guide des données essentielles, ministère de l’Économie](https://www.economie.gouv.fr/files/files/media-document/FT_publication_donnees_essentielles_commande_publique.pdf)

## Extraction et rapprochements du fonds initial

1. Recherche dans les objets de marché des formes « colis », « coffret », « panier » et « corbeille », au singulier et au pluriel. La présélection Colibre examine également le terme « gourmandise ». Sur le flux Colibre, l’import conserve les notifications initiales identifiées par la valeur zéro du champ de modification et applique la date d’arrêt à la notification et à la publication.
2. Sélection des objets et des acheteurs pertinents par des critères de texte portant sur les paniers garnis, la dimension festive, les destinataires ou les prestations sociales. Le filtre retient aussi les ingrédients intégrés aux lots nommément associés à une opération. Les objets identifiables de voirie, électricité, propreté ou logistique sans rapport avec une distribution sont écartés. Certains montants portent sur la préparation ou des fournitures associées. Le libellé et l’étendue du lot en précisent le périmètre.
3. Rapprochement de 721 notifications avec les enregistrements ministériels. L’acheteur, l’identifiant et la date doivent correspondre. Lorsqu’une valeur monétaire est renseignée, le rapprochement exige également la concordance du montant. Les liens ministériels combinent ces clés.
4. Regroupement des cotitulaires par identifiant de lot. Les doublons présentent un objet identique ou très proche, le même acheteur, la même date, le même montant et la même durée. Les noms de titulaires doivent être compatibles. Des doublons résiduels restent possibles lorsque deux déclarants distinguent différemment les dates ou les lots.
5. Pour approfondir les années et territoires sans attribution DECP retenue, l’import sélectionne une pièce BOAMP pertinente par commune et par année. Il donne la priorité à un résultat accompagné d’un élément d’attribution, puis aux valeurs documentées et à la date. Un avis antérieur explicitement lié peut être conservé comme pièce de la même procédure. Cette règle prudente peut laisser d’autres marchés ou consultations distincts hors du corpus. Plusieurs avis détaillés ont été rapprochés manuellement avec des notifications déjà présentes.
6. Rattachement des collectivités communales au code Insee. Pour les acheteurs couvrant plusieurs communes, le champ de commune reste vide, sauf preuve d’une opération locale.
7. Sélection des lots dont l’objet, les bénéficiaires ou l’extrait de l’avis désignent les personnes âgées ou retraitées. Un lot réservé à un autre public est écarté même si la procédure comprend aussi des colis pour les aînés. Un lot commun à plusieurs publics peut couvrir des dépenses pour l’ensemble des bénéficiaires. L’archive des scripts d’extraction décrit le fonds initial, avant cette sélection.

## Lecture des champs

| Champ | Interprétation |
| --- | --- |
| `id`, `org`, `title` | Identifiant stable de la ligne, organisme acheteur et objet publié. Le titre peut être raccourci à l’affichage. |
| `city`, `code`, `dept`, `region`, `scope` | Commune ou libellé de territoire, code Insee communal si applicable, code départemental et région de rattachement. Pour une collectivité supra-communale, `scope` précise l’échelle. |
| `year`, `date`, `stage` | Pour les DECP, date de notification initiale. Pour le BOAMP, date de parution de la pièce consultée. Le millésime découle de cette date. |
| `amount`, `amountKind`, `tax` | Valeur en euros, qualification de la valeur et assiette fiscale explicite. Exemples de qualifications possibles : montant notifié, plafond par période, estimation et borne haute d’estimation. |
| `amountMin`, `amountAnnualMax` | Minimum et plafond annuel lorsque ces clauses sont documentées. |
| `q`, `unit` | Quantité chiffrée et qualificatif textuel de cette quantité, par exemple « colis estimés à commander ». Une distribution effective demande une pièce distincte. |
| `qMin`, `qMax` | Fourchette contractuelle documentée. |
| `unitPrice`, `unitPriceMin`, `unitPriceMax`, `unitTax` | Prix unitaire ou bornes du prix unitaire, avec régime fiscal. Une opération avec plusieurs profils de colis peut présenter les prix de chaque profil dans la note. |
| `period`, `supplier`, `audience` | Durée du marché, titulaire et précision sur le public lorsqu’elle a été extraite. |
| `sources`, `note` | Liens vers les pièces, producteurs, dates et repères de lecture. Les notes comprennent notamment les conditions, anomalies et divergences documentaires. |

Les valeurs absentes sont conservées sous la forme `null` ou par absence d’un champ supplémentaire. Les montants anormalement faibles (moins de 100 € pour un marché complet), très élevés (plus de 8 000 000 €) ou signalés par la source ont été laissés en note lorsqu’ils ne pouvaient être qualifiés de façon fiable. Aucun coût par panier n’a été déduit automatiquement de la division d’un plafond par un nombre de colis.

## Précédents et contrôle des limites

L’enquête nationale ASCO de la DREES estimait, pour 2014, la fréquence des colis de fin d’année selon la taille de la commune. La proportion allait de 34 % des communes de moins de 500 habitants à 70 % de celles de plus de 10 000 habitants. Cet indicateur de prévalence ne fournit pas de série budgétaire nominative pour chaque commune. [DREES, Les prestations attribuées par les communes, p. 60](https://drees.solidarites-sante.gouv.fr/sites/default/files/2021-03/9-17_0.pdf)

La chambre régionale des comptes a publié à Douai un tableau croisant cinq exercices et trois publics, avec le nombre des colis, leur montant total et leur coût moyen. Cette structure permet d’étudier les catégories de bénéficiaires et de repérer des écarts de totalisation. Le contrôle porte sur un CCAS déterminé. [Chambre régionale des comptes, Douai, tableau p. 10](https://www.ccomptes.fr/sites/default/files/EzPublish/NPR201511.pdf#page=10)

Pour le lot traditionnel à domicile à Limoges, le BOAMP précise un plafond de 200 000 € HT par période et une valeur estimée de 600 000 € HT pour l’ensemble de la durée. L’avis décrit neuf mois initiaux et deux prolongations possibles de douze mois, alors que la fiche de données essentielles indique 36 mois. Les deux pièces restent accessibles. [BOAMP, avis 24-93374, sections 2 et 6](https://www.boamp.fr/telechargements/FILES/PDF/2024/08/24-93374.pdf#page=2)

À Boulogne-sur-Mer, la consultation de 2024 donne des plafonds TTC de 180 000 € et 15 000 € pour deux publics. La déclaration d’attribution reprend les mêmes valeurs numériques dans le champ général des montants HT. La fiche signale cet écart et retient l’assiette explicitement écrite dans l’avis pour les plafonds. [BOAMP, avis 24-35244, section 5](https://www.boamp.fr/telechargements/FILES/PDF/2024/03/24-35244.pdf#page=2)

## Couverture et réutilisation

L’indexation par mots-clés peut manquer des intitulés génériques ou de simples achats de denrées sans mention de leur destination. Les lots, petites commandes, dons en nature, achats groupés ou achats passés directement auprès d’un commerçant peuvent laisser des traces dans les documents municipaux. Les absences du registre constituent des lacunes documentaires. Tout bilan annuel doit conserver séparément le coût exécuté, les quantités réellement remises et les informations relatives aux achats.

Sources ouvertes réutilisées avec mention de leurs producteurs et de la date d’extraction. Le jeu consolidé de Colmo est diffusé sous Licence Ouverte 2.0. Les données ouvertes du ministère, de la DILA et de l’Insee restent soumises aux conditions précisées par leurs producteurs. [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/)
