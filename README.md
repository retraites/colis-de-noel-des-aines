# Les colis de Noël des aînés

[Consulter le registre](https://retraites.github.io/colis-de-noel-des-aines/) · [Proposer une source](https://retraites.github.io/colis-de-noel-des-aines/contribuer.html) · [Méthode](https://retraites.github.io/colis-de-noel-des-aines/methode.html)

Notre collectif citoyen recense les colis de Noël distribués aux aînés et retraités par les collectivités françaises. Les fiches précisent le public concerné, les quantités, les coûts connus et les pièces qui les établissent.

## Participer sans compte

Cherchez votre commune. Sur une fiche existante, choisissez « Soumettre une source ». Indiquez l’adresse publique du document, l’année de distribution et le passage utile. Pour un prix, précisez le format, la fiscalité quand elle est connue et la différence entre budget, commande et dépense.

Le collectif relit chaque proposition avant publication. Ne joignez aucun renseignement privé. Lorsque la réception en ligne est indisponible, le bouton de téléchargement conserve la proposition sur votre appareil. Seul un accusé de réception confirme un envoi.

## Données

- [Campagnes](public/donnees/campagnes.csv) et [tarifs par formule](public/donnees/tarifs.csv)
- [Avis et lots de marché](public/donnees/marches.csv)
- [Dictionnaire des champs](public/donnees/dictionnaire.csv)

Les comptes annuels d’un CCAS ne suffisent pas à établir le coût de ses colis. Une valeur absente reste inconnue. Les montants des accords-cadres et les plafonds demeurent séparés des dépenses constatées.

## Développement

Le site fonctionne sous un préfixe GitHub Pages. Utiliser Node.js 24 ou plus et Python 3.11 ou plus. Sous Windows, activer le mode UTF-8 de Python pour les sous-processus de collecte.

```sh
npm ci --ignore-scripts
npm test
python3 -B -m unittest discover -s tests -p 'test_*.py'
```

Le dossier de publication est `out/`. Pour une modification de campagne, conserver son identifiant, relire les justificatifs puis lancer `python3 -B scripts/catalogue.py` et les tests. Les vérifications GitHub Actions sont lancées à chaque proposition de modification du code et à chaque mise à jour de la branche principale. Seule la branche principale est publiée.

## Réception des sources

Le [service Cloudflare](cloudflare/README.md) reçoit les formulaires sans compte dans une base de relecture privée. Le site et les données publiques sont indépendants de ce service. Le formulaire ne demande ni identité ni coordonnées. Les hébergeurs traitent les requêtes réseau. Les échanges publics sur GitHub sont associés aux pseudonymes de leurs auteurs.

Après le déploiement du service, définir la variable de dépôt GitHub Actions `DEPOT_PUBLIC` avec l’URL complète du point de réception et relancer le workflow de publication. Le fichier public de configuration ne contient que des adresses publiques. Conserver les identifiants de déploiement, les propositions brutes et les fichiers de modération hors du dépôt. Actualiser le service avec le catalogue si les identifiants des fiches changent.

Voir également le [guide des autres modes d’hébergement](portable/GUIDE.md).
