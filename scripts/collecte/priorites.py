"""Choisit des pistes de recherche à partir du registre courant, sans écrire."""
import argparse
import datetime as dt
import json
from pathlib import Path
from zoneinfo import ZoneInfo
from liens_publics import cle_url

PUBLIC = Path(__file__).resolve().parents[2] / "public/donnees"
CRENEAUX = (2, 8, 14, 20)


def tourner(liste, jour, taille):
    if not liste:
        return []
    i = (jour.toordinal() * taille) % len(liste)
    return (liste[i:] + liste[:i])[:taille]


def priorites(jour, heure, taille=8, public=PUBLIC):
    def lire(nom):
        return json.loads((public / (nom + ".json")).read_text(encoding="utf-8"))

    communes = {code: (nom, dep) for code, nom, dep in lire("communes")}
    campagnes = lire("campagnes")
    remises = {(r["code"], r["year"]) for r in campagnes if r["stage"] == "distribue"}
    territoires = {code for code, _ in remises}
    an = jour.year
    if heure == 14:
        cites = {cle_url(s["url"]) for r in campagnes for s in r["sources"]}
        pistes = [r for r in lire("collecte/file-documentaire")
                  if r["statut"] in {"a_lire", "a_recouper"} and r["indiceSenior"]
                  and (r["code"], r["annee"]) not in remises and cle_url(r["url"]) not in cites]
        # Le titre n'atteste jamais une remise. Le lieu et l'exercice restent à vérifier.
        fortes = [r for r in pistes if r["indiceRemise"]]
        autres = [r for r in pistes if not r["indiceRemise"]]
        choix = tourner(fortes, jour, (taille + 1) // 2)
        choix += tourner(autres, jour, taille - len(choix))
        return [{k: r[k] for k in ("commune", "code", "titre", "date", "url")} for r in choix]

    if heure == 8:
        manques = {(r["code"], r["year"]) for r in [*lire("marches"), *campagnes]
                   if r["code"] in communes and an - 1 <= r["year"] <= an
                   and (r["code"], r["year"]) not in remises}
        cas = sorted(manques)
    else:
        # Un département différent chaque jour, y compris les collectivités ultramarines.
        deps = sorted({d for _, d in communes.values() if d.startswith(("97", "98")) == (heure == 20)})
        if not deps:
            return []
        jour_num = jour.toordinal()
        dep = deps[jour_num % len(deps)]
        codes = sorted(c for c, (_, d) in communes.items() if d == dep and c not in territoires)
        if not codes:
            codes = sorted(c for c, (_, d) in communes.items() if d == dep and (c, an) not in remises)
        cas = [(c, an) for c in codes]
        # Changer aussi la sélection lors du retour dans un même département.
        jour = dt.date.fromordinal(1 + jour_num // len(deps))
    return [{"code": c, "commune": communes[c][0], "departement": communes[c][1], "annee_cible": a}
            for c, a in tourner(cas, jour, taille)]


if __name__ == "__main__":
    maintenant = dt.datetime.now(ZoneInfo("Europe/Paris"))
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--date", type=dt.date.fromisoformat, default=maintenant.date())
    p.add_argument("--heure", type=int, choices=CRENEAUX, default=max(
        (h for h in CRENEAUX if h <= maintenant.hour), default=20))
    args = p.parse_args()
    print(json.dumps(priorites(args.date, args.heure), ensure_ascii=False, indent=2))
