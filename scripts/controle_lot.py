"""Vérifier que le lot en attente ne touche que les fiches prévues."""
import json
import re
import subprocess
from depenses_validees import lire_catalogue, DOSSIER

def git(*args):
    return subprocess.check_output(["git",*args])

def verifier():
    chemins = git("diff","--name-only","--cached","-z").decode().split("\0")[:-1]
    fixes = {"data/edition.json", "public/donnees/campagnes.json", "public/donnees/campagnes.csv", "public/donnees/controle-marches-2026.csv"}
    ajouts = set(chemins)-fixes
    if not 1<=len(ajouts)<=20 or not all(re.fullmatch(r"data/depenses-validees/[a-z0-9-]{1,200}\.json", f) for f in ajouts):
        raise ValueError()
    if set(git("diff","--name-only","--cached","--diff-filter=A","-z").decode().split("\0")[:-1])!=ajouts:
        raise ValueError()
    avant = json.loads(git("show","HEAD:public/donnees/campagnes.json"))
    selection = lire_catalogue()
    if len(avant)!=len(selection) or len({c["id"] for c in avant})!=len(avant):
        raise ValueError()
    changées = {a["id"] for a,b in zip(avant,selection) if a!=b}
    if {f"data/depenses-validees/{i}.json" for i in changées} != ajouts:
        raise ValueError()
    from depenses_validees import _completer, valider
    for a,b in zip(avant,selection):
        if a["id"] not in changées:continue
        ajout = json.loads((DOSSIER/(a["id"]+".json")).read_text(encoding="utf-8"))
        _completer(a,valider(ajout,avant))
        if a!=b:raise ValueError()
    print("Lot limité aux montants demandés et à leurs justificatifs.")

def etat_pr(pr, depot, base, tete, branche):
    if (pr["state"]!="open" or pr["draft"] is not False
            or pr["head"]["repo"]["full_name"]!=depot or pr["head"]["ref"]!=branche
            or pr["head"]["sha"]!=tete or pr["base"]["ref"]!="main" or pr["base"]["sha"]!=base
            or pr["mergeable"] is False):
        raise ValueError()
    return "pret" if pr["mergeable"] is True and pr.get("mergeable_state")=="clean" else "attendre"

if __name__=="__main__":
    import sys
    try:
        if len(sys.argv)==6 and sys.argv[1]=="--etat-pr":
            print(etat_pr(json.load(sys.stdin),*sys.argv[2:]))
        elif len(sys.argv)==1:
            verifier()
        else:
            raise ValueError()
    except Exception:raise SystemExit("Le lot ou la PR ne correspond pas exactement aux changements attendus.") from None
