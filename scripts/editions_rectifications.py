"""Rejouer les rectifications sur la révision Git de référence avant fusion."""
from collections import Counter
import csv
from http.client import HTTPSConnection
import io
import json
import os
import re
import subprocess
import sys

if __package__:
    from . import rectifications_valides as pv
    from .editions_automatiques import SERVICE, _objet
else:
    import rectifications_valides as pv
    from editions_automatiques import SERVICE, _objet

MAX = 8 * 1024 * 1024
TAILLE = 20
EXPORTS = ("data/edition.json", "public/donnees/campagnes.json", "public/donnees/campagnes.csv")


def recevoir():
    cle = os.environ.get("CLE_EDITION", "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", cle):
        raise ValueError()
    c = HTTPSConnection(SERVICE, timeout=30)
    try:
        c.request("GET", "/api/rectifications", headers={"Authorization": "Bearer " + cle,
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
    if (type(lot) is not dict or set(lot) != {"rectifications"}
            or type(lot["rectifications"]) is not list or len(lot["rectifications"]) > 1000):
        raise ValueError()
    return lot["rectifications"]


def selection(decisions, campagnes, paiements, public=pv.PUBLIC, dossier=pv.DOSSIER):
    codes = Counter(d["code"] for d in decisions if isinstance(d, dict) and isinstance(d.get("code"), str))
    valides = []
    for d in decisions:
        try:
            d = pv.valider(d, campagnes, public, paiements=paiements, dossier=dossier)
        except ValueError:
            continue
        if codes[d["code"]] == 1:
            valides.append(d)
    pieces = Counter(pv.document(d["source"]) for d in valides)
    return sorted((d for d in valides if pieces[pv.document(d["source"])] == 1), key=pv.nom)


def preparer(decisions, dossier=pv.DOSSIER, public=pv.PUBLIC):
    if not decisions:
        return 0
    if dossier.is_symlink():
        raise ValueError()
    ajouts = selection(decisions, pv.lire(public / "campagnes.json"), pv.lire(public / "paiements.json"),
                       public, dossier)[:TAILLE]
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
        if chemin != "data/rectifications-validees/" + pv.nom(d):
            raise ValueError()
        decisions.append(d)
    return decisions


def export(nom, revision="HEAD"):
    return json.loads(git("show", revision + ":public/donnees/" + nom + ".json"), object_pairs_hook=_objet)


def _csv(campagnes):
    # Les colonnes restent celles du registre de référence. Une correction
    # du JSON ne doit pas servir à introduire une autre modification en CSV.
    texte = git("show", "HEAD:public/donnees/campagnes.csv").decode("utf-8-sig")
    champs = next(csv.reader(io.StringIO(texte), delimiter=";"))
    sortie = io.StringIO(newline="")
    auteur = csv.writer(sortie, delimiter=";")
    auteur.writerow(champs)
    def valeur(v):
        if isinstance(v, (list, dict)):
            return json.dumps(v, ensure_ascii=False, separators=(",", ":"))
        if isinstance(v, bool):
            return "oui" if v else "non"
        return v
    for c in campagnes:
        auteur.writerow([valeur(c.get(cle)) for cle in champs])
    return sortie.getvalue().encode("utf-8-sig").replace(b"\r\n", b"\n")


def verifier():
    nouveaux = lire_ajouts()
    campagnes, paiements = export("campagnes"), export("paiements")
    if selection(nouveaux, campagnes, paiements, dossier=None) != nouveaux:
        raise ValueError()
    pv.integrer(nouveaux, campagnes, paiements=paiements)
    if (pv.empreinte(export("campagnes", "")) != pv.empreinte(campagnes)
            or git("show", ":public/donnees/campagnes.csv").replace(b"\r\n", b"\n") != _csv(campagnes)):
        raise ValueError()
    avant, apres = (json.loads(git("show", r + ":data/edition.json"), object_pairs_hook=_objet)
                    for r in ("HEAD", ""))
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", apres["date"]) or apres != {**avant, "date": apres["date"]}:
        raise ValueError()


def confirmer():
    # Les fichiers indexés doivent toujours exister à l'identique dans le relais.
    nouveaux = lire_ajouts()
    actuels = selection(recevoir(), export("campagnes"), export("paiements"), dossier=None)
    if any(d not in actuels for d in nouveaux):
        raise ValueError()


def main():
    if sys.argv[1:] == ["--preparer"]:
        n = preparer(recevoir())
        print(f"{n} rectification(s) à intégrer.")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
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
        raise SystemExit("Lot de rectifications indisponible ou incohérent. Aucune fusion autorisée.") from None
