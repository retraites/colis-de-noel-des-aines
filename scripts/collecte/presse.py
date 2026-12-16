"""Dépouille les plans de site et les sommaires quotidiens de tous les médias."""

import argparse
import concurrent.futures
import datetime as dt
import gzip
import hashlib
import io
import json
import re
import time
import unicodedata
import urllib.error
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET
from functools import cache
from pathlib import Path
from urllib.parse import unquote, urlsplit

from archives_quotidiennes import QUOTIDIENS, lire_sommaire, numeros
from verrou import reserver_sortie
from lexique import PANIER, HORS_SUJET, NOMBRE_AVANT_COLIS, mention_senior, piste_senior

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "public/donnees"
AGENT = "PanierPublic/1.0"
FONDS = {
    "La Dépêche du Midi": "https://www.ladepeche.fr/sitemap.xml",
    "ici · France Bleu": "https://www.ici.fr/sitemap.xml",
    "Nice-Matin": "https://www.nicematin.com/sitemap.xml",
    "LINFO.re": "https://www.linfo.re/sitemap-articles.xml",
    "Outre-mer La 1ère": "https://la1ere.franceinfo.fr/ftv_sitemap.xml",
    "Info Chalon": "https://www.info-chalon.com/sitemap-actu/",
}
PUBLIC_OU_FETES = re.compile(
    r"\b(?:ccas|cias|noel|fetes|fin d annee|gourmands?|garnis?|alimentaires?|solidaires?|reveillon)\b"
)
MAX_BYTES = 48_000_000


def simple(valeur):
    v = unicodedata.normalize(
        "NFD", valeur.casefold().replace("œ", "oe").replace("æ", "ae")
    )
    v = "".join(c for c in v if not unicodedata.combining(c))
    return " ".join(re.findall("[a-z0-9]+", v))


def sauvegarder(chemin, valeur):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    tmp = chemin.with_suffix(".tmp")
    tmp.write_text(json.dumps(valeur, ensure_ascii=False, separators=(",", ":")) + "\n")
    tmp.replace(chemin)


def lire(url):
    req = urllib.request.Request(
        url, headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"}
    )
    with urllib.request.urlopen(req, timeout=16) as rep:
        raw = rep.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("archive trop volumineuse")
    if raw.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as z:
            raw = z.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("archive décompressée trop volumineuse")
    return raw


def politique(url):
    hote = urlsplit(url)
    robots = urllib.robotparser.RobotFileParser()
    try:
        contenu = lire(f"{hote.scheme}://{hote.netloc}/robots.txt")
    except urllib.error.HTTPError as e:
        if e.code not in (404, 410):
            raise
        contenu = b""
    robots.parse(contenu.decode("utf-8", "replace").splitlines())
    return robots


def liste_communes():
    geo = {c[0]: c for c in json.loads((PUBLIC / "communes.json").read_text())}
    deltas = json.loads((PUBLIC / "variations-communes.json").read_text())
    annees = json.loads((PUBLIC / "millesimes-communes.json").read_text())
    result = {}
    nom_normalise = cache(simple)
    for an in sorted(map(int, annees), reverse=True):
        if str(an) in deltas:
            ch = deltas[str(an)]
            for k in ch["supprimer"]:
                geo.pop(k, None)
            geo.update((r[0], r) for r in ch["inscrire"])
        noms = {}
        for code, nom, _ in geo.values():
            cle = nom_normalise(nom)
            noms[cle] = None if cle in noms else (code, nom)
        result[an] = noms
    return result


def piste_article(url, periode, communes, titre="", date="", extrait=""):
    p = urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        return None
    slug = unquote(p.path.rstrip("/").rsplit("/", 1)[-1])
    slug = re.sub(r"\.(?:html?|php)$", "", slug, flags=re.IGNORECASE)
    slug = re.sub(r"^\d+-|-\d+$", "", slug).replace("-", " ")
    titre = titre.strip()
    mots = simple(titre + " " + slug + " " + extrait)
    if not PANIER.search(mots) or HORS_SUJET.search(mots):
        return None
    if not (mention_senior(mots) or PUBLIC_OU_FETES.search(mots)):
        return None
    hors_sujet = re.search(r"\b(idees? cadeaux|conseils? du facteur|contrefacons?|frais de port)\b", mots)
    if hors_sujet and not re.search(r"\b(aines?|seniors?|retraites?|ccas|cias|ehpad|municipalite|mairie|beneficiaires?)\b", mots):
        return None
    date = date[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        match = re.search(r"/(\d{4})/(\d\d)/(\d\d)/", p.path)
        date = "-".join(match.groups()) if match else None
    annee = int((date or periode)[:4]) if date or periode else None
    mots_slug = simple(slug).split()
    # Seul un nom complet et univoque en tête d'intitulé fournit une hypothèse.
    # L'exercice et la commune sont confirmés ensuite dans le corps de l'article.
    suggestion = None
    noms = communes.get(annee, {})
    for taille in range(min(9, len(mots_slug) - 1), 0, -1):
        nom = " ".join(mots_slug[:taille])
        if nom in noms and not NOMBRE_AVANT_COLIS.match(simple(slug)):
            if mots_slug[taille] in {
                "colis",
                "paniers",
                "panier",
                "coffrets",
                "cabas",
                "corbeilles",
                "des",
                "les",
                "le",
                "la",
                "un",
                "une",
                "distribution",
                "remise",
                "noel",
                "de",
                "du",
            }:
                suggestion = noms[nom]
            break
    return {
        "url": url,
        "intitule": titre or slug,
        "signalExtrait": piste_senior(mots),
        "titreEditeur": bool(titre),
        "datePublication": date,
        "anneeIndex": annee,
        "codePropose": suggestion[0] if suggestion else None,
        "communeProposee": suggestion[1] if suggestion else None,
    }


def articles_xml(doc):
    if doc.tag.rsplit("}", 1)[-1] != "urlset":
        raise ValueError("format d’archive non reconnu")
    for ligne in doc.findall("./{*}url"):
        yield (
            (ligne.findtext("./{*}loc") or "").strip(),
            ligne.findtext(".//{*}news/{*}title") or "",
            ligne.findtext(".//{*}publication_date") or "",
            "",
        )


def depouiller(editeur, index, edition, communes, options, cache):
    # Les archives terminées de l'édition restent des points de reprise dans un autre environnement.
    precedents = {a["url"]: a for a in edition["archives"] if a["editeur"] == editeur}
    jour = options.date.isoformat()
    periode_actuelle = jour[:7]
    hote = urlsplit(index).hostname
    journal = []
    erreur_index = None
    quotidien = editeur in QUOTIDIENS

    # Une archive quotidienne est close le lendemain, une archive mensuelle le mois suivant.
    def archive_close(archive, periode):
        return (
            archive["etat"] == "lu" and periode
            and periode < archive["date"][:len(periode)]
        )

    def a_traiter(url, periode):
        ancien = precedents.get(url)
        if not ancien:
            return not options.reprendre_erreurs
        if options.reprendre_erreurs:
            return ancien["etat"] == "erreur" or bool(ancien.get("derniereErreur"))
        tentative = ancien.get("dateTentative") or ancien["date"]
        return tentative != jour and not archive_close(ancien, periode)

    lots = list(numeros(index, options.depuis, options.jusquau)) if quotidien else []
    if quotidien and not any(a_traiter(*lot) for lot in lots):
        return editeur, journal, len(lots), None
    try:
        robots = politique(index)
        delai = max(0.35, robots.crawl_delay(AGENT) or 0)

        def charger(url):
            if urlsplit(url).hostname != hote or not robots.can_fetch(AGENT, url):
                raise ValueError("accès limité par le site")
            time.sleep(delai)
            return lire(url)

        racine = None if quotidien else ET.fromstring(charger(index))
        direct = racine is not None and racine.tag.rsplit("}", 1)[-1] == "urlset"
        if direct:
            lots = [(index, None)]
        elif racine is not None:
            if racine.tag.rsplit("}", 1)[-1] != "sitemapindex":
                raise ValueError("format de l’index non reconnu")
            for element in racine.findall("./{*}sitemap/{*}loc"):
                url = (element.text or "").strip()
                if urlsplit(url).hostname != hote:
                    continue
                periode = re.search(r"(20\d\d)-(0[1-9]|1[0-2])(?:[_\-.]|$)", url)
                if periode:
                    if periode[0][:7] > periode_actuelle:
                        continue
                    lots.append((url, periode[0][:7]))
                else:
                    lots.append((url, None))

        for ancien in precedents.values():
            lots.extend((url, None) for url in ancien.get("enfants", []))

        def priorite(lot):
            url, periode = lot
            if quotidien:
                return (url in precedents, -int(periode.replace("-", "")), url)
            mois = periode[5:7] if periode else ""
            return (
                url in precedents,
                mois not in {"12", "01", "11"},
                -int(periode.replace("-", "")) if periode else 0,
                url,
            )

        traites = 0
        for url, periode in sorted(set(lots), key=priorite):
            if not a_traiter(url, periode):
                continue
            fichier = cache / (hashlib.sha256(url.encode()).hexdigest() + ".json")
            if fichier.exists() and not options.reprendre_erreurs:
                local = json.loads(fichier.read_text())
                if local["archive"]["date"] == jour or archive_close(local["archive"], periode):
                    journal.append(local)
                    continue
            if traites >= options.lots_par_fonds:
                continue
            archive = {
                "url": url,
                "editeur": editeur,
                "periode": periode,
                "date": jour,
                "examines": 0,
                "etat": "lu",
            }
            pistes = {}
            try:
                if quotidien:
                    articles = lire_sommaire(charger(url), url, periode)
                else:
                    doc = racine if direct else ET.fromstring(charger(url))
                    if doc.tag.rsplit("}", 1)[-1] == "sitemapindex":
                        archive["enfants"] = sorted({
                            (e.text or "").strip() for e in doc.findall("./{*}sitemap/{*}loc")
                            if urlsplit((e.text or "").strip()).hostname == hote
                        })
                        articles = ()
                    else:
                        articles = articles_xml(doc)
                for article, titre, date, extrait in articles:
                    if not article:
                        continue
                    archive["examines"] += 1
                    resultat = piste_article(article, periode, communes, titre, date, extrait)
                    if resultat and not (
                        resultat["datePublication"]
                        and resultat["datePublication"] > jour
                    ):
                        pistes[article] = {
                            **resultat,
                            "editeur": editeur,
                            "archive": url,
                        }
            except (OSError, ValueError, ET.ParseError, EOFError) as exc:
                archive.update(etat="erreur", motif=str(exc)[:140], examines=0)
                pistes.clear()
            archive["candidats"] = len(pistes)
            passage = {"archive": archive, "pistes": list(pistes.values())}
            sauvegarder(fichier, passage)
            journal.append(passage)
            traites += 1
        return editeur, journal, len(lots), None
    except (OSError, ValueError, ET.ParseError, EOFError) as exc:
        erreur_index = str(exc)[:140]
    return editeur, journal, None, erreur_index


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--lots-par-fonds", type=int, default=24)
    p.add_argument(
        "--reprendre-erreurs",
        action="store_true",
        help="Réessayer les seules archives en erreur, même le jour de la première tentative",
    )
    p.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    p.add_argument("--fonds", choices=("tous", "plans", "quotidiens", "ouverts"), default="tous")
    p.add_argument("--medias-par-passage", type=int, default=14, help="Nombre de sites de presse à découvrir ou actualiser")
    p.add_argument("--lots-ouverts", type=int, default=2, help="Flux et archives parcourus par site à chaque passage")
    p.add_argument("--media", nargs=2, action="append", default=[], metavar=("EDITEUR", "URL"), help="Ajouter un média de toute provenance au répertoire")
    p.add_argument("--depuis", type=dt.date.fromisoformat, help="Premier sommaire quotidien inclus")
    p.add_argument("--jusquau", type=dt.date.fromisoformat, help="Dernier sommaire quotidien inclus")
    p.add_argument("--sortie", type=Path, default=PUBLIC / "collecte/presse.json")
    p.add_argument("--cache", type=Path, default=ROOT / "work/cache-presse")
    args = p.parse_args()
    args.jusquau = args.jusquau or args.date
    args.depuis = args.depuis or args.jusquau - dt.timedelta(days=30)
    if not (args.depuis <= args.jusquau <= args.date):
        p.error("la période des sommaires doit se terminer au plus tard à la date du relevé")
    if args.lots_par_fonds < 1:
        p.error("le nombre de lots doit être positif")
    if min(args.medias_par_passage, args.lots_ouverts) < 1:
        p.error("Le budget de dépouillement doit être positif")
    if args.fonds != "ouverts":
        with reserver_sortie(args.sortie):
            collecter(args)
    if args.fonds in ("tous", "ouverts"):
        from flux_presse import collecter_flux
        collecter_flux(args.date, liste_communes(), args.medias_par_passage, args.lots_ouverts, args.media)


def collecter(args):
    edition = (
        json.loads(args.sortie.read_text())
        if args.sortie.exists()
        else {"fonds": [], "archives": [], "pistes": []}
    )
    archives = {x["url"]: x for x in edition["archives"]}
    pistes = {x["url"]: x for x in edition["pistes"]}
    fonds = {x["editeur"]: x for x in edition["fonds"]}
    communes = liste_communes()
    selection = {}
    if args.fonds != "quotidiens":
        selection.update(FONDS)
    if args.fonds != "plans":
        selection.update(QUOTIDIENS)
    with concurrent.futures.ThreadPoolExecutor(len(selection)) as pool:
        travaux = [
            pool.submit(depouiller, ed, url, edition, communes, args, args.cache)
            for ed, url in selection.items()
        ]
        for fin in concurrent.futures.as_completed(travaux):
            ed, passages, total, erreur = fin.result()
            fonds[ed] = {
                "editeur": ed,
                "index": selection[ed],
                "archivesReferencees": total if total is not None else fonds.get(ed, {}).get("archivesReferencees"),
                "date": args.date.isoformat(),
                "erreur": erreur,
            }
            for lot in passages:
                a = lot["archive"]
                # Une indisponibilité transitoire ne supprime pas un dépouillement abouti.
                if (
                    a["etat"] == "erreur"
                    and archives.get(a["url"], {}).get("etat") == "lu"
                ):
                    archives[a["url"]].update(
                        derniereErreur=a["motif"], dateTentative=a["date"]
                    )
                else:
                    archives[a["url"]] = a
                for v in lot["pistes"]:
                    pistes[v["url"]] = v
            if ed in QUOTIDIENS:
                fonds[ed]["archivesReferencees"] = sum(a["editeur"] == ed for a in archives.values())
            print(ed, len(passages), "archives traitées", erreur or "", flush=True)
    bilan = {
        "date": args.date.isoformat(),
        "fonds": sorted(fonds.values(), key=lambda a: a["editeur"]),
        "archives": sorted(archives.values(), key=lambda a: (a["editeur"], a["url"])),
        "pistes": sorted(pistes.values(), key=lambda a: (a["editeur"], a["url"])),
    }
    sauvegarder(args.sortie, bilan)
    print(
        len(archives),
        "archives,",
        sum(a["examines"] for a in archives.values()),
        "entrées d’archives,",
        len(pistes),
        "URL candidates distinctes.",
    )


if __name__ == "__main__":
    main()
