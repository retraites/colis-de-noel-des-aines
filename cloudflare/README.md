# Dépôt sans compte

Le site sur GitHub Pages reste en lecture seule. Le formulaire envoie une source au Worker `colis-contributions` par HTTPS. Le Worker contrôle la commune, l’année, le public, la source et le rattachement éventuel à une fiche. Il n’ouvre aucun lien transmis. La base D1 privée contient une seule entrée par proposition identique. Un dépôt ne modifie ni une fiche ni le dépôt GitHub.

## Vérifier hors ligne

Depuis le répertoire `cloudflare` du projet, avec Node.js 24 ou supérieur, lancer les deux commandes suivantes. Le test utilise SQLite en mémoire.

```sh
node preparer.mjs
node --test worker.test.mjs
```

La préparation copie les modules de validation partagés et génère un index réduit des fiches dans `.gen/`. Les fichiers de ce répertoire sont régénérés à chaque déploiement. Redéployer le Worker après l’ajout de nouvelles fiches ou un changement du référentiel communal pour qu’il reconnaisse les nouveaux identifiants.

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

## Relecture privée

Le Worker ne propose aucun accès public aux dossiers. Utiliser la console de la base D1 sur Cloudflare ou la commande ci-dessous depuis un poste privé, en dehors des journaux de GitHub Actions.

```sh
npx wrangler@4.92.0 d1 execute DB --remote --config wrangler.local.jsonc --command "SELECT id, commune, annee, organisme, source, observations, fiche FROM propositions WHERE etat='a_verifier' ORDER BY cree LIMIT 25"
```

Vérifier manuellement la source. Pour retenir une contribution, remplacer `ID_DU_DOSSIER` par sa référence dans la commande suivante. Utiliser `classee` pour écarter une proposition. Réserver `integree` aux dossiers dont la publication a été vérifiée.

```sh
npx wrangler@4.92.0 d1 execute DB --remote --config wrangler.local.jsonc --command "UPDATE propositions SET etat='retenue' WHERE id='ID_DU_DOSSIER' AND etat='a_verifier'"
```

Seules les informations publiques vérifiées doivent rejoindre les fichiers du catalogue lors d’une édition ultérieure. Conserver les notes de relecture et les exports D1 en dehors du dépôt.

## Confidentialité et limites

- Aucun compte visiteur, nom de déposant ou courriel n’est demandé. Le Worker ne lit pas les adresses IP, les cookies ni les noms de navigateur. Les journaux applicatifs sont désactivés. Les hébergeurs traitent néanmoins des données techniques pour assurer le fonctionnement de leurs services.
- La base enregistre le contenu de la proposition, une référence aléatoire, une empreinte de dédoublonnage du contenu, la date et l’état du dossier. Les textes libres peuvent contenir des renseignements personnels malgré le rejet des courriels et numéros de téléphone les plus courants. Ne jamais saisir de coordonnées ou de documents privés. Les dossiers restent en base jusqu’à leur suppression par l’équipe.
- Deux compteurs collectifs limitent les demandes par point de présence Cloudflare. Le premier vise 120 envois par minute. Le second vise 12 par commune et année. Les compteurs sont approximatifs et peuvent temporairement limiter plusieurs bénévoles d’une même commune. Une réponse HTTP 429 invite à attendre avant un nouvel essai. Ces limites ne garantissent pas l’absence d’abus.
- Une confirmation atteste uniquement de la réception. Même en cas de doublon, aucune décision de la rédaction n’est divulguée. Une erreur de réception ne doit jamais être interprétée comme un dépôt confirmé.

Voir les références Cloudflare sur [la limitation des requêtes](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) et [les commandes D1](https://developers.cloudflare.com/d1/wrangler-commands/).
