"""Publier les paiements contrôlés, par ajouts uniquement."""
from collections import Counter
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys

if __package__:
    from . import paiements_valides as pv
    from .editions_automatiques import SERVICE, _objet
else:
    import paiements_valides as pv
    from editions_automatiques import SERVICE, _objet

MAX = 16 * 1024 * 1024
TAILLE = 20
EXPORTS = ("data/edition.json", "public/donnees/paiements.json", "public/donnees/paiements.csv",
           "public/donnees/campagnes.json", "public/donnees/campagnes.csv",
           "public/donnees/controle-marches-2026.csv")


def recevoir():
    cle = os.environ.get("CLE_EDITION", "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", cle):
        raise ValueError()
    c = HTTPSConnection(SERVICE, timeout=30)
    try:
        # Ne jamais envoyer la clé à une URL fournie par une décision.
        c.request("GET", "/api/paiements", headers={"Authorization": "Bearer " + cle,
                  "Accept": "application/json", "Cache-Control": "no-store"})
        with c.getresponse() as r:
            if r.status != 200:
                raise ValueError()
            buf = r.read(MAX + 1)
            if len(buf) > MAX:
                raise ValueError()
            lot = json.loads(buf.decode(), object_pairs_hook=_objet)
    finally:
        c.close()
    if (not isinstance(lot, dict) or set(lot) != {"paiements"}
            or not isinstance(lot["paiements"], list) or len(lot["paiements"]) > 1000):
        raise ValueError()
    return lot["paiements"]


def piece(d):
    return d["source"], d["page"]


def selection(decisions, connus, marches, campagnes, public=pv.PUBLIC):
    exercices = Counter(map(pv.cle, connus))
    pieces = Counter(map(piece, connus))
    valides = []
    for d in decisions:
        try:
            d = pv.valider(d, marches, campagnes, public)
        except ValueError:
            continue
        exercices[pv.cle(d)] += 1
        pieces[piece(d)] += 1
        valides.append(d)
    return sorted((d for d in valides if exercices[pv.cle(d)] == pieces[piece(d)] == 1), key=pv.cle)


def preparer(decisions, dossier=pv.DOSSIER, public=pv.PUBLIC):
    if not decisions:
        return 0
    if dossier.is_symlink():
        raise ValueError()
    ajouts = selection(decisions, pv.lire(public / "paiements.json"), pv.lire(public / "marches.json"),
                       pv.lire(public / "campagnes.json"), public)[:TAILLE]
    if ajouts:
        dossier.mkdir(exist_ok=True)
        for d in ajouts:
            with (dossier / pv.nom(d)).open("x", encoding="utf-8", newline="\n") as f:
                json.dump(d, f, ensure_ascii=False, indent=2)
                f.write("\n")
    return len(ajouts)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=pv.ROOT)


def lire_ajouts():
    chemins = set(git("diff", "--cached", "--name-only", "-z").decode().split("\0")[:-1])
    ajouts = chemins.difference(EXPORTS)
    nouveaux = set(git("diff", "--cached", "--diff-filter=A", "--name-only", "-z").decode().split("\0")[:-1])
    if not 1 <= len(ajouts) <= TAILLE or ajouts != nouveaux:
        raise ValueError()
    decisions = []
    for chemin in sorted(ajouts):
        fichier = pv.ROOT / chemin
        if fichier.parent != pv.DOSSIER or fichier.is_symlink():
            raise ValueError()
        d = json.loads(git("show", ":" + chemin), object_pairs_hook=_objet)
        if chemin != "data/paiements-valides/" + pv.nom(d):
            raise ValueError()
        decisions.append(d)
    return decisions


def export(nom, revision="HEAD"):
    return json.loads(git("show", revision + ":public/donnees/" + nom + ".json"), object_pairs_hook=_objet)


def verifier():
    nouveaux = lire_ajouts()
    payes, marches, campagnes = export("paiements"), export("marches"), export("campagnes")
    if selection(nouveaux, payes, marches, campagnes) != nouveaux:
        raise ValueError()
    # Refaire le rapprochement sur la dernière édition, indépendamment de la
    # génération du catalogue. Exclure toute réécriture des totaux antérieurs.
    ajouts = pv.integrer(nouveaux, marches, campagnes)
    if (export("paiements", "") != sorted(payes + ajouts, key=pv.cle)
            or export("campagnes", "") != campagnes):
        raise ValueError()


def confirmer():
    actuels = selection(recevoir(), export("paiements"), export("marches"), export("campagnes"))
    if any(d not in actuels for d in lire_ajouts()):
        raise ValueError()


def main():
    if sys.argv[1:] == ["--preparer"]:
        n = preparer(recevoir())
        print(f"{n} paiement(s) à intégrer.")
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as f:
            print(f"ajouts={n}", file=f)
    elif sys.argv[1:] == ["--verifier"]:
        verifier()
    elif sys.argv[1:] == ["--confirmer"]:
        confirmer()
    else:
        raise ValueError()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Lot de paiements indisponible ou incohérent. Aucune fusion autorisée.") from None
