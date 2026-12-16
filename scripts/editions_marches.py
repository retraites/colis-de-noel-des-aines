"""Publier par lots les marchés documentés, sans accès aux échanges privés."""
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys

if __package__:
    from . import marches_valides as mv
    from .editions_automatiques import SERVICE, _objet
else:
    import marches_valides as mv
    from editions_automatiques import SERVICE, _objet

MAX = 8 * 1024 * 1024
EXPORTS = ("data/edition.json", "data/index-marches.json", "data/couverture-communes.json",
           "public/donnees/marches.json", "public/donnees/marches.csv",
           "public/donnees/marches-manifeste.json", "public/donnees/controle-marches-2026.csv",
           "public/donnees/couverture-communes.csv")


def recevoir():
    cle = os.environ.get("CLE_EDITION", "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", cle):
        raise ValueError()
    c = HTTPSConnection(SERVICE, timeout=30)
    try:
        # Ne jamais envoyer la clé à une URL fournie par une décision.
        c.request("GET", "/api/marches", headers={"Authorization": "Bearer " + cle,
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
    if (not isinstance(lot, dict) or set(lot) != {"marches"}
            or not isinstance(lot["marches"], list) or len(lot["marches"]) > 1000):
        raise ValueError()
    return lot["marches"]


def preparer(decisions, dossier=mv.DOSSIER, fonds=mv.FONDS, public=mv.PUBLIC, pistes=mv.PISTES):
    if not decisions:
        return 0
    if dossier.is_symlink():
        raise ValueError()
    lignes = mv.reunir(mv.charger(fonds), mv.charger(pistes))
    ajouts = mv.selection(lignes, decisions, mv.charger(public / "marches.json"), public)
    if ajouts:
        dossier.mkdir(exist_ok=True)
        for obj in ajouts:
            # Aucun écrasement, y compris si un lot repasse sur un état périmé.
            with (dossier / (mv.identifiant(obj) + ".json")).open("x", encoding="utf-8", newline="\n") as f:
                json.dump(obj, f, ensure_ascii=False, indent=2)
                f.write("\n")
    return len(ajouts)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=mv.ROOT)


def lire_ajouts():
    chemins = set(git("diff", "--cached", "--name-only", "-z").decode().split("\0")[:-1])
    ajouts = chemins.difference(EXPORTS)
    nouveaux = set(git("diff", "--cached", "--diff-filter=A", "--name-only", "-z").decode().split("\0")[:-1])
    if not 1 <= len(ajouts) <= 30 or ajouts != nouveaux:
        raise ValueError()
    decisions = []
    for chemin in sorted(ajouts):
        fichier = mv.ROOT / chemin
        if fichier.parent != mv.DOSSIER or fichier.is_symlink():
            raise ValueError()
        d = json.loads(git("show", ":" + chemin), object_pairs_hook=_objet)
        if chemin != "data/marches-valides/" + mv.identifiant(d) + ".json":
            raise ValueError()
        decisions.append(d)
    return decisions


def valider_lot(fonds, avant, apres, decisions):
    # Reconstituer chaque ligne à partir du fonds de main. Une modification
    # d’un lot antérieur, d’un prix ou d’un autre champ interrompt la fusion.
    if mv.selection(fonds, decisions, avant) != decisions:
        raise ValueError()
    attendu = {m["id"]: m for m in avant}
    bruts = {m["id"]: m for m in fonds}
    for d in decisions:
        attendu[d["id"]] = mv.completer(bruts[d["id"]], d)
    if (len(apres) != len(avant) + len(decisions)
            or [attendu[m["id"]] for m in fonds if m["id"] in attendu] != apres):
        raise ValueError()


def verifier():
    decisions = lire_ajouts()
    fonds = mv.reunir(json.loads(git("show", "HEAD:data/contrats.json")),
                      json.loads(git("show", "HEAD:data/marches-a-relire.json")))
    valider_lot(fonds,
                json.loads(git("show", "HEAD:public/donnees/marches.json")),
                json.loads(git("show", ":public/donnees/marches.json")), decisions)


def confirmer():
    # Après les tests, écarter un lot retiré ou contredit pendant le traitement.
    actuelles = recevoir()
    ids = [mv.identifiant(d) for d in actuelles]
    if len(set(ids)) != len(ids) or any(d not in actuelles for d in lire_ajouts()):
        raise ValueError()


def main():
    if sys.argv[1:] == ["--preparer"]:
        n = preparer(recevoir())
        print(f"{n} marché(s) à intégrer.")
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
        raise SystemExit("Lot de marchés indisponible ou incohérent. Aucune fusion autorisée.") from None
