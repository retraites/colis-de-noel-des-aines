"""Rapproche les pistes de presse et les décisions de lecture avant de préparer la base."""

import argparse
import collections
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from liens_publics import RESEAUX, cle_url, publication

from presse import simple
from lexique import mention_senior

ROOT = Path(__file__).resolve().parents[2]
DATA, PUBLIC = ROOT / "data", ROOT / "public/donnees"


def lire(p):
    return json.loads(p.read_text(encoding="utf-8"))


def ecrire(p, v):
    p.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")


INDICE_REMISE = re.compile(
    r"\b(?:ont recu|a recu|ont remis|a remis|ont distribue|a distribue|"
    r"(?:colis|paniers?|coffrets?) (?:\w+ ){0,4}(?:distribues?|remis|livres?)|"
    r"(?:distribution|remise) (?:\w+ ){0,4}(?:a eu lieu|s est deroulee))\b"
)
ANNONCE = re.compile(
    r"\b(?:inscriptions?|inscri(?:re|vez)|ser(?:a|ont)|a retirer|seraient|"
    r"prochainement|vont etre|va etre|recherche de benevoles)\b"
)
# Balises, adresses électroniques et signes invisibles. Le relais public refuse la file entière pour un seul.
INTERDITS = re.compile("\\s*[\x00-\x1f\x7f<>@\u202a-\u202e\u2066-\u2069]+\\s*")


def articles_municipaux(passages, communes):
    liens = {}
    for passage in passages:
        code = passage["code"]
        for article in passage["pistes"]:
            cle = cle_url(article["url"])
            if cle in liens:
                # Un site partagé par plusieurs mairies ne permet pas de choisir le territoire.
                if liens[cle]["code"] != code:
                    liens[cle]["code"] = liens[cle]["commune"] = None
                continue
            liens[cle] = {
                "url": article["url"], "titre": article["titre"],
                "signalExtrait": article.get("signalExtrait", False),
                "editeur": urlsplit(passage["site"]).hostname,
                "annee": int(article["date"][:4]) if article["date"] else article.get("annee"), "code": code,
                "commune": communes.get(code), "date": article["date"],
                "canal": "publication-municipale", "origine": "collecte-mairies",
                "statut": "a_lire", "motif": None, "documents": [],
                "rattachement": "propose",
            }
    return liens


def construire(carnet=None):
    presse = lire(PUBLIC / "collecte/presse.json")
    flux = lire(PUBLIC / "collecte/flux-presse.json")
    veille = lire(PUBLIC / "collecte/veille-ouverte.json")
    communes = {c[0]: c[1] for c in lire(PUBLIC / "communes.json")}
    campagnes = lire(PUBLIC / "campagnes.json")
    notes = lire(carnet) if carnet else []
    if isinstance(notes, dict):
        notes = notes["observations"]
    connues = {(r["code"], r["year"]) for r in campagnes} | {
        (r["code"], r["annee"]) for r in notes
    }
    references = collections.defaultdict(set)
    # L'édition autonome ne transporte pas la base de rédaction. Conserver
    # ses anciens renvois, sans ressusciter une fiche supprimée du registre.
    precedente = PUBLIC / "collecte/file-documentaire.json"
    if not carnet and precedente.exists():
        for ligne in lire(precedente):
            for renvoi in ligne["documents"]:
                if renvoi.startswith("/veille-seniors#piece-"):
                    references[cle_url(ligne["url"])].add(renvoi)
    for r in campagnes:
        for s in r["sources"]:
            references[cle_url(s["url"])].add("/fiche/" + r["id"])
    for r in notes:
        for s in [r, *r.get("autresSources", [])]:
            references[cle_url(s["source"])].add("/veille-seniors#piece-" + r["id"])
    decisions = lire(DATA / "examens-recherche.json")
    videos = lire(PUBLIC / "collecte/videos.json")
    lignes = {}
    for p in [*flux["pistes"], *presse["pistes"]]:
        cle = cle_url(p["url"])
        lignes[cle] = {
            "url": p["url"],
            "titre": p["intitule"],
            "signalExtrait": p.get("signalExtrait", False),
            "editeur": p["editeur"],
            "annee": p["anneeIndex"],
            "code": p["codePropose"],
            "commune": p["communeProposee"],
            "date": p["datePublication"],
            "canal": "presse",
            "statut": "a_lire",
            "motif": None,
            "documents": [],
            "rattachement": "propose",
        }
    for v in videos["pistes"]:
        lignes[cle_url(v["url"])] = {
            "url": v["url"],
            "titre": v["titre"],
            "signalExtrait": v.get("signalExtrait", False),
            "editeur": v["editeur"],
            "annee": int(v["date"][:4]),
            "code": None,
            "commune": None,
            "date": v["date"],
            "canal": "reseau-social", "plateforme": "dailymotion", "lecture": "index",
            "statut": "a_lire",
            "motif": None,
            "documents": [],
            "rattachement": "propose",
        }
    visites = lire(PUBLIC / "collecte/mairies.json")
    mairies = articles_municipaux(visites, communes)
    for cle, ligne in mairies.items():
        lignes.setdefault(cle, ligne)
    for p in veille["pistes"]:
        cle = cle_url(p["url"])
        ancienne = lignes.get(cle, {})
        code = p.get("code") or ancienne.get("code")
        lignes[cle] = {
            **ancienne, **p, "url": ancienne.get("url") or p["url"],
            "signalExtrait": p.get("signalExtrait", False) or ancienne.get("signalExtrait", False),
            "annee": p["annee"] or ancienne.get("annee"), "date": p["date"] or ancienne.get("date"),
            "code": code, "commune": communes.get(code),
            "statut": "a_lire", "motif": None, "documents": [], "rattachement": "propose",
        }
    campagnes_reseaux = {}
    for campagne in campagnes:
        liens = [{"plateforme": ident[0], "url": source["url"]} for source in campagne["sources"]
                 if (ident := publication(source["url"]))]
        if liens:
            campagnes_reseaux[campagne["id"]] = liens
    for d in decisions:
        cle = cle_url(d["url"])
        if cle in lignes and lignes[cle]["statut"] != "a_lire":
            raise ValueError("Décision en double : " + d["url"])
        lignes[cle] = {**lignes.get(cle, {}), **d, "documents": [], "rattachement": "relu"}
    for cle, ligne in lignes.items():
        if cle in references and ligne["statut"] == "a_lire":
            ligne["statut"] = "cite"
            ligne["documents"] = sorted(references[cle])
        if ligne["canal"] == "reseau-social" and not ligne.get("plateforme"):
            ident = publication(ligne["url"])
            if ident:
                ligne["plateforme"] = ident[0]
        ligne["titre"] = INTERDITS.sub(" ", ligne["titre"]).strip()
        titre = simple(ligne["titre"])
        ligne["indiceRemise"] = bool(INDICE_REMISE.search(titre) and not ANNONCE.search(titre))
        ligne["indiceSenior"] = mention_senior(titre) or bool(ligne.get("signalExtrait"))
        ligne["nouvelExercice"] = bool(
            ligne["code"]
            and ligne["annee"]
            and (ligne["code"], ligne["annee"]) not in connues
        )
    ordre = {"a_lire": 0, "a_recouper": 1, "cite": 2, "ecarte": 3}
    lignes = sorted(
        lignes.values(),
        key=lambda l: (
            ordre[l["statut"]],
            not l["indiceRemise"],
            not l["nouvelExercice"],
            not l["indiceSenior"],
            -(l["annee"] or 0),
            l["editeur"],
            l["url"],
        ),
    )
    ecrire(PUBLIC / "collecte/file-documentaire.json", lignes)
    nb = collections.Counter(l["statut"] for l in lignes)
    table = []
    for f in presse["fonds"]:
        ars = [a for a in presse["archives"] if a["editeur"] == f["editeur"]]
        table.append(
            {
                **f,
                "lues": sum(a["etat"] == "lu" for a in ars),
                "echecs": sum(a["etat"] != "lu" for a in ars),
                "examines": sum(a["examines"] for a in ars),
                "pistes": len(
                    {
                        cle_url(p["url"])
                        for p in presse["pistes"]
                        if p["editeur"] == f["editeur"]
                    }
                ),
            }
        )
    sociaux = [l for l in lignes if l["canal"] == "reseau-social"]
    articles = [l for l in lignes if l["canal"] == "presse"]
    reseaux = []
    for ident, (nom, _) in RESEAUX.items():
        recherches = [j for j in veille["journal"] if j.get("plateforme") == ident]
        reseaux.append({"id": ident, "nom": nom, "pieces": sum(l.get("plateforme") == ident for l in sociaux),
                        "recherches": sum(j["mode"] in ("index-web", "index-api") for j in recherches),
                        "api": sum(j["mode"] == "api" and j["etat"] == "lu" for j in recherches),
                        "erreurs": sum(j["etat"] == "erreur" for j in recherches)})
    ecrire(
        DATA / "recherche-bilan.json",
        {
            "date": max(presse["date"], veille["date"], flux["date"], videos["date"],
                        max((p["date"] for p in visites if p["etat"] in {"parcouru", "partiel"}), default="")),
            "fonds": table,
            "statuts": dict(nb),
            "archivesLues": sum(f["lues"] for f in table),
            "examines": sum(f["examines"] for f in table),
            "urlsPresse": len(articles), "domainesPresse": len({urlsplit(l["url"]).hostname.removeprefix("www.") for l in articles}),
            "urlsSociales": len(sociaux), "reseaux": reseaux, "campagnesReseaux": campagnes_reseaux,
            "presseOuverte": {"repertoire": len(flux["annuaire"].get("titres", {})),
                             "imprimes": len(flux["annuaire"].get("imprimes", [])),
                             "sites": len(flux["passages"]),
                             "sitesLus": sum(p["lectures"] > 0 for p in flux["passages"]),
                             "entrees": sum(p["examines"] for p in flux["passages"]),
                             "recherches": sum(j.get("plateforme") == "presse" for j in veille["journal"]),
                             "pieces": len({cle_url(p["url"]) for p in [*flux["pistes"], *[p for p in veille["pistes"] if p["canal"] == "presse"]]})},
            "urlsMairies": len(mairies),
            "videos": {
                "pages": sum(p["etat"] == "lu" for p in videos["passages"]),
                "echecs": sum(p["etat"] == "erreur" for p in videos["passages"]),
                "examines": sum(p["examines"] for p in videos["passages"]),
                "pistes": len(videos["pistes"]),
            },
        },
    )
    print(len(lignes), "URL dans la file documentaire", dict(nb))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--carnet", type=Path, help="Export facultatif du carnet historique")
    construire(p.parse_args().carnet)
