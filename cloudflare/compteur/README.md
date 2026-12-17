# Fréquentation du registre

Le Worker `colis-visites` utilise sa seule base D1, `colis-frequentation`, créée dans la juridiction européenne. Il n’a aucun accès aux formulaires, à la relecture ou à GitHub. Les journaux du Worker et les traces sont désactivés. Les hébergeurs traitent les informations de connexion nécessaires au service.

## Fonctionnement

Le démarrage du site et celui des dossiers partagent la fonction de `portable/frequentation.mjs`. Une arrivée visible peut produire un seul POST vide, sans cookie, identifiant, référent, chaîne de recherche ni corps. Les visites par personne ne sont jamais dédupliquées. Les signaux de refus du navigateur et les exclusions sont décrits sur la page de confidentialité. Une arrivée sans référent peut être comptée à nouveau et des bloqueurs peuvent empêcher tout comptage.

La route `/entree` ajoute une unité au total du jour à Paris par instruction SQL atomique. Seul le serveur choisit la date. La table garde 90 jours avec une purge quotidienne à 23 h 15 UTC. Le tableau coupe sa lecture aux mêmes 90 dates. Les limitations utilisent une clé constante par usage, jamais une adresse IP. Le compteur plafonne les incréments à 50 000 par jour. L’origine vérifiée et les limites réduisent les abus, sans garantir l’absence de faux signaux.

## Consultation et maintenance

La page de connexion `/tableau` ne contient aucun chiffre. La lecture par `POST /bilan` exige une clé aléatoire de 32 octets représentée par 64 caractères hexadécimaux. Le navigateur la garde en mémoire jusqu’à la fermeture du tableau, à la sortie de la page ou pendant 15 minutes sans actualisation. Le Worker ne possède que l’empreinte SHA-256 du texte de la clé, configurée dans le secret `EMPREINTE_TABLEAU`. Une rotation remplace cette empreinte et invalide l’ancien accès pour les lectures suivantes. Garder la clé et sa copie protégée hors des dépôts, des journaux, des URL et des tickets.

Depuis la racine, `node --test tests/compteur.test.mjs` utilise SQLite en mémoire et des données fictives. Le fichier `wrangler.jsonc` contient une référence de base factice. La configuration locale ignorée par Git s’appelle `wrangler.local.jsonc`. Après avoir vérifié le nom du Worker et sa liaison D1, publier uniquement ce dossier avec `wrangler deploy --config wrangler.local.jsonc`. La mise à jour des pages passe par la publication ordinaire de GitHub Pages.
