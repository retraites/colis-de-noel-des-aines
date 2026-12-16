# Dépôt sans compte

Le site sur GitHub Pages reste en lecture seule. Le formulaire envoie une source au Worker `colis-contributions` par HTTPS. Le Worker contrôle la commune, l’année, le public, la source et le rattachement éventuel à une fiche. Il n’ouvre aucun lien transmis. La base D1 privée contient une seule entrée par proposition identique. Un dépôt ne modifie ni une fiche ni le dépôt GitHub.

## Vérifier hors ligne

Depuis le répertoire `cloudflare` du projet, avec Node.js 24 ou supérieur, lancer les deux commandes suivantes. Les tests utilisent SQLite en mémoire et des clés éphémères.

```sh
node preparer.mjs
node --test worker.test.mjs relecture.test.mjs reservations.test.mjs
```

La préparation copie les modules de validation partagés et génère un index réduit des fiches et des missions dans `.gen/`. Les fichiers de ce répertoire sont régénérés à chaque déploiement. Redéployer le Worker après l’ajout de nouvelles fiches ou un changement du référentiel communal pour qu’il reconnaisse les nouveaux identifiants.

## Première activation du service

Choisir un sous-domaine public `workers.dev` sans nom personnel. L’adresse publique du Worker contiendra ce sous-domaine. Le compte Cloudflare doit être celui du collectif. Le dépôt GitHub ne requiert aucun jeton de l’administrateur Cloudflare pour ce service.

La configuration ne permet les requêtes des navigateurs que depuis `https://retraites.github.io`. Pour un autre hébergement, régler `vars.ORIGINE` dans `wrangler.jsonc` sur l’origine HTTPS, sans chemin ni barre oblique finale. Toutes les pages d’un même domaine GitHub Pages partagent cette origine. Cette règle du navigateur ne prouve pas l’identité de l’émetteur.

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

Le formulaire `POST /api/propositions` accepte un identifiant public de mission dans le champ facultatif `mission`. Une réservation ou une première proposition ne bloque jamais les autres dépôts. Un dépôt dédoublonné ne peut occuper qu’une seule mission. Si toutes les propositions d’une mission sont classées, celle-ci redevient disponible pour la recherche.

## Relecture privée et accès

Les clés d’accès sont des secrets personnels. Ne jamais les mettre dans une URL, une issue, un dépôt, un rapport de test ou une capture. Seule leur empreinte SHA-256 est conservée dans la base. La création du premier administrateur se fait hors de l’API par la personne chargée de la base D1. Utiliser une clé aléatoire de 32 octets représentée par 64 caractères hexadécimaux. Calculer l’empreinte SHA-256 du **texte** de cette clé. Insérer uniquement son empreinte en hexadécimal minuscule dans `relecteurs`, avec un pseudonyme, le rôle `admin`, `actif=1` et la date de création en millisecondes.

Pour les routes privées, transmettre la clé dans l’en-tête HTTP `Authorization` au format `Bearer`. Une clé correspond à une seule personne. Le collectif doit s’assurer que deux pseudonymes ne sont pas attribués à la même personne.

- `GET /api/acces` affiche les comptes à l’administration. Une nouvelle clé de relecteur est affichée uniquement lors de sa création. L’action `creer` accepte un pseudonyme de 3 à 40 caractères, lettres sans accent, chiffres, tirets ou soulignés. L’action `revoquer` désactive définitivement ce compte. Aucun accès d’administration ne peut être créé ou révoqué par l’interface.
- `GET /api/relecture` renvoie les compteurs et les dossiers. Les vues disponibles sont `file`, `attente`, `accords`, `desaccords`, `classees` et `integrees`. Un désaccord peut aussi figurer dans la file d’un arbitre ou dans les avis en attente d’un premier votant. Les filtres `commune`, `page` et `limite` permettent de cibler les dossiers.
- `POST /api/relecture` reçoit `id`, `tour`, `decision`, un motif de 10 à 1 200 caractères et le booléen `assiste` pour un vote. Les relecteurs choisissent `retenir` ou `ecarter` après vérification personnelle de la pièce. L’indication d’assistance déclare une aide à la lecture. Elle ne lance aucun service d’IA et ne remplace jamais l’avis d’une personne.
- Un seul vote par personne et par tour est possible. Les avis précédents du tour ne sont visibles qu’après le vote, ou par l’administration après clôture. Deux avis concordants suffisent. En cas de partage, une troisième personne arbitre. L’accord ne publie rien.
- L’administration peut demander `rouvrir` avec un motif sur un dossier non intégré ayant déjà été examiné. Le journal conserve les tours précédents. Une ancienne proposition retenue sans vote doit repasser par ce processus. L’action `integrer` requiert deux votes favorables et le champ `fiche` désignant une fiche existante de la même commune et de l’année correspondante. Elle constate l’intégration après publication séparée des données.

Seules les informations publiques vérifiées doivent rejoindre les fichiers du catalogue lors d’une édition ultérieure. Conserver les notes de relecture et les exports D1 en dehors du dépôt.

## Confidentialité et limites

- Aucun compte visiteur, nom de déposant ou courriel n’est demandé. Le Worker ne lit pas les adresses IP, les cookies ni les noms de navigateur. Les journaux applicatifs sont désactivés. Les hébergeurs traitent néanmoins des données techniques pour assurer le fonctionnement de leurs services.
- La base enregistre le contenu de la proposition, une référence aléatoire, une empreinte de dédoublonnage du contenu, la date et l’état du dossier. Les textes libres peuvent contenir des renseignements personnels malgré le rejet des courriels et numéros de téléphone les plus courants. Ne jamais saisir de coordonnées ou de documents privés. Les dossiers restent en base jusqu’à leur suppression par l’équipe.
- Les compteurs par point de présence Cloudflare limitent les dépôts à 120 par minute et 12 par commune et année. Les autres routes ont un plafond de 1 200 appels par minute et par route. Les réservations sont limitées à 120 actions par minute. Les routes privées appliquent aussi une limite par empreinte de clé de 120 appels par minute, ou 12 pour modifier les accès. Les compteurs sont approximatifs et peuvent temporairement limiter plusieurs bénévoles d’une même commune. Une réponse HTTP 429 invite à attendre avant un nouvel essai. Ces limites ne garantissent pas l’absence d’abus.
- Une confirmation atteste uniquement de la réception. Même en cas de doublon, aucune décision de la rédaction n’est divulguée. Une erreur de réception ne doit jamais être interprétée comme un dépôt confirmé.

Voir les références Cloudflare sur [la limitation des requêtes](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) et [les commandes D1](https://developers.cloudflare.com/d1/wrangler-commands/).
