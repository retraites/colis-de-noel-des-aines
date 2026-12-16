"""Recherche dans le catalogue public Dailymotion par année de publication et par expression."""

import argparse
import concurrent.futures
import datetime as dt
import html
import json
import re
import time
from pathlib import Path
from urllib.parse import urlencode

from presse import PUBLIC, lire, sauvegarder, simple
from lexique import piste_senior

API = "https://api.dailymotion.com/videos"
REQUETES = ("colis aînés", "panier gourmand seniors", "colis de Noël CCAS",
            "colis des anciens", "coffrets gourmands retraités", "paniers garnis CCAS")


def timestamp(jour):
    return int(dt.datetime.combine(jour, dt.time(), tzinfo=dt.timezone.utc).timestamp())


def consulter(tache):
    an, terme, page, arret = tache
    fin = min(dt.date(an + 1, 1, 1), arret + dt.timedelta(days=1))
    params = {
        "search": terme,
        "limit": 100,
        "page": page,
        "sort": "relevance",
        "fields": "id,title,url,created_time,owner.screenname,description",
        "created_after": timestamp(dt.date(an, 1, 1)) - 1,
        "created_before": timestamp(fin),
    }
    url = API + "?" + urlencode(params)
    passage = {
        "annee": an,
        "requete": terme,
        "page": page,
        "date": arret.isoformat(),
        "url": url,
        "etat": "lu",
        "examines": 0,
        "candidats": 0,
        "suite": False,
    }
    pistes = {}
    try:
        obj = json.loads(lire(url))
        if not isinstance(obj.get("list"), list) or not isinstance(
            obj.get("has_more"), bool
        ):
            raise TypeError("format de réponse inattendu")
        for v in obj["list"]:
            if not (v.get("id") and v.get("created_time") and v.get("title")):
                continue
            jour = dt.datetime.fromtimestamp(
                v["created_time"], tz=dt.timezone.utc
            ).date()
            passage["examines"] += 1
            titre = html.unescape(v["title"]).strip()
            description = html.unescape(
                re.sub("<[^>]*>", " ", v.get("description") or "")
            )
            texte = simple(titre + " " + description)
            if (
                jour.year != an
                or jour > arret
                or not piste_senior(texte)
            ):
                continue
            ident = v["id"]
            if not re.fullmatch("[a-zA-Z0-9]+", ident):
                continue
            pistes[ident] = {
                "id": ident,
                "url": "https://www.dailymotion.com/video/" + ident,
                "titre": titre[:400],
                "signalExtrait": True,
                "editeur": v.get("owner.screenname") or "Compte Dailymotion",
                "date": jour.isoformat(),
            }
        passage["candidats"] = len(pistes)
        passage["suite"] = obj["has_more"] and page < 10
        passage["plafond"] = obj["has_more"] and page >= 10
    except (OSError, ValueError, KeyError, TypeError, EOFError) as exc:
        passage.update(etat="erreur", motif=str(exc)[:160], examines=0, candidats=0)
        pistes.clear()
    return passage, pistes


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    p.add_argument(
        "--pages", type=int, default=60, help="Budget de requêtes pour ce passage"
    )
    p.add_argument("--sortie", type=Path, default=PUBLIC / "collecte/videos.json")
    args = p.parse_args()
    if args.pages < 1:
        p.error("le nombre de pages doit être positif")
    etat = (
        json.loads(args.sortie.read_text())
        if args.sortie.exists()
        else {"passages": [], "pistes": []}
    )
    passages = {(v["annee"], v["requete"], v["page"]): v for v in etat["passages"]}
    pistes = {v["id"]: v for v in etat["pistes"]}
    # Une page pour chaque année et expression avant d'explorer davantage une seule combinaison.
    annuaire = json.loads((PUBLIC / "millesimes-communes.json").read_text())
    annees = sorted(a for a in map(int, annuaire) if a <= args.date.year)
    restant = args.pages

    def sauver():
        sauvegarder(
            args.sortie,
            {
                "date": args.date.isoformat(),
                "requetes": REQUETES,
                "passages": [passages[k] for k in sorted(passages)],
                "pistes": [pistes[k] for k in sorted(pistes)],
            },
        )

    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for page in range(1, 11):
            taches = []
            for an in annees:
                for terme in REQUETES:
                    precedent = passages.get((an, terme, page - 1), {})
                    if page > 1 and not (
                        precedent.get("suite") and precedent["etat"] == "lu"
                    ):
                        continue
                    deja = passages.get((an, terme, page), {})
                    if (
                        deja.get("dateTentative", deja.get("date"))
                        == args.date.isoformat()
                    ):
                        continue
                    if deja.get("etat") == "lu" and an < int(deja["date"][:4]):
                        continue
                    taches.append((an, terme, page, args.date))
            # Les combinaisons jamais examinées passent avant les actualisations.
            taches.sort(key=lambda t: t[:3] in passages)
            for debut in range(0, min(restant, len(taches)), 3):
                lot = taches[debut : debut + min(3, restant)]
                for passage, nouveaux in pool.map(consulter, lot):
                    k = passage["annee"], passage["requete"], page
                    if (
                        passage["etat"] == "erreur"
                        and passages.get(k, {}).get("etat") == "lu"
                    ):
                        passages[k].update(
                            dateTentative=passage["date"],
                            derniereErreur=passage["motif"],
                        )
                    else:
                        passages[k] = passage
                    pistes.update(nouveaux)
                    restant -= 1
                sauver()
                time.sleep(0.35)
            if restant <= 0:
                break
    sauver()
    print(
        len(passages),
        "pages consignées,",
        len(pistes),
        "vidéos distinctes à rapprocher des sources.",
    )


if __name__ == "__main__":
    main()
