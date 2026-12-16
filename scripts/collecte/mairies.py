"""Recherche par lots dans les actualités publiques des sites indiqués par la DILA."""

import argparse
import collections
import concurrent.futures
import datetime as dt
import gzip
import hashlib
import html
import io
import json
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

from verrou import reserver_sortie
from liens_publics import cle_url
from presse import simple
from lexique import TERMES_MAIRIES, piste_municipale, piste_senior

ROOT = Path(__file__).resolve().parents[2]
RESULTAT = ROOT / "public/donnees/collecte/mairies.json"
AGENT = "PanierPublic/1.0"


def lire(url, maximum):
    req = urllib.request.Request(
        url, headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"}
    )
    with urllib.request.urlopen(req, timeout=7) as rep:
        raw = rep.read(maximum + 1)
        if len(raw) > maximum:
            raise ValueError("taille")
        if raw[:2] == b"\x1f\x8b":
            with gzip.GzipFile(fileobj=io.BytesIO(raw)) as archive:
                raw = archive.read(maximum + 1)
            if len(raw) > maximum:
                raise ValueError("taille décompressée")
        return raw, rep.headers, rep.geturl()


def texte(valeur):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", valeur or "")).split())


def interroger(item):
    code, site = item
    maintenant = dt.datetime.now(dt.timezone.utc).date().isoformat()
    res = {"code": code, "site": site, "date": maintenant, "examines": 0, "pistes": []}
    hote = urllib.parse.urlsplit(site)
    chemin = site.rstrip("/") + "/wp-json/wp/v2/posts"
    robots = None
    try:
        try:
            raw, _, _ = lire(
                urllib.parse.urlunsplit(
                    (hote.scheme, hote.netloc, "/robots.txt", "", "")
                ),
                200000,
            )
            robots = urllib.robotparser.RobotFileParser()
            robots.parse(raw.decode("utf-8", "replace").splitlines())
            if not robots.can_fetch(AGENT, chemin):
                return {**res, "etat": "acces_restreint"}
        except urllib.error.HTTPError as err:
            if err.code in (401, 403, 429):
                return {**res, "etat": "acces_restreint"}
            if err.code >= 500:
                raise
        vus = set()
        complet = True
        res["termesLus"] = []
        for terme in TERMES_MAIRIES:
            for page in range(1, 21):
                params = {
                    "search": terme,
                    "per_page": 50,
                    "page": page,
                    "_fields": "id,date,link,title,excerpt",
                }
                url = chemin + "?" + urllib.parse.urlencode(params)
                if robots and not robots.can_fetch(AGENT, url):
                    return {**res, "etat": "partiel" if res["examines"] or res["termesLus"] else "acces_restreint"}
                raw, headers, final = lire(url, 1000000)
                rows = json.loads(raw)
                if not isinstance(rows, list) or "X-WP-TotalPages" not in headers:
                    raise ValueError("format")
                for row in rows:
                    if row["id"] in vus:
                        continue
                    vus.add(row["id"])
                    titre = texte(row["title"]["rendered"])
                    extrait = texte(row["excerpt"]["rendered"])
                    phrase = simple(titre + " " + extrait)
                    res["examines"] += 1
                    if not piste_municipale(phrase):
                        continue
                    date = str(row["date"])[:10]
                    if not ("2008-01-01" <= date <= maintenant) or not re.fullmatch(
                        r"\d{4}-\d{2}-\d{2}", date
                    ):
                        continue
                    lien = urllib.parse.urlsplit(row["link"])
                    if lien.scheme not in ("https", "http") or not lien.hostname:
                        continue
                    res["pistes"].append(
                        {
                            "url": row["link"],
                            "titre": titre[:420],
                            "signalExtrait": piste_senior(phrase),
                            "date": date,
                            "id": str(row["id"]),
                        }
                    )
                if page >= int(headers["X-WP-TotalPages"]):
                    break
                time.sleep(0.5)
            else:
                complet = False
            res["termesLus"].append(terme)
        return {**res, "etat": "parcouru" if complet else "partiel"}
    except urllib.error.HTTPError as e:
        etat = (
            "acces_restreint"
            if e.code in (401, 403, 429)
            else "indisponible"
            if e.code >= 500
            else "format_non_lisible"
        )
    except (ValueError, KeyError, TypeError, UnicodeError):
        etat = "format_non_lisible"
    except (OSError, EOFError):
        etat = "indisponible"
    return {
        **res,
        "etat": "partiel" if res["examines"] or res.get("termesLus") else etat,
    }


def doit_repasser(ancien, jour, renouveler_apres):
    etat = ancien.get("derniereErreur") or ancien["etat"]
    delai = min(renouveler_apres, {"indisponible": 2, "partiel": 7}.get(etat, renouveler_apres))
    tentative = dt.date.fromisoformat(ancien.get("dateTentative") or ancien["date"])
    return (jour - tentative).days >= delai


def fusionner_passage(ancien, nouveau):
    if not ancien:
        return nouveau
    # Les archives d'une mairie peuvent disparaître même après une lecture réussie.
    pistes = {cle_url(p["url"]): p for p in ancien["pistes"] + nouveau["pistes"]}
    if ancien["etat"] in {"parcouru", "partiel"} and nouveau["etat"] not in {"parcouru", "partiel"}:
        return {**ancien, "pistes": list(pistes.values()), "dateTentative": nouveau["date"],
                "derniereErreur": nouveau["etat"]}
    return {**nouveau, "pistes": list(pistes.values())}


def composer_lot(groupes, limite, jour):
    """Décaler le premier département chaque jour et réserver des places aux autres communes."""
    files = {}
    for priorite, departements in groupes.items():
        decalage = jour.toordinal() % max(1, len(departements))
        files[priorite] = collections.deque(d for d in departements[decalage:] + departements[:decalage] if d)
    lot = []
    while len(lot) < limite and any(files.values()):
        priorite = len(lot) % 3 != 2
        actifs = files[priorite] or files[not priorite]
        groupe = actifs.popleft()
        lot.append(groupe.popleft())
        if groupe:
            actifs.append(groupe)
    return lot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limite", type=int, default=300)
    parser.add_argument("--parallele", type=int, default=8)
    parser.add_argument(
        "--renouveler-apres",
        type=int,
        default=30,
        help="Âge en jours avant un nouveau passage",
    )
    args = parser.parse_args()
    if min(args.limite, args.renouveler_apres) < 0 or args.parallele < 1:
        parser.error("Indiquer un volume et un délai positifs ou nuls et au moins un site en parallèle.")
    with reserver_sortie(RESULTAT):
        collecter(args)


def collecter(args):
    deja = (
        {r["code"]: r for r in json.loads(RESULTAT.read_text())}
        if RESULTAT.exists()
        else {}
    )

    def sauver():
        temp = RESULTAT.with_suffix(".tmp")
        temp.write_text(
            json.dumps(
                sorted(deja.values(), key=lambda r: r["code"]),
                ensure_ascii=False,
                separators=(",", ":"),
            )
            + "\n"
        )
        temp.replace(RESULTAT)

    jour = dt.date.today()
    annee = jour.year
    pub = ROOT / "public/donnees"
    remises = {
        (r["code"], r["year"]) for r in json.loads((pub / "campagnes.json").read_text())
        if r["stage"] == "distribue"
    }
    prioritaires = {
        r["code"] for r in json.loads((pub / "marches.json").read_text())
        if annee - 1 <= r["year"] <= annee and (r["code"], r["year"]) not in remises
    }
    groupes = {True: [], False: []}
    utilise = set()
    for f in sorted((ROOT / "public/donnees/sites-mairies").glob("*.json")):
        candidats = {True: [], False: []}
        for code, (site, _) in json.loads(f.read_text()).items():
            if not site or not site.startswith(("https://", "http://")):
                continue
            ancien = deja.get(code)
            if ancien and not doit_repasser(ancien, jour, args.renouveler_apres):
                continue
            host = urllib.parse.urlsplit(site).hostname
            if not host or host in utilise:
                continue
            utilise.add(host)
            candidats[code in prioritaires].append((code, site))
        for priorite, communes in candidats.items():
            # Un jour sur trois, remettre les visites échues en tête. Dans les deux
            # cas, les plus anciennes passent avant les échecs tout récents.
            def rang(pair):
                ancienne = deja.get(pair[0], {})
                return (bool(ancienne) != (jour.toordinal() % 3 == 0),
                        ancienne.get("dateTentative") or ancienne.get("date", ""),
                        hashlib.sha256(pair[0].encode()).digest())
            communes.sort(key=rang)
            groupes[priorite].append(collections.deque(communes))
    lot = composer_lot(groupes, args.limite, jour)
    with concurrent.futures.ThreadPoolExecutor(
        max_workers=min(16, max(1, args.parallele))
    ) as pool:
        for i, tache in enumerate(
            concurrent.futures.as_completed(
                [pool.submit(interroger, item) for item in lot]
            ),
            1,
        ):
            r = tache.result()
            deja[r["code"]] = fusionner_passage(deja.get(r["code"]), r)
            if i % 20 == 0:
                sauver()
    sauver()
    print(
        len(lot),
        "sites interrogés dans ce lot.",
        dict(collections.Counter(r["etat"] for r in deja.values())),
        sum(len(r["pistes"]) for r in deja.values()),
        "pistes dans le relevé.",
    )


if __name__ == "__main__":
    main()
