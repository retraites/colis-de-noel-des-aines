"""Reprend les pistes des relevés que l'intégration n'a pas publiés.

Un passage dont l'intégration échoue ne doit perdre aucune piste. Le passage
suivant ajoute à son relevé les pistes de ces relevés, sans retirer ni
réécrire celles du registre du moment. Seules les pistes sont reprises. Les
journaux, les dates et les états de lecture restent ceux du relevé du moment,
sauf pour une mairie que ce relevé n'avait pas encore lue.

Une piste au format périmé ou à l'adresse non publique est laissée de côté :
un ancien relevé ne doit jamais empêcher le passage du jour.
"""
import argparse
import json
from pathlib import Path
import sys

from liens_publics import adresse_publique, cle_url
from mairies import fusionner_passage

ROOT = Path(__file__).resolve().parents[2]
COLLECTE = Path("public/donnees/collecte")
# Seuls les relevés recopiés par l'intégration sont repris. Pour chacun : l'identité
# d'une piste et les champs que la file documentaire lit toujours.
MAIRIES = "mairies"
CHAMPS_MAIRIES = {"url", "titre", "date"}
PRESSE = {"url", "intitule", "editeur", "anneeIndex", "codePropose", "communeProposee", "datePublication"}
AUTRES = {
    "flux-presse": (lambda p: cle_url(p["url"]), PRESSE),
    "presse": (lambda p: cle_url(p["url"]), PRESSE),
    "videos": (lambda p: cle_url(p["url"]), {"url", "titre", "editeur", "date"}),
    "veille-ouverte": (lambda p: cle_url(p["url"]), {"url", "annee", "date"}),
    # Une même page archivée peut servir à plusieurs communes.
    "pages-archivees": (lambda p: (p["code"], cle_url(p["url"])), {"url", "code", "annee"}),
}


class Ignore(ValueError):
    """Relevé non reconnu, laissé de côté sans bloquer la reprise des autres."""


def lire(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def ecrire(chemin, valeur):
    # Même écriture que les collecteurs : compacte, UTF-8, fin de ligne Unix.
    temp = chemin.with_suffix(".reprise")
    temp.write_text(json.dumps(valeur, ensure_ascii=False, separators=(",", ":")) + "\n",
                    encoding="utf-8", newline="\n")
    temp.replace(chemin)


def champs_communs(elements, requis):
    """Champs présents partout dans le relevé du moment : le format attendu d'une reprise."""
    communs = None
    for e in elements:
        communs = set(e) if communs is None else communs & set(e)
    return set(requis) | (communs or set())


def piste_valide(p, champs):
    return (isinstance(p, dict) and champs <= p.keys() and isinstance(p.get("url"), str)
            and adresse_publique(p["url"]))


def moment(visite):
    return visite.get("dateTentative") or visite.get("date") or ""


def fusionner_mairies(actuel, ancien):
    """Additionner les pistes d'une ancienne visite. La visite la plus récente garde son état."""
    if not isinstance(actuel, list) or not isinstance(ancien, list):
        raise Ignore("liste de visites attendue")
    champs = champs_communs((p for v in actuel for p in v["pistes"]), CHAMPS_MAIRIES)
    champs_visite = champs_communs(actuel, {"code", "date", "etat", "pistes", "site"})
    visites = {v["code"]: v for v in actuel}
    ajouts = ecartees = 0
    for visite in ancien:
        if not (isinstance(visite, dict) and champs_visite <= visite.keys()
                and isinstance(visite["code"], str) and isinstance(visite["pistes"], list)):
            ecartees += len(visite["pistes"]) if isinstance(visite, dict) and isinstance(visite.get("pistes"), list) else 0
            continue
        presente = visites.get(visite["code"])
        connues = {cle_url(p["url"]) for p in presente["pistes"]} if presente else set()
        nouvelles = {}
        for p in visite["pistes"]:
            if not piste_valide(p, champs):
                ecartees += 1
            elif cle_url(p["url"]) not in connues:
                nouvelles.setdefault(cle_url(p["url"]), p)
        if not nouvelles:
            continue
        visite = {**visite, "pistes": list(nouvelles.values())}
        if presente is None:
            visites[visite["code"]] = visite
        elif moment(visite) > moment(presente):
            visites[visite["code"]] = fusionner_passage(presente, visite)
        else:
            visites[visite["code"]] = fusionner_passage(visite, presente)
        ajouts += len(nouvelles)
    return sorted(visites.values(), key=lambda v: v["code"]), ajouts, ecartees


def fusionner_pistes(nom, actuel, ancien):
    """Ajouter à la fin les pistes inconnues. Le collecteur les classera à son prochain passage."""
    if not (isinstance(actuel, dict) and isinstance(actuel.get("pistes"), list)
            and isinstance(ancien, dict) and isinstance(ancien.get("pistes"), list)):
        raise Ignore("relevé sans pistes")
    cle, requis = AUTRES[nom]
    champs = champs_communs(actuel["pistes"], requis)
    connues = {cle(p) for p in actuel["pistes"]}
    nouvelles, ecartees = [], 0
    for p in ancien["pistes"]:
        if not piste_valide(p, champs):
            ecartees += 1
        elif cle(p) not in connues:
            connues.add(cle(p))
            nouvelles.append(p)
    fusion = {**actuel, "pistes": actuel["pistes"] + nouvelles} if nouvelles else actuel
    return fusion, len(nouvelles), ecartees


def lots(chemins):
    """Un dossier de relevé, ou un dossier qui en contient un par passage, du plus ancien au plus récent."""
    for chemin in chemins:
        if (chemin / COLLECTE).is_dir():
            yield chemin
        elif chemin.is_dir():
            sous = [d for d in chemin.iterdir() if (d / COLLECTE).is_dir()]
            yield from sorted(sous, key=lambda d: (len(d.name), d.name))


def reprendre(racine, chemins, ecartees=None):
    """Fusionner en mémoire, puis écrire chaque relevé modifié en une fois.

    Renvoie les pistes ajoutées par relevé. Les pistes laissées de côté sont comptées
    dans `ecartees` pour que le journal du passage les signale."""
    courants, ajouts = {}, {}
    ecartees = {} if ecartees is None else ecartees
    for lot in lots(chemins):
        for nom in (MAIRIES, *AUTRES):
            source = lot / COLLECTE / (nom + ".json")
            cible = racine / COLLECTE / (nom + ".json")
            if not source.is_file() or source.is_symlink() or not cible.is_file():
                continue
            try:
                actuel = courants[nom] if nom in courants else lire(cible)
                ancien = lire(source)
                if nom == MAIRIES:
                    fusion, n, refus = fusionner_mairies(actuel, ancien)
                else:
                    fusion, n, refus = fusionner_pistes(nom, actuel, ancien)
            except (Ignore, ValueError, KeyError, TypeError, AttributeError) as exc:
                print(f"Relevé {nom} ignoré dans {lot.name} : {type(exc).__name__}.", file=sys.stderr)
                continue
            if refus:
                ecartees[nom] = ecartees.get(nom, 0) + refus
            if n:
                courants[nom] = fusion
                ajouts[nom] = ajouts.get(nom, 0) + n
    for nom, valeur in courants.items():
        ecrire(racine / COLLECTE / (nom + ".json"), valeur)
    return ajouts


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("dossiers", nargs="+", type=Path,
                   help="Relevé téléchargé, ou dossier contenant un relevé par passage")
    p.add_argument("--racine", type=Path, default=ROOT, help=argparse.SUPPRESS)
    args = p.parse_args()
    ecartees = {}
    ajouts = reprendre(args.racine, args.dossiers, ecartees)
    print(sum(ajouts.values()), "piste(s) reprise(s) de relevés non intégrés.", ajouts)
    if ecartees:
        print(sum(ecartees.values()), "piste(s) au format périmé ou à l'adresse non publique laissée(s) de côté.",
              ecartees)


if __name__ == "__main__":
    main()
