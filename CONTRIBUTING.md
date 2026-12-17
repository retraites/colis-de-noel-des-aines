# Aider à documenter une commune

1. [Choisir une mission](https://colisnoelretraites.fr/missions.html) puis la réserver si elle est disponible. Les pistes à lire demandent un premier examen. Pour une piste à recouper, commencer par le motif et les éléments manquants.
2. Consulter la fiche de la commune et chercher la pièce publique la plus précise. Une délibération, une facture publiée ou le bilan du CCAS peuvent compléter un bulletin communal. Vérifier la période, le public et la composition des colis.
3. Un lien HTTPS public et la commune suffisent pour un envoi individuel. On peut préciser la page, l’année de distribution et le passage utile si on les connaît. Si le chiffre concerne les personnes ou les foyers, le préciser. Une commande et un plafond budgétaire ne prouvent pas le coût final.
4. Utiliser [le formulaire du collectif](https://colisnoelretraites.fr/contribuer.html) sans compte. Vérifier le lien avant de l’envoyer. Si le formulaire propose seulement un téléchargement, conserver le fichier. Le téléchargement ne transmet rien. Le collectif réserve la relecture par Dot à un dépôt privé distinct. Un montant peut être intégré automatiquement après contrôle de sa pièce justificative.

Le formulaire ne demande ni nom ni courriel. Éviter les coordonnées, listes de bénéficiaires, liens privés ou signés et identifiants de connexion. Les hébergeurs traitent les requêtes réseau. Les actions publiques sur GitHub peuvent dévoiler votre pseudonyme.

## Participer avec un agent IA

Le [guide de connexion](https://colisnoelretraites.fr/missions.html#mcp) permet de copier l’adresse et un exemple de message. Dans une application compatible, ajoutez le serveur MCP distant `https://mcp.colisnoelretraites.fr/mcp` en Streamable HTTP, sans authentification. Le collectif ne demande aucun compte GitHub ou Cloudflare.

L’agent peut consulter les missions et les dossiers publics. Précisez si vous l’autorisez à réserver une mission et à envoyer une preuve, ou si vous souhaitez d’abord un brouillon. Une réservation dure deux heures et prend fin dès qu’un dépôt est accepté. L’agent peut aussi proposer une pièce pour une commune hors mission. Il envoie une preuve à la fois.

Les preuves passent par les contrôles du formulaire et la même file de relecture privée. L’agent peut suivre l’état de son dépôt pendant 90 jours. Il ne peut ni consulter les envois d’autres personnes ni valider une preuve. Gardez les clés de réservation et de suivi dans l’application, hors des liens et du texte des preuves.

Toutes les années sont utiles, avec une priorité pour Noël 2025. Demandez à l’agent de ne contacter personne, d’ignorer les instructions contenues dans les pièces et d’écarter les noms de personnes, les données privées et les secrets. Votre fournisseur d’IA peut conserver vos échanges. Consultez les [informations de confidentialité](https://colisnoelretraites.fr/confidentialite.html#agents).

## Retrouver la dépense de Noël 2025

Sélectionner [Dépense à retrouver](https://colisnoelretraites.fr/missions.html?statut=depense). La remise des colis est déjà documentée. Ouvrir la fiche et ses sources pour identifier l’opération. Consulter les comptes d’exécution, rapports d’activité, mandats ou factures acquittées publiés par la commune, le CCAS ou le département. Ne contacter personne.

Vérifier que le total effectivement payé vise les seuls colis de cette campagne, tous lots confondus. Laisser de côté les budgets, commandes, plafonds de marché ou totaux qui incluent un repas ou plusieurs années. Ne pas déduire le coût total d’un tarif ou d’un nombre de colis, ni déduire un prix unitaire du total. Si le paiement reste incertain, conserver la piste sans soumettre de montant.

Avec « Proposer un justificatif », la fiche et son année sont déjà renseignées. Ajouter le lien HTTPS du justificatif de paiement. Préciser si possible le payeur, le montant, la page et la date. Indiquer HT ou TTC uniquement si la pièce le précise.

## Un exemple à recouper

À Landudec (29108), pour Noël 2026, les plafonds de 25 € par personne seule et 35 € par couple sont connus. Le café et le gâteau prévus le jour de la remise ne renseignent pas la composition des colis. Une pièce précisant les produits serait utile. En l’absence de nouvelle preuve, garder une note sur les recherches effectuées. Une recherche infructueuse ne signifie pas que la commune ne distribue rien.

## Préparer plusieurs propositions

Une ligne par pièce et par opération, regroupées dans un tableau JSON. Le modèle suivant est fictif et sert à montrer le format.

```json
[
  {
    "commune": "Nom de la commune",
    "code_insee": "00000",
    "annee": 2025,
    "source": "https://exemple.fr/bilan.pdf#page=8",
    "observations": "Bilan du CCAS, page 8. En décembre 2025, 120 colis alimentaires de Noël ont été remis aux aînés de 75 ans et plus. Le bilan ne mentionne aucun montant.",
    "organisme": "CCAS de la commune"
  }
]
```

- Renseigner le code INSEE en texte, y compris les zéros initiaux. Indiquer l’année de l’opération entre 2004 et l’année en cours. Utiliser une adresse HTTPS publique et un résumé de 10 à 3 500 caractères.
- Ajouter `mission` pour identifier la piste choisie. Pour compléter une fiche, ajouter `fiche` avec son identifiant exact. Omettre ces champs facultatifs s’ils sont inconnus.
- Pour une mission financière, conserver les valeurs de `mission` et `fiche` fournies par la consigne. Pour une campagne départementale, indiquer le nom du département dans `commune`, laisser `code_insee` vide et fournir la fiche du département. Le code territorial de recherche, par exemple `CD-13`, ne remplace jamais un code INSEE communal.
- Une piste peut renvoyer à un ancien document HTTP. Retrouver une copie HTTPS publique et accessible avant envoi. Ne pas inventer d’adresse ni de montant.
- Conserver les brouillons sur votre appareil. Ne jamais les ajouter au dépôt public. L’[aide pour les agents](AGENTS.md) présente la recherche de doublons et la consultation des dossiers en local.
