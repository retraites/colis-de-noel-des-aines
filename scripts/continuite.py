"""Contrôle avant publication. Ne jamais journaliser de texte issu des pièces."""
from datetime import date
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys

RACINE = Path(__file__).resolve().parents[1]
sys.path.append(str(RACINE / "scripts/collecte"))
from liens_publics import adresse_publique, cle_url

CAMPAGNES = "public/donnees/campagnes.json"
PAIEMENTS = "public/donnees/paiements.json"
JOURNAL = "data/retraits-campagnes.json"
ALIAS = "data/anciennes-fiches.json"
EXAMENS = "data/examens-recherche.json"
FILE = "public/donnees/collecte/file-documentaire.json"
INDICATEURS = ("campagnes", "campagnes_2025", "depenses_2025", "paiements_2025")
MOTIFS = {"doublon", "hors_perimetre", "erreur_millesime", "erreur_rattachement",
          "depense_non_etablie", "confidentialite"}
# Une année ou une commune mal établie n'invalide pas la pièce : elle reste à recouper.
RECOUPEMENT = {"erreur_millesime", "erreur_rattachement"}


class Ecart(ValueError):
    """Seuls les diagnostics fixes de ce contrôle sont imprimables."""


def exiger(condition, message):
    if not condition:
        raise Ecart(message)


def indicateurs(campagnes, paiements):
    """Les totaux de paiement peuvent déjà figurer sur une fiche. Ne pas les additionner."""
    valeurs = {nom: set() for nom in INDICATEURS}
    exiger(isinstance(campagnes, list) and campagnes and isinstance(paiements, list), "Catalogue vide ou invalide.")
    for c in campagnes:
        ident = c["id"]
        exiger(isinstance(ident, str) and ident and ident not in valeurs["campagnes"] and type(c["year"]) is int,
               "Campagne sans identifiant unique ou sans année valide.")
        valeurs["campagnes"].add(ident)
        if c["year"] == 2025:
            valeurs["campagnes_2025"].add(ident)
            montant = c.get("amount")
            if c.get("amountKind") == "depense" and montant is not None:
                exiger(type(montant) in (float, int) and math.isfinite(montant) and montant >= 0,
                       "Dépense de campagne invalide.")
                valeurs["depenses_2025"].add(ident)
    for p in paiements:
        if p["annee"] == 2025:
            exiger(isinstance(p["code"], str) and p["code"] and p["code"] not in valeurs["paiements_2025"]
                   and type(p["centimes"]) is int and p["centimes"] > 0, "Paiement annuel invalide ou dupliqué.")
            valeurs["paiements_2025"].add(p["code"])
    return valeurs


def journal(lignes):
    exiger(isinstance(lignes, list), "Historique de retraits invalide.")
    for r in lignes:
        exiger(isinstance(r, dict) and set(r) == {"empreinte", "motif", "date", "indicateurs"}
               and isinstance(r["empreinte"], str) and re.fullmatch("[0-9a-f]{64}", r["empreinte"])
               and r["motif"] in MOTIFS and date.fromisoformat(r["date"]).isoformat() == r["date"]
               and isinstance(r["indicateurs"], list) and r["indicateurs"]
               and r["indicateurs"] == [nom for nom in INDICATEURS if nom in r["indicateurs"]],
               "Retrait non conforme. Consulter PREUVES.md.")
    return lignes


def pertes(avant, apres, anciens):
    """Un renvoi univoque vers une nouvelle fiche ne supprime pas une campagne."""
    exiger(isinstance(anciens, dict), "Historique des identifiants invalide.")
    cibles = {}
    nouveaux = apres["campagnes"] - avant["campagnes"]
    for ident in avant["campagnes"] - apres["campagnes"]:
        cible = anciens.get(ident)
        if cible in nouveaux:
            cibles.setdefault(cible, []).append(ident)
    renvois = {ids[0]: cible for cible, ids in cibles.items() if len(ids) == 1}
    manque = {}
    for nom in INDICATEURS:
        for ident in avant[nom] - apres[nom]:
            if nom != "paiements_2025" and renvois.get(ident) in apres[nom]:
                continue
            type_id = "paiement" if nom == "paiements_2025" else "campagne"
            empreinte = hashlib.sha256((type_id + ":" + ident).encode()).hexdigest()
            manque.setdefault(empreinte, []).append(nom)
    return manque


def comparer(avant, apres, anciens, precedent, retraits):
    journal(precedent)
    journal(retraits)
    exiger(retraits[:len(precedent)] == precedent, "Le journal de retraits doit être conservé dans son ordre.")
    pertes_brutes = pertes(avant, apres, anciens)
    autorises = {(r["empreinte"], nom) for r in retraits[len(precedent):] for nom in r["indicateurs"]}
    absents = {}
    for h, noms in pertes_brutes.items():
        non_couverts = [nom for nom in noms if (h, nom) not in autorises]
        if non_couverts:
            absents[h] = non_couverts
    return absents


def pieces_gardees(campagnes, file, examens):
    """Pièces encore citées par une fiche, à lire dans la file documentaire ou à recouper."""
    exiger(all(isinstance(x, list) and all(isinstance(e, dict) for e in x) for x in (campagnes, file, examens)),
           "Pièces conservées illisibles.")
    adresses = [s.get("url") for c in campagnes for s in c.get("sources") or [] if isinstance(s, dict)]
    adresses += [e.get("url") for e in [*file, *examens]]
    adresses += [s.get("url") for e in examens for s in e.get("complements") or [] if isinstance(s, dict)]
    return {cle_url(url) for url in adresses if isinstance(url, str)}


def pieces_perdues(fiches_avant, fiches_apres, nouveaux, gardees):
    """Empreintes des fiches retirées pour une année ou une commune non établie
    dont une pièce publique n'est plus gardée nulle part."""
    concernees = {r["empreinte"] for r in nouveaux if r["motif"] in RECOUPEMENT}
    restantes = {f["id"] for f in fiches_apres}
    perdues = set()
    for f in fiches_avant:
        empreinte = hashlib.sha256(("campagne:" + f["id"]).encode()).hexdigest()
        if f["id"] in restantes or empreinte not in concernees:
            continue
        for s in f.get("sources") or []:
            url = s.get("url") if isinstance(s, dict) else None
            if isinstance(url, str) and adresse_publique(url) and cle_url(url) not in gardees:
                perdues.add(empreinte)
    return perdues


def git(*args):
    return subprocess.run(["git", *args], cwd=RACINE, check=True, capture_output=True, timeout=60).stdout


def revision(sha):
    exiger(isinstance(sha, str) and re.fullmatch(r"[a-f0-9]{40}", sha) and sha != "0"*40,
           "Révision de comparaison invalide.")
    return sha


def bases(evenement, tete, base, precedente):
    """Le parent d'une fusion n'est pas forcément le début d'un push groupé."""
    revision(tete)
    exiger(evenement in {"push", "pull_request", "workflow_dispatch"}, "Événement non pris en charge.")
    if evenement == "pull_request":
        return [revision(base)]
    if evenement == "push" and base != "0"*40:
        references = [revision(base)]
    else:
        parents = git("rev-list", "--parents", "-n", "1", tete).decode().split()
        references = [revision(parents[1])] if len(parents) > 1 else []
    # Une régression refusée doit rester visible lors du push suivant, même si
    # celui-ci ne modifie que le code. Ne pas se limiter au parent déjà amputé.
    if precedente and revision(precedente) not in (tete, *references):
        references.append(precedente)
    return references


def fournir(sha):
    revision(sha)
    try:
        git("cat-file", "-e", sha + "^{commit}")
    except subprocess.CalledProcessError:
        # Dépôt public. Aucune clé de publication ni d'écriture n'est nécessaire.
        git("fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--depth=1", "origin", sha)
    return set(git("ls-tree", "-r", "--name-only", sha, "--", CAMPAGNES, PAIEMENTS, JOURNAL).decode().splitlines())


def verifier(env):
    tete = revision(env["GITHUB_SHA"])
    exiger(git("rev-parse", "HEAD").decode().strip() == tete, "La révision vérifiée a changé.")
    references = bases(env["GITHUB_EVENT_NAME"], tete, env.get("BASE_CONTINUITE"), env.get("DERNIERE_PUBLICATION"))
    def lire(sha, chemin):
        return json.loads(git("show", sha + ":" + chemin))
    fiches = lire(tete, CAMPAGNES)
    actuel = indicateurs(fiches, lire(tete, PAIEMENTS))
    retraits = journal(lire(tete, JOURNAL))
    anciens = lire(tete, ALIAS)
    print("Indicateurs de continuité · " + " · ".join(f"{nom} = {len(actuel[nom])}" for nom in INDICATEURS))
    non_justifies, sans_piece, gardees = set(), set(), None
    for sha in references:
        fichiers = fournir(sha)
        exiger(CAMPAGNES in fichiers, "Catalogue absent de la révision de référence.")
        fiches_avant = lire(sha, CAMPAGNES)
        avant = indicateurs(fiches_avant, lire(sha, PAIEMENTS) if PAIEMENTS in fichiers else [])
        precedent = lire(sha, JOURNAL) if JOURNAL in fichiers else []
        problemes = comparer(avant, actuel, anciens, precedent, retraits)
        print("Référence " + sha + " · " + " · ".join(f"{nom} = {len(avant[nom])}" for nom in INDICATEURS))
        for h, noms in sorted(problemes.items())[:25]:
            print("Retrait à vérifier · " + h + " · " + ", ".join(noms))
        non_justifies.update(problemes)
        nouveaux = retraits[len(precedent):]
        if any(r["motif"] in RECOUPEMENT for r in nouveaux):
            if gardees is None:
                gardees = pieces_gardees(fiches, lire(tete, FILE), lire(tete, EXAMENS))
            perdues = pieces_perdues(fiches_avant, fiches, nouveaux, gardees)
            for h in sorted(perdues)[:25]:
                print("Pièce à recouper absente · " + h)
            sans_piece.update(perdues)
        if not problemes and len(retraits) > len(precedent):
            print("::notice::Retraits documentés dans data/retraits-campagnes.json. Voir la révision de référence.")
    exiger(not non_justifies, f"{len(non_justifies)} retrait(s) à vérifier dans le registre. Consulter PREUVES.md.")
    exiger(not sans_piece, f"{len(sans_piece)} fiche(s) retirée(s) sans garder leur pièce à recouper. "
           "Consulter PREUVES.md.")


def verifier_sortie(tete):
    for chemin in (CAMPAGNES, PAIEMENTS):
        destination = RACINE / "out" / Path(chemin).relative_to("public")
        exiger(destination.is_file() and destination.read_bytes() == git("show", revision(tete) + ":" + chemin),
               "L’export prêt à publier diffère de la révision vérifiée.")


def verifier_lot(base):
    """Vérifier le commit local du robot avant de l'envoyer sur sa branche."""
    tete = revision(git("rev-parse", "HEAD").decode().strip())
    parents = git("show", "-s", "--format=%P", "HEAD").decode().split()
    exiger(parents == [revision(base)], "La base du lot automatique a changé.")
    verifier(dict(GITHUB_SHA=tete, GITHUB_EVENT_NAME="pull_request", BASE_CONTINUITE=base))
    verifier_sortie(tete)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--lot"]:
            verifier_lot(os.environ["GITHUB_SHA"])
        elif sys.argv[1:] == ["--sortie"]:
            verifier_sortie(os.environ["GITHUB_SHA"])
        else:
            verifier(os.environ)
    except Exception as erreur:
        # Les diagnostics contrôlés ne contiennent ni pièce ni texte de contribution.
        print("::error title=Continuité du registre::Publication suspendue. Vérifier les campagnes, les dépenses et la révision de référence.")
        if isinstance(erreur, Ecart):
            print(str(erreur))
        sys.exit(1)
