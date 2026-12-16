# Aider à documenter une commune

1. [Choisir une mission](https://retraites.github.io/colis-de-noel-des-aines/missions.html) puis la réserver si elle est disponible. Les pistes à lire demandent un premier examen. Pour une piste à recouper, commencer par le motif et les éléments manquants.
2. Consulter la fiche de la commune et chercher la pièce publique la plus précise. Une délibération, une facture publiée ou le bilan du CCAS peuvent compléter un bulletin communal. Vérifier la période, le public et la composition des colis.
3. Un lien HTTPS public et la commune suffisent pour un envoi individuel. On peut préciser la page, l’année de distribution et le passage utile si on les connaît. Si le chiffre concerne les personnes ou les foyers, le préciser. Une commande et un plafond budgétaire ne prouvent pas le coût final.
4. Utiliser [le formulaire du collectif](https://retraites.github.io/colis-de-noel-des-aines/contribuer.html) sans compte. Vérifier le lien avant de l’envoyer. Si le formulaire propose seulement un téléchargement, conserver le fichier. Le téléchargement ne transmet rien. Le collectif réserve la relecture par Dot à un dépôt privé distinct. Un montant peut être intégré automatiquement après contrôle de sa pièce justificative.

Le formulaire ne demande ni nom ni courriel. Éviter les coordonnées, listes de bénéficiaires, liens privés ou signés et identifiants de connexion. Les hébergeurs traitent les requêtes réseau. Les actions publiques sur GitHub peuvent dévoiler votre pseudonyme.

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
- Une piste peut renvoyer à un ancien document HTTP. Retrouver une copie HTTPS publique et accessible avant envoi. Ne pas inventer d’adresse ni de montant.
- Conserver les brouillons sur votre appareil. Ne jamais les ajouter au dépôt public. L’[aide pour les agents](AGENTS.md) présente la recherche de doublons et la consultation des dossiers en local.
