"""Actualise les pistes par lots indépendants, sans écrire dans le registre des remises."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zoneinfo import ZoneInfo

from liens_publics import adresse_publique, cle_url
from verrou import reserver_sortie

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = Path("public/donnees")
COLLECTE = PUBLIC / "collecte"
FILE = COLLECTE / "file-documentaire.json"
BILAN = Path("data/recherche-bilan.json")
SUIVI = Path("data/suivi-collecte.json")
RAPPORT = Path("work/dernier-passage.json")
SCRIPTS = Path("scripts/collecte")
CANAUX = {
    "mairies": ("mairies", "mairies", "--limite 36 --parallele 4"),
    "flux": ("flux-presse", "presse", "--fonds ouverts --medias-par-passage 8 --lots-ouverts 1"),
    "quotidiens": ("presse", "presse", "--fonds quotidiens --lots-par-fonds 3"),
    "archives": ("presse", "presse", "--fonds plans --lots-par-fonds 2"),
    "videos": ("videos", "videos", "--pages 6"),
    "citations": ("veille-ouverte", "veille_ouverte", "--citations 10 --mastodon"),
    "copies": ("pages-archivees", "pages_archivees", "--limite 6"),
}


def lire(f):
    return json.loads(f.read_text(encoding="utf-8"))


def enregistrer(f, objet):
    f.parent.mkdir(exist_ok=True, parents=True)
    temp = f.with_suffix(".nouveau")
    temp.write_text(json.dumps(objet, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(f)


def preparer(root, dossier):
    for chemin in [SCRIPTS, Path("scripts/veille_publique"), COLLECTE, PUBLIC / "sites-mairies",
                   *[PUBLIC / (s + ".json") for s in ("communes", "millesimes-communes",
                      "variations-communes", "campagnes", "marches")],
                   *[Path("data", s + ".json") for s in ("lexique-seniors", "flux-presse", "examens-recherche")]]:
        source, cible = root / chemin, dossier / chemin
        cible.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, cible, ignore=shutil.ignore_patterns("__pycache__", "*.tmp"))
        else:
            shutil.copyfile(source, cible)


def executer(dossier, script, arguments, delai=300):
    # Chaque famille a son propre délai. Une page inaccessible ne bloque pas la suivante.
    subprocess.run([sys.executable, "-B", str(SCRIPTS / (script + ".py")), *arguments],
                   env={**os.environ, "TZ": "Europe/Paris"}, cwd=dossier,
                   check=True, timeout=delai, stdout=sys.stderr)


def mesurer(nom, ancien, nouveau):
    def lignes(donnees):
        if nom == "mairies":
            return {r["code"]: r for r in donnees}
        if nom == "flux":
            return {r["accueil"]: r for r in donnees["passages"]}
        if nom == "videos":
            return {(r["annee"], r["requete"], r["page"]): r for r in donnees["passages"]}
        if nom == "citations":
            return {(r["date"], r["mode"], r.get("plateforme"), r["requete"], r.get("page")): r
                    for r in donnees["journal"]}
        if nom == "copies":
            return {code: {"etat": etat} for etat, jours in (("lu", "visites"), ("indisponible", "echecs"))
                    for codes in donnees[jours].values() for code in codes}
        return {r["url"]: r for r in donnees["archives"]}

    avant, apres = lignes(ancien), lignes(nouveau)
    lus = echecs = 0
    if not avant.keys() <= apres.keys():
        raise ValueError("Historique tronqué")
    for cle, ligne in apres.items():
        if ligne == avant.get(cle):
            continue
        if nom == "flux":
            lus += int(ligne["lectures"] > 0)
            echecs += int(bool(ligne["erreurs"]))
        elif ligne.get("derniereErreur") or ligne["etat"] not in ("lu", "parcouru", "partiel"):
            echecs += 1
        else:
            lus += 1
            echecs += int(ligne["etat"] == "partiel")
    if nom in ("archives", "quotidiens"):
        precedents = {r["editeur"]: r for r in ancien["fonds"]}
        echecs += sum(bool(r.get("erreur")) and precedents.get(r["editeur"]) != r for r in nouveau["fonds"])
    return {"etat": ("partiel" if echecs else "lu") if lus else ("echec" if echecs else "a_jour"),
            "lectures": lus, "incidents": echecs}


def traiter(dossier, nom, jour, duree=0):
    fichier, script, options = CANAUX[nom]
    chemin = dossier / COLLECTE / (fichier + ".json")
    sauvegarde = chemin.read_bytes()
    ancien = json.loads(sauvegarde)
    arguments, suite = options.split(), {}
    if duree:
        # Passage étendu : autant de communes que la durée le permet, un seul appel à la fois par hôte.
        arguments = ["--limite", "25000"] + ["--parallele", "40"] * (nom == "mairies") + ["--duree", str(duree)]
        suite = {"delai": duree + 1200}
    if nom != "mairies":
        arguments += ["--date", jour]
    try:
        executer(dossier, script, arguments, **suite)
        nouveau = lire(chemin)
        resultat = mesurer(nom, ancien, nouveau)
        if resultat["etat"] == "a_jour":
            chemin.write_bytes(sauvegarde)
        elif resultat["etat"] == "echec" and nom != "mairies":
            # Conserver le journal des essais sans avancer la date de la dernière lecture.
            nouveau["date"] = ancien["date"]
            enregistrer(chemin, nouveau)
        return resultat
    except (subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError) as exc:
        chemin.write_bytes(sauvegarde)
        print(nom, type(exc).__name__, file=sys.stderr)
        return {"etat": "echec", "lectures": 0, "incidents": 1}


def verifier(avant, apres, bilan):
    connues = {cle_url(r["url"]) for r in avant}
    pieces = {cle_url(r["url"]) for r in apres}
    if not connues <= pieces or len(pieces) != len(apres):
        raise ValueError("La file perd des documents ou contient des doublons.")
    if any(not adresse_publique(r["url"]) for r in apres if cle_url(r["url"]) not in connues):
        raise ValueError("Adresse de document invalide.")
    if sum(bilan["statuts"].values()) != len(apres):
        raise ValueError("Le bilan ne correspond pas à la file.")
    return len(pieces - connues)


def installer(root, dossier, chemins):
    # Remplacement atomique fichier par fichier. Le suivi est écrit en dernier.
    for rel in dict.fromkeys(chemins):
        source, cible = dossier / rel, root / rel
        if not cible.exists() or source.read_bytes() != cible.read_bytes():
            source.replace(cible)


def passage(root, jour, canaux, hors_ligne=False, mairies=0, copies=0):
    historique = lire(root / SUIVI) if (root / SUIVI).exists() else {}
    recents = historique.get("canaux", {}) if historique.get("date") == jour else {}
    bilan = {"date": jour, "mode": "hors_ligne" if hors_ligne else "collecte", "canaux": {}}
    with tempfile.TemporaryDirectory(prefix="passage-", dir=root / "work") as temporaire:
        dossier = Path(temporaire)
        preparer(root, dossier)
        sorties = []
        if not hors_ligne:
            durees = {nom: {"mairies": mairies, "copies": copies}.get(nom, 0) for nom in canaux}
            # Un passage étendu avance à chaque exécution. Les autres familles attendent le lendemain.
            a_faire = [nom for nom, duree in durees.items()
                       if duree or recents.get(nom, {}).get("etat") not in {"lu", "partiel", "a_jour"}]
            # Aucune autre famille n'interroge Internet Archive. Sa longue recherche avance en même temps qu'elles.
            files = [nom for nom in a_faire if nom != "copies"], [nom for nom in a_faire if nom == "copies"]
            with ThreadPoolExecutor(max_workers=len(files)) as pool:
                for lot in pool.map(lambda noms: {nom: traiter(dossier, nom, jour, durees[nom]) for nom in noms}, files):
                    bilan["canaux"].update(lot)
            sorties += [COLLECTE / (CANAUX[nom][0] + ".json") for nom in a_faire]
            resultats = list(bilan["canaux"].values())
            if not resultats:
                return {**bilan, "etat": "deja_effectue"}
            if any(r["etat"] == "echec" for r in resultats) and not any(r["lectures"] for r in resultats):
                return {**bilan, "etat": "echec"}
            enregistrer(dossier / SUIVI, {"date": jour, "canaux": {**recents, **bilan["canaux"]}})
        executer(dossier, "indexer_recherches", [])
        apres = lire(dossier / FILE)
        bilan["nouvelles_urls"] = verifier(lire(root / FILE), apres, lire(dossier / BILAN))
        bilan["documents"] = len(apres)
        bilan["etat"] = "partiel" if any(r["incidents"] for r in bilan["canaux"].values()) else "ok"
        installer(root, dossier, sorties + [FILE, BILAN] + ([] if hors_ligne else [SUIVI]))
        return bilan


def main():
    p = argparse.ArgumentParser(description=__doc__)
    groupe = p.add_mutually_exclusive_group()
    groupe.add_argument("--hors-ligne", action="store_true", help="Reconstruire la file avec les seuls relevés enregistrés")
    groupe.add_argument("--canal", action="append", choices=CANAUX, help="Choisir une ou plusieurs familles")
    p.add_argument("--mairies", type=int, default=0, metavar="SECONDES",
                   help="Durée d'un passage étendu sur les sites des mairies, 3 600 au plus")
    p.add_argument("--copies", type=int, default=0, metavar="SECONDES",
                   help="Durée d'un passage étendu dans les copies archivées de ces sites, 10 800 au plus")
    args = p.parse_args()
    if not (0 <= args.mairies <= 3600 and 0 <= args.copies <= 10800):
        p.error("La durée d'un passage étendu dépasse la limite.")
    jour = dt.datetime.now(ZoneInfo("Europe/Paris")).date().isoformat()
    (ROOT / "work").mkdir(exist_ok=True)
    with reserver_sortie(ROOT / FILE):
        try:
            bilan = passage(ROOT, jour, args.canal or CANAUX, args.hors_ligne, args.mairies, args.copies)
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            bilan = {"date": jour, "etat": "echec", "erreur": type(exc).__name__}
            print(str(exc)[:300], file=sys.stderr)
        enregistrer(ROOT / RAPPORT, bilan)
        print(json.dumps(bilan, ensure_ascii=False))
        return 1 if bilan["etat"] == "echec" else 0


if __name__ == "__main__":
    sys.exit(main())
