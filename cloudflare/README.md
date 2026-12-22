# Dépôt sans compte

Le [site du collectif](https://colisnoelretraites.fr/) hébergé sur GitHub Pages reste en lecture seule. Le formulaire envoie une source au Worker `colis-contributions` par HTTPS. Le Worker contrôle la commune, la source, l’année si elle est renseignée et le rattachement éventuel à une fiche. Il n’ouvre aucun lien transmis. La base D1 privée contient une seule entrée par proposition identique. La réception ne modifie pas les fiches publiques. Les nouveaux envois alimentent la file privée dédiée à Dot.

GitHub Pages redirige l’ancienne adresse du projet et le sous-domaine `www` vers `https://colisnoelretraites.fr`. Pour les dépôts et les réservations, le Worker accepte uniquement cette origine HTTPS. La configuration de production ne définit plus `ORIGINE_TRANSITOIRE`.

## Vérifier hors ligne

Depuis le répertoire `cloudflare` du projet, avec Node.js 24 ou supérieur, lancer les deux commandes suivantes. Les tests utilisent SQLite en mémoire et des clés éphémères.

```sh
node preparer.mjs
node --test worker.test.mjs relecture.test.mjs reservations.test.mjs
```

La préparation copie les modules de validation partagés et génère des index réduits dans `.gen/` à chaque déploiement. Redéployer le Worker après l’ajout de campagnes, de références au registre brut ou un changement du référentiel communal. Un marché déjà présent dans le registre brut au déploiement peut recevoir des contributions dès son intégration au site.

## Première activation du service

Choisir un sous-domaine public `workers.dev` sans nom personnel. L’adresse publique du Worker contiendra ce sous-domaine. Le compte Cloudflare doit être celui du collectif. Le dépôt GitHub ne requiert aucun jeton de l’administrateur Cloudflare pour ce service.

Pour accepter les requêtes du site, régler `vars.ORIGINE` dans `wrangler.jsonc` sur `https://colisnoelretraites.fr`, sans chemin ni barre oblique finale. Le Worker compare exactement cette valeur à l’origine du navigateur. Un sous-domaine comme `www` a une autre origine. Cette règle du navigateur ne prouve pas l’identité de l’émetteur.

Vérifier le compte avant de créer la base. La commande de création ne se lance qu’une fois. Pour une base déjà créée, retrouver son identifiant dans le tableau de bord Cloudflare.

```sh
npx wrangler@4.92.0 login
npx wrangler@4.92.0 whoami
npx wrangler@4.92.0 d1 create colis-propositions --jurisdiction eu --update-config=false
```

Remplacer `UUID_DE_LA_BASE` par l’identifiant de la base retourné à l’étape précédente. Le fichier `wrangler.local.jsonc` ainsi créé est exclu de Git. La configuration publique contient uniquement un identifiant fictif. Refaire cette étape si les paramètres de `wrangler.jsonc` changent.

```sh
node configurer.mjs UUID_DE_LA_BASE
npx wrangler@4.92.0 d1 migrations apply DB --remote --config wrangler.local.jsonc
npx wrangler@4.92.0 deploy --dry-run --config wrangler.local.jsonc
npx wrangler@4.92.0 deploy --config wrangler.local.jsonc
```

Dans la configuration de publication du site, renseigner la clé `depot` avec l’adresse HTTPS renvoyée par Wrangler suivie de `/api/propositions`. Si le service n’est pas encore actif, laisser cette clé vide pour conserver le téléchargement local des propositions. Une fois la publication effectuée, vérifier la réception depuis le formulaire en utilisant une pièce publique et contrôler la file dans D1.

## Réservation et suivi des missions

`GET /api/missions` renvoie les identifiants des missions réservées, leur date d’expiration en millisecondes et les identifiants des missions qui ont reçu une proposition non classée. L’identité des bénévoles, les clés, les avis et les pièces restent privés.

`POST /api/missions` reçoit le champ `id` ainsi qu’une action `reserver` ou `liberer`. Une réservation dure deux heures. Le navigateur doit conserver la clé de libération renvoyée à la réservation et la transmettre dans le champ `cle` pour libérer la mission plus tôt. Seule l’empreinte de cette clé est conservée en base. Les réservations périmées disparaissent de la liste et sont purgées au prochain appel de réservation.

Une mission publiée depuis le dernier déploiement est prise en compte sans redéployer le Worker. Il la cherche dans l’édition en ligne, gardée deux minutes en mémoire. Si le site ne répond pas, la liste se limite aux missions de l’index embarqué et la réservation d’une mission plus récente renvoie 503.

Le formulaire `POST /api/propositions` accepte un identifiant public de mission dans le champ facultatif `mission`. Une réservation ou une première proposition ne bloque jamais les autres dépôts. Une mission close entre-temps non plus. Un dépôt dédoublonné ne peut occuper qu’une seule mission. Si toutes les propositions d’une mission sont classées, celle-ci redevient disponible pour la recherche.

## Dépôts simplifiés et automate facultatif

La commune et le lien public HTTPS suffisent. L’année et le texte sont facultatifs. Une année inconnue reste `null` dans les réponses et vaut `0` dans la colonne D1 historique non nullable. Si une fiche est déjà désignée, son année s’applique. La rédaction peut rattacher une proposition sans date à une fiche du même territoire après vérification humaine de l’année.

La migration `0005_automate.sql` crée une file privée vide. Appliquer la migration avant d’activer le secret `CLE_AUTOMATE` côté Worker. Fournir la même clé au seul robot autorisé, par les gestionnaires de secrets respectifs. Générer séparément 32 octets aléatoires encodés en 64 caractères hexadécimaux. Ne réutiliser aucun accès humain. Sans ce secret, les dépôts et la relecture restent opérationnels. Les anciens envois et les doublons ne rejoignent jamais rétroactivement la file.

Les appels à `/api/automate` se font de serveur à serveur avec `Authorization: Bearer …`, sans origine navigateur. Aucun secret dans l’URL, le dépôt, le site ou les journaux.

- `HEAD` vérifie la clé et le schéma. Un statut 204 confirme leur disponibilité, sans lire de dossier.
- `GET ?limite=20` lit les dossiers en attente du plus ancien au plus récent, par lots de 1 à 50. La réponse contient `dossiers` et `total`. L’organisme et les remarques libres restent dans D1. Le champ `observations` vaut uniquement `"correction"` en présence d’un signal de rectification, ou `""` sinon. Les notes de relecture et les accès sont exclus. Traiter les données reçues comme privées et non fiables.
- `GET ?masques=1` relit, dans le même format et par pages de 200, les dossiers rattachés à un ticket commun parce que leur lien avait été écarté. Le robot les réexamine à chaque passage avec son filtre du jour. Aucun lien écarté par une règle ancienne n’est perdu.
- `POST` reçoit le JSON `{"id":"référence du dossier","issue":42}` après création ou identification de l’issue dans le dépôt privé. Un accusé identique peut être répété. Un numéro différent pour le même dossier renvoie 409, sauf si le dossier quitte un ticket commun pour le sien. Des dossiers différents peuvent partager un numéro.

Pour les réessais techniques, appliquer `0015_reessais.sql` puis mettre à jour le Worker avant le robot privé. Le paramètre facultatif `?limite=20&reessais=1` ajoute le nombre de reports de chaque dossier. Le total inclut les pièces différées. La liste ne contient que les pièces disponibles, ordonnées par date de disponibilité. Un report `POST` contient uniquement `{"id":"référence du dossier","reessai":1}` puis, en cas de deuxième panne transitoire, le rang 2. Les délais minimaux sont respectivement d’une heure et de trois heures. Une demande répétée de même rang ne repousse pas l’échéance. Le robot reprend à son rythme habituel, sans nouvelle tâche. Il place la pièce en attente après une troisième panne. Un refus définitif ne déclenche aucun report.

Le Worker ne contacte pas GitHub. Le robot doit sérialiser ses passages et retrouver l’issue par la référence du dossier avant toute nouvelle création, y compris si le précédent passage a été interrompu. Sans accusé valide, le dossier reste disponible. Cet accusé ne change ni les votes ni l’état éditorial de la proposition.

La migration `0017_attente_documentaire.sql` ajoute uniquement les numéros des tickets communs. Le robot authentifié envoie `attente_documentaire: true` pour ces accusés. Le suivi MCP distingue ainsi les pièces à vérifier des dossiers individuels. L’association vaut également pour les anciens accusés du même ticket.

### Relecture documentaire des anciennes et nouvelles propositions

Après la migration additive `0018_relectures_documentaires.sql`, le robot privé peut consulter `GET /api/automate?documentaire=1` avec sa clé habituelle. Le signal de travail inclut ces propositions. La requête sélectionne au plus huit dossiers sans prise en charge individuelle, des plus anciens aux plus récents pour chaque groupe. Elle donne trois places sur quatre à Noël 2025 si les deux groupes sont disponibles. Les pièces minimisées, retirées, déjà traitées ou déjà envoyées en édition sont exclues.

Le service extrait des mots d’une liste fermée et calcule une empreinte de rapprochement à partir de l’adresse sans ancre. Aucun lien soumis, nom de déposant ou texte libre ne figure dans cette liste. Le robot compare l’empreinte au registre avant de construire une fiche privée. Le numéro du ticket commun et les votes restent inchangés.

Le robot confirme la prise en charge par `POST /api/automate` avec les seuls champs `id`, `issue` et `documentaire`. Le dernier champ vaut d’abord `en_relecture`, puis `a_recouper` ou `classee`. Une demande identique est sans effet. Un numéro concurrent, une réouverture ou un résultat contradictoire provoque un conflit. Aucun avis documentaire ne suffit à publier une mesure.

### Recherche de pièces complémentaires

Appliquer `0019_suivi_complements.sql` avant la mise à jour du service privé et du classement. Les anciennes relectures `a_recouper` sont visibles dès le premier passage sans recopier les dépôts. Cette liste ne déclenche aucun nouveau passage du robot.

Le robot privé consulte `GET /api/automate?complements=1`. Il reçoit le total et les dossiers actifs, en priorité pour Noël 2025, puis par ancienneté. Chaque dossier contient uniquement les champs `id`, `issue`, `complement` et `empreinte_source`. Les pièces retirées, minimisées, traitées par la rédaction ou envoyées en édition sont exclues. Pour une recherche ou une seconde lecture en cours, l’empreinte SHA-256 de l’adresse sans ancre permet au robot d’écarter un lien identique. Elle reste interne et vaut `null` pour les dossiers en attente.

Le robot transmet à `POST /api/automate` les trois champs `id`, `issue` et `complement`. Il démarre avec `recherche` ou conserve `a_recouper`. Une preuve complémentaire passe en `seconde_lecture`. En cas de doute, le dossier revient à `a_recouper`. Seul le robot ayant vérifié la publication dans le registre après seconde lecture doit confirmer `publiee`. Cette confirmation est définitive pour ce suivi. Un renvoi identique est sans effet. Une transition incompatible ou un autre numéro de dossier entraîne un conflit. Ce canal ne modifie ni les votes, ni l’état éditorial, ni les contenus publiés.

## Passerelle d’édition

La migration `0006_edition.sql` sépare les montants publiables de la correspondance avec les dossiers privés. La référence d’édition est un UUID aléatoire. Le service ne rend public aucun dossier et ne publie rien lui-même. Les deux clés doivent être indépendantes et conservées exclusivement dans les gestionnaires de secrets des services habilités. Les appels se font en HTTPS sans origine navigateur, avec une clé dans `Authorization` au format `Bearer`.

1. L’automate privé utilise `CLE_AUTOMATE` sur `POST /api/edition` avec `id` et `depense`. La dépense doit comporter exactement sept champs. Le code INSEE, l’année et l’identifiant `fiche` désignent une campagne existante. Le code, l’année si elle est connue, la fiche si elle est précisée et l’URL `source` hors ancre doivent coïncider avec la proposition privée. Le champ `centimes` est un entier de 100 à 50 000 000, `taxe` vaut HT, TTC ou null et `page` est un entier de 1 à 150. L’URL HTTPS est transmise sans son ancre. Les paramètres libres sont refusés. L’automate reçoit `ref` et `statut`, puis accuse réception du dossier sur `/api/automate`.
2. Le service de publication utilise une autre clé, `CLE_EDITION`, générée avec 32 octets aléatoires encodés en 64 caractères hexadécimaux. `GET /api/edition` renvoie `editions`, une liste d’objets limités à `ref` et `depense`. Le paramètre facultatif `limite` accepte de 1 à 50 entrées. Après traitement, `POST /api/edition` reçoit `ref` et `statut` valant `publie` ou `conflit`. Une confirmation identique peut être répétée, la décision finale ne peut pas être modifiée par ce canal. Cette clé n’accède ni aux propositions ni aux avis.
3. L’automate privé interroge `GET /api/automate?suivi=1` avec sa propre clé. Le tableau `suivis` contient uniquement `id`, `issue` et `statut` pour les résultats finaux reliés à une issue. Plusieurs dossiers peuvent justifier la même édition. Aucune de ces étapes ne modifie les avis ni l’état de relecture d’origine.

### Retirer une édition en attente

Appliquer la migration additive `0011_retrait_edition.sql` avant de déployer le Worker. Elle crée une table privée vide sans modifier les dossiers existants. Pour vérifier le schéma sans consulter de donnée réelle, `HEAD /api/edition` avec `CLE_AUTOMATE` doit renvoyer 204 sans corps. La clé d’édition permet de vérifier séparément le canal de publication.

Le relevé `GET /api/automate?suivi=1` ajoute le tableau `attentes`. Chaque attente rattachée à une issue contient uniquement `id` et `issue`. Le tableau `suivis` conserve les résultats finaux.

Avec `CLE_AUTOMATE`, envoyer à `POST /api/edition` le seul objet `{"id":"UUID de la proposition","retrait":true}`. La réponse est 204 sans corps, y compris si le retrait a déjà eu lieu, si l’identifiant est inconnu ou si la décision est finale. Un retrait avant toute approbation bloque aussi un envoi tardif de ce dossier, avec le statut 409. Les votes, le contenu de la proposition et les décisions déjà publiées ou en conflit restent intacts.

Le retrait et le blocage sont effectués dans la même transaction. Si plusieurs dossiers justifient la même empreinte, chacun peut être retiré indépendamment. Le dernier retrait supprime l’attente et invalide sa référence. Un accusé tardif sur celle-ci reçoit 404. Une autre proposition indépendante pourra justifier ultérieurement la même dépense sous une nouvelle référence.

Le Worker ne peut pas rappeler une copie déjà lue par un service extérieur. Le service de publication doit vérifier à nouveau ses références encore en attente juste avant l’envoi à GitHub. Une publication déjà effectuée relève du circuit des corrections.

## Relais des marchés validés

Appliquer la migration isolée `0007_marches.sql` avant d’activer les scripts. Les deux clés de la passerelle d’édition restent distinctes. Les requêtes vers `/api/marches` passent en HTTPS avec `Authorization: Bearer …`, sans origine navigateur ni paramètre dans l’adresse.

- `HEAD` avec l’une des deux clés vérifie l’accès et le schéma. La réponse 204 est vide.
- `POST` avec `CLE_AUTOMATE` et `Content-Type: application/json` remplace toute la liste en une transaction. La réponse 204 est vide. En cas d’interruption le script peut renvoyer la même liste. Sérialiser les envois pour éviter de remplacer une révision récente par une plus ancienne.
- `GET` avec `CLE_EDITION` renvoie le dernier instantané complet, initialement `{"marches":[]}`. La lecture conserve la liste. Il n’y a aucun accusé de publication.

Le seul champ de premier niveau est `marches`, un tableau de 0 à 1 000 objets ayant exactement trois champs. Une liste vide efface l’instantané. En cas d’échec de la collecte, conserver l’instantané précédent en suspendant l’envoi.

- `id` est unique dans le lot et commence par `decp-` ou `boamp-`. Seules les lettres ASCII, les chiffres, le tiret et le soulignement sont autorisés, sur 250 caractères au maximum.
- `empreinte` contient 64 caractères hexadécimaux minuscules. Le Worker contrôle le format. Le script de publication doit recalculer le SHA-256 de la ligne brute et contrôler sa concordance avant toute intégration.
- `sources` contient une à trois URL HTTPS publiques distinctes de 2 048 caractères au maximum. Seule l’ancre facultative `#page=N` est acceptée. Les seuls paramètres admis sont ceux des avis BOAMP par identifiant et des références numériques `MPI-pub-` du Grand Lyon et de Marchés publics Info. Le Worker rejette les coordonnées et secrets reconnaissables. Il ne consulte pas les liens. Dot lit les documents. Les scripts vérifient leur provenance et leur concordance avec le fonds.

La taille maximale de cet envoi est de 8 Mio. Un lot invalide ou une erreur d’écriture laisse intact l’instantané précédent. La table D1 contient uniquement les décisions courantes, réparties par groupes de 100 au maximum. Elle est indépendante des propositions, des dépenses et des avis privés.

Le formulaire vérifie aussi les identifiants de `data/contrats.json` avec un index séparé limité à la commune, au département, au code INSEE et à l’année. Une personne connaissant l’identifiant d’un marché brut peut donc déposer une pièce avant sa sélection publique. Ce dépôt n’est pas une validation. Une référence inconnue ou un index inaccessible ne fait pas refuser la pièce, reçue alors avec sa commune et son année. L’index supplémentaire est réservé au formulaire. Il n’étend ni l’édition des dépenses ni les droits d’intégration de la rédaction.

## Relais des campagnes territoriales

La migration `0009_territoires.sql` crée la table indépendante `instantane_territoires`. Les scripts appellent `/api/territoires` en HTTPS, avec `Authorization: Bearer …`, sans origine navigateur ni paramètre dans l’adresse.

- `HEAD` avec l’une des deux clés vérifie l’accès et le schéma. La réponse 204 est vide.
- `POST` avec `CLE_AUTOMATE` et `Content-Type: application/json` remplace la liste entière en une transaction. La réponse 204 est vide.
- `GET` avec `CLE_EDITION` renvoie le dernier instantané JSON avec le statut 200. La lecture ne consomme aucune décision.

Le seul champ de premier niveau est `territoires`. Le corps est limité à 8 Mio pour 1 000 décisions au maximum, regroupées par lots de 100 dans D1. Chaque couple code INSEE et année est unique. Une décision comporte exactement six champs.

| Champ | Valeurs admises |
|---|---|
| `code` | Code INSEE sur cinq caractères, y compris les codes commençant par 2A ou 2B |
| `annee` | Entier de 2004 à 2099 |
| `etat` | `indice`, `annonce`, `remise` ou `partielle` |
| `organisme` | `commune`, `ccas` ou `autre` |
| `source` | URL HTTPS publique canonique de 2 048 caractères au maximum, sans ancre, secret ni coordonnées. Une page, jamais un PDF, peut porter jusqu’à huit paramètres simples |
| `page` | Entier de 1 à 9 999 pour une URL terminée par `.pdf` sans distinction de casse, ou 0 pour un article |

Un envoi volontaire de `{"territoires":[]}` efface la liste. En cas d’échec de la collecte, suspendre l’envoi. Un lot invalide ou une erreur d’écriture laisse intacte la liste précédente. Le Worker contrôle la structure et les liens sans les ouvrir. Les scripts doivent confirmer le caractère officiel de la pièce et vérifier la commune, l’année et l’état de la distribution. Aucune décision territoriale ne documente à elle seule une dépense.

## Relais des paiements validés

Appliquer la migration `0008_paiements.sql` avant d’activer les scripts. La table `instantane_paiements` est indépendante de la liste des marchés, des propositions et de la file d’édition. Les appels à `/api/paiements` passent en HTTPS avec `Authorization: Bearer …`, sans origine navigateur ni paramètre dans l’adresse. La réponse ne peut pas être mise en cache.

- `HEAD` avec l’une des deux clés vérifie l’accès et le schéma. La réponse 204 est vide.
- `POST` avec `CLE_AUTOMATE` et `Content-Type: application/json` remplace la liste entière en une seule transaction. La réponse 204 est vide. En cas d’interruption le script peut renvoyer le même lot.
- `GET` avec `CLE_EDITION` renvoie le dernier instantané au format JSON avec le statut 200. La liste est initialement vide. La lecture ne la consomme pas et ne nécessite aucun accusé de publication.

Le seul champ de premier niveau est `paiements`, un tableau de 0 à 1 000 décisions, avec une seule décision par couple commune et année, quel que soit le payeur. Chaque décision contient exactement huit champs.

| Champ | Valeurs admises |
|---|---|
| `code` | Code INSEE sur cinq caractères, y compris les codes commençant par 2A ou 2B |
| `annee` | Entier de 2004 à 2099 |
| `centimes` | Entier de 1 à 999 999 999 999 |
| `taxe` | `null`, `HT` ou `TTC` |
| `source` | URL HTTPS publique canonique de 2 048 caractères au maximum, terminée par `.pdf` sans distinction de casse, sans ancre, paramètre, secret ni coordonnées |
| `page` | Entier de 1 à 9 999 |
| `marches` | Tableau obligatoire de 1 à 40 identifiants distincts au format du relais des marchés, triés dans l’ordre ASCII croissant, ou `[]` pour une campagne identifiée sans marché associé au paiement |
| `payeur` | `commune` ou `ccas` |

Le corps est limité à 16 Mio. D1 conserve uniquement les décisions courantes, réparties par groupes de 50 au maximum. Un lot invalide ou une erreur d’écriture laisse intacte la liste précédente. Sérialiser les envois. En cas d’échec de la collecte, suspendre l’envoi. Un envoi volontaire de `{"paiements":[]}` efface la liste courante.

Pour `"marches":[]`, le Worker exige une campagne du même code INSEE et du même Noël dans son index public ou, entre deux déploiements, dans l’instantané territorial validé. Un marché seul ne suffit pas. Le script de publication doit vérifier à nouveau l’existence de la campagne sur le catalogue courant. Une liste vide ne crée aucun lien avec d’autres marchés de la commune. Le champ absent ou nul est refusé.

Sérialiser les deux transmissions. À l’ajout, envoyer les territoires avant les paiements. Pour retirer l’unique rattachement d’un paiement, actualiser les paiements avant les territoires. Les deux instantanés ont des transactions distinctes. Si la seule référence territoriale d’un paiement disparaît avant son intégration à l’index du Worker, la lecture de la liste des paiements renvoie 503 sans effacer les données. Rétablir la référence, renvoyer une liste cohérente ou redéployer le Worker à partir du catalogue actualisé.

Le Worker vérifie la structure et écarte les liens contenant des secrets ou coordonnées reconnaissables. Il n’ouvre aucun PDF. Les scripts des deux dépôts doivent vérifier la provenance publique du document, la preuve du paiement à la page indiquée et le lien avec les éventuels marchés cités. Une consultation ou une attribution seule ne démontre aucun paiement.

## Relecture privée et accès

Les clés d’accès sont des secrets personnels. Ne jamais les mettre dans une URL, une issue, un dépôt, un rapport de test ou une capture. Seule leur empreinte SHA-256 est conservée dans la base. La création du premier administrateur se fait hors de l’API par la personne chargée de la base D1. Utiliser une clé aléatoire de 32 octets représentée par 64 caractères hexadécimaux. Calculer l’empreinte SHA-256 du **texte** de cette clé. Insérer uniquement son empreinte en hexadécimal minuscule dans `relecteurs`, avec un pseudonyme, le rôle `admin`, `actif=1` et la date de création en millisecondes.

Pour les routes privées, transmettre la clé dans l’en-tête HTTP `Authorization` au format `Bearer`. Une clé correspond à une seule personne. Le collectif doit s’assurer que deux pseudonymes ne sont pas attribués à la même personne.

- `GET /api/acces` affiche les comptes à l’administration. Une nouvelle clé de relecteur est affichée uniquement lors de sa création. L’action `creer` accepte un pseudonyme de 3 à 40 caractères, lettres sans accent, chiffres, tirets ou soulignés. L’action `revoquer` désactive définitivement ce compte. Aucun accès d’administration ne peut être créé ou révoqué par l’interface.
- `GET /api/relecture` renvoie les compteurs et les dossiers. Les vues disponibles sont `file`, `attente`, `accords`, `desaccords`, `classees` et `integrees`. Un désaccord peut aussi figurer dans la file d’un arbitre ou dans les avis en attente d’un premier votant. Les filtres `commune`, `page` et `limite` permettent de cibler les dossiers.
- `POST /api/relecture` reçoit `id`, `tour`, `decision`, un motif de 10 à 1 200 caractères et le booléen `assiste` pour un vote. Les relecteurs choisissent `retenir` ou `ecarter` après vérification personnelle de la pièce. L’indication d’assistance déclare une aide à la lecture. Elle ne lance aucun service d’IA et ne remplace jamais l’avis d’une personne.
- Un seul vote par personne et par tour est possible. Les avis précédents du tour ne sont visibles qu’après le vote, ou par l’administration après clôture. Deux avis concordants suffisent. En cas de partage, une troisième personne arbitre. L’accord ne publie rien.
- L’administration peut demander `rouvrir` avec un motif sur un dossier non intégré ayant déjà été examiné. Le journal conserve les tours précédents. Une ancienne proposition retenue sans vote doit repasser par ce processus. L’action `integrer` requiert deux votes favorables et le champ `fiche` désignant une fiche existante de la même commune et de l’année correspondante si elle a été précisée. Elle constate l’intégration après publication séparée des données.

Seules les informations publiques vérifiées doivent rejoindre les fichiers du catalogue lors d’une édition ultérieure. Conserver les notes de relecture et les exports D1 en dehors du dépôt.

## Protection des dépôts

Appliquer la migration `0012_limites_depots.sql` avant de déployer le Worker. Les colonnes ajoutées sont facultatives pour les anciennes versions. Les dossiers existants conservent leurs votes et leur reçu. Les plafonds par hôte, document et page s’appliquent aux pièces enregistrées par la nouvelle version. Une panne de la base interrompt l’envoi sans le confirmer.

Le Worker refuse les liens et mentions de comptes dans les champs de texte, ainsi que les raccourcisseurs connus, certains paramètres de redirection ou d’authentification, les caractères de contrôle et les extensions de programmes courantes dans le champ du document. Il ne consulte pas ces adresses. Tout lecteur automatique doit vérifier indépendamment le domaine, la destination réseau et la réponse obtenue.

Le [lot transactionnel D1](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) vérifie les limites sur les dépôts enregistrés, tous points de présence confondus. Chaque fenêtre glisse dans le temps.

| Portée | Nouveaux dossiers admis |
|---|---|
| Ensemble du site | 90 par dix minutes et 210 par heure. À partir de 180, seuls les lieux encore absents de l’heure écoulée restent admis. |
| Hôte du document sans le préfixe www | 60 par heure |
| Commune et année | 8 par heure |
| Document, toutes pages et communes confondues | 6 par heure. Pour un lien direct vers un PDF, ce compteur regroupe les paramètres du même chemin. |
| Même document, commune, fiche, année et page | 2 par 24 heures pour conserver un complément distinct |
| File du robot lorsqu’il est activé | 480 dossiers sans accusé sur les douze dernières heures et 600 au total |

Un renvoi identique ne rouvre aucun dossier. Changer la référence de saisie, l’organisme ou la casse du texte ne crée pas une nouvelle preuve. Préciser la page avec `#page=6` permet de distinguer deux passages d’un même bulletin. Une réponse 429 de cette protection invite à conserver le brouillon. Un accusé libère une place. Les anciens dossiers sortent du compteur glissant après douze heures mais restent soumis au plafond total jusqu’à leur prise en charge. Des [seuils inférieurs pour le MCP](mcp/README.md) réservent de la capacité au formulaire.

## Confidentialité et limites

- Appliquer `0014_minimisation.sql` avant la mise à jour du Worker. La migration ajoute une date de traitement et des index. Elle ne modifie aucun texte existant.
- Le Worker retire le nom d’organisme saisi et les observations libres 90 jours révolus après un classement ou une intégration tracés dans le journal du tour en cours, ou 365 jours après réception. Une intervention de relecture datant de moins de 90 jours reporte ce retrait. Une clôture historique sans trace datée suit le délai de 365 jours. Le seul signal générique `correction` subsiste si nécessaire. Les preuves, les références, les empreintes de dédoublonnage, les dates, les votes et leurs motifs restent inchangés.
- Le retrait traite au plus 40 dossiers à chaque lecture autorisée de la file du robot ou du résumé administratif. Une interruption reporte les dossiers restants au prochain passage. Aucune tâche planifiée supplémentaire. Une alerte dans l’administration signale l’échec éventuel du dernier lot déclenché depuis cette session.
- Le résumé `GET /api/droits/resume` est réservé à l’administration active. Il renvoie le nombre de demandes sans réponse et l’ancienneté de la plus ancienne en jours révolus, sans date précise, sujet, texte ou identifiant. Le compteur est indépendant de la limite de 50 dossiers affichés. L’administration le consulte à la connexion, au retour dans l’onglet et toutes les 15 minutes tant que la page reste visible ou que les rappels locaux sont actifs.
- Sur les navigateurs compatibles, activer les rappels locaux uniquement sur un appareil privé. Après autorisation, un message générique signale une attente à l’activation ou une augmentation du compteur. Aucune clé sauvegardée et aucun abonnement à un service de notification. Le rappel ne fonctionne pas lorsque la page est fermée ou suspendue. La déconnexion le désactive pour cette session.
- Aucun compte visiteur, nom de déposant ou courriel n’est demandé. Le Worker ne lit pas les adresses IP, les cookies ni les noms de navigateur. Les journaux applicatifs sont désactivés. Les hébergeurs traitent néanmoins des données techniques pour assurer le fonctionnement de leurs services.
- La base enregistre le contenu de la proposition, une référence aléatoire, une empreinte de dédoublonnage du contenu, la date et l’état du dossier. Les textes libres peuvent contenir des renseignements personnels malgré le rejet des courriels et numéros de téléphone les plus courants. Ne jamais saisir de coordonnées ou de documents privés. Le retrait des champs libres ne supprime pas le dossier.
- Depuis la migration 0013, les demandes de confidentialité utilisent une table séparée, sans relais vers GitHub ni vers Dot. Dans la relecture, ouvrir « Demandes de confidentialité » avec un accès administrateur. Consulter régulièrement les nouvelles demandes. Il n’y a pas de notification par courriel. Une référence de contribution peut être commune à plusieurs personnes et ne constitue jamais une preuve d’identité.
- La personne qui dépose une demande conserve seule son code de consultation. Le service utilise une empreinte distincte de celles des contributions et des accès administratifs. Répondre sous un mois en principe. La réponse est définitive et reste lisible 90 jours, puis le service purge la demande à son prochain usage. Ne pas inscrire d’identité, de clé ni de donnée de tiers dans la réponse.
- Les compteurs par point de présence Cloudflare limitent les dépôts à 120 par minute et 12 par commune et année. Les autres routes ont un plafond de 1 200 appels par minute et par route. Les réservations sont limitées à 120 actions par minute. Les routes privées appliquent aussi une limite par empreinte de clé de 120 appels par minute, ou 12 pour modifier les accès. Les compteurs sont approximatifs et peuvent temporairement limiter plusieurs bénévoles d’une même commune. Une réponse HTTP 429 invite à attendre avant un nouvel essai. Ces limites ne garantissent pas l’absence d’abus.
- Une confirmation atteste uniquement de la réception. Même en cas de doublon, aucune décision de la rédaction n’est divulguée. Une erreur de réception ne doit jamais être interprétée comme un dépôt confirmé.

Voir les références Cloudflare sur [la limitation des requêtes](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) et [les commandes D1](https://developers.cloudflare.com/d1/wrangler-commands/).

## Veille des documents publics

Appliquer la migration additive `0016_veille.sql` avant activation. La clé indépendante `CLE_VEILLE_PUBLIQUE` est réservée au lecteur de la branche principale. La créer avec 32 octets aléatoires encodés en hexadécimal. Ne jamais y recopier une clé de relecture, d’édition ou d’administration.

Le lecteur ne reçoit que des codes de communes, des liens institutionnels ou des documents déjà publics, et les pages à examiner. La consultation de la liste ne consomme pas le lot. Un seul retour par lot est accepté. Le lecteur ne peut pas consulter les résultats, choisir les missions suivantes ni accéder aux contributions. Le service interne vérifie séparément le rattachement et la cohérence des résultats. Aucune découverte ne vaut autorisation de publier.

Le remplacement du lot supprime les fragments associés. Un lot de plus de 30 heures cesse d’être servi et est purgé à la prochaine relève interne. Les fichiers de travail du lecteur sont éphémères. La commande manuelle « contrôle seul » valide le canal sans contacter de site municipal. Le détecteur des contributions consulte un signal authentifié indépendant, sans contenu de dossier.
