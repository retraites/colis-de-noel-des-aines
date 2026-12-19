"""Recherche des pièces dans la presse, les publications sociales et les citations municipales."""

import argparse
import datetime as dt
import http.client
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from html.parser import HTMLParser
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from liens_publics import RESEAUX, adresse_publique, cle_url, domaine, publication, reservee
from presse import AGENT, PUBLIC, lire, piste_article, politique, sauvegarder
from verrou import reserver_sortie

SORTIE = PUBLIC / "collecte/veille-ouverte.json"
SUJETS = ('"colis de Noël" CCAS', '"colis" "aînés" commune', '"paniers garnis" mairie',
          '"colis alimentaires" municipalité', '"colis" gramounes', '"paniers de Noël" familles',
          '"coffrets gourmands" seniors', '"colis de fin d’année" CIAS',
          '"paniers gourmands" retraités', '"colis des anciens" mairie',
          '"cabas" "aînés" CCAS', '"colis" "70 ans et plus" mairie',
          '"ballotins" "résidence autonomie"', '"paniers" matahiapo')
NIVEAUX = {"index": 1, "citation": 2, "publication": 3}


def requetes(sujets, reseaux):
    for sujet in sujets:
        if "presse" in reseaux:
            yield "presse", sujet
        for reseau in RESEAUX:
            if reseau in reseaux:
                for hote in RESEAUX[reseau][1]:
                    yield reseau, f"site:{hote} {sujet}"


def series(args, journal):
    sujets = args.sujet or SUJETS
    reseaux = args.reseau or [*RESEAUX, "presse"]
    yield from requetes(sujets, reseaux)
    if args.titres_papier and "presse" in reseaux:
        flux = PUBLIC / "collecte/flux-presse.json"
        annuaire = json.loads(flux.read_text())["annuaire"] if flux.exists() else {}
        recherches = {j["requete"]: j["date"] for j in sorted(journal, key=lambda a: a["date"]) if j.get("plateforme") == "presse"}
        sujet = sujets[0]
        requetes_papier = [f'{sujet} "{titre}"' for titre in annuaire.get("imprimes", [])]
        for q in sorted(requetes_papier, key=lambda q: (recherches.get(q, ""), q))[:args.titres_papier]:
            yield "presse", q


def piece(entree):
    url, plateforme = entree["url"], entree.get("plateforme")
    if not adresse_publique(url):
        raise ValueError("Adresse de pièce non publique")
    canal = entree.get("canal") or ("reseau-social" if plateforme else "presse")
    if canal not in ("presse", "reseau-social", "publication-municipale"):
        raise ValueError("Canal inconnu")
    ident = publication(url, plateforme)
    if canal == "reseau-social" and (not ident or ident[0] != plateforme):
        raise ValueError("Permalien social non reconnu : " + url)
    if canal != "reseau-social" and (plateforme or ident or (not urlsplit(url).path.strip("/") and not urlsplit(url).query)):
        raise ValueError("Lien de publication attendu : " + url)
    lecture, ref = entree["lecture"], entree.get("reference")
    if lecture not in NIVEAUX or (ref and not adresse_publique(ref)) or (lecture == "citation" and not ref):
        raise ValueError("Provenance de lecture incomplète")
    date, annee, code = entree.get("date"), entree.get("annee"), entree.get("code")
    if date:
        an = dt.date.fromisoformat(date).year
        if annee and annee != an:
            raise ValueError("Année de parution incohérente")
        annee = an
    if annee is not None and (not isinstance(annee, int) or not 1500 <= annee <= 9999):
        raise ValueError("Année de parution invalide")
    if code and not re.fullmatch(r"[0-9][0-9AB]\d{3}", code):
        raise ValueError("Code territorial invalide")
    titre, editeur = entree["titre"].strip(), entree["editeur"].strip()
    if not titre or not editeur:
        raise ValueError("Titre et éditeur requis")
    return {"canal": canal, "plateforme": plateforme, "url": url, "titre": titre, "editeur": editeur,
            "date": date, "annee": annee, "code": code, "lecture": lecture, "reference": ref,
            "signalExtrait": entree.get("signalExtrait") is True}


def identifiant(p):
    ident = publication(p["url"], p.get("plateforme"))
    return "/".join(ident) if ident else cle_url(p["url"])


def ajouter(pistes, entree):
    p = piece(entree)
    cle = identifiant(p)
    ancien = pistes.get(cle)
    if ancien:
        # Préserver la lecture la mieux documentée et l'adresse déjà diffusée.
        if NIVEAUX[ancien["lecture"]] >= NIVEAUX[p["lecture"]]:
            p, autre = dict(ancien), p
        else:
            autre = ancien
        for champ in ("date", "annee", "code", "reference", "signalExtrait"):
            p[champ] = p.get(champ) or autre.get(champ)
        p["url"] = ancien["url"]
    pistes[cle] = p


class LiensCites(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("a", "iframe", "blockquote", "div"):
            for champ in ("href", "src", "cite", "data-instgrm-permalink", "data-text-post-permalink", "data-href"):
                url = a.get(champ) or ""
                if url.startswith("//"):
                    url = "https:" + url
                if not adresse_publique(url):
                    continue
                p = urlsplit(url)
                if domaine(p.hostname, "facebook.com") and p.path in ("/plugins/post.php", "/plugins/video.php"):
                    url = parse_qs(p.query).get("href", [""])[0]
                if publication(url):
                    self.urls.add(url)


@lru_cache(maxsize=256)
def regles(origine):
    return politique(origine)


derniers_acces = {}


def lire_public(url):
    if not adresse_publique(url):
        raise ValueError("Adresse publique attendue")
    p = urlsplit(url)
    origine = f"{p.scheme}://{p.netloc}"
    robots = regles(origine)
    if not robots.can_fetch(AGENT, url):
        raise ValueError("Accès limité par le site")
    delai = max(0.35, robots.crawl_delay(AGENT) or 0)
    time.sleep(max(0, derniers_acces.get(origine, 0) + delai - time.monotonic()))
    derniers_acces[origine] = time.monotonic()
    return lire(url)


def sources_citations(pistes):
    sources = {}
    for p in json.loads((PUBLIC / "collecte/mairies.json").read_text()):
        for a in p["pistes"]:
            sources[a["url"]] = a["titre"]
    for p in pistes.values():
        if p.get("reference"):
            sources.setdefault(p["reference"], p["titre"])
        if p["canal"] in ("presse", "publication-municipale"):
            sources[p["url"]] = p["titre"]
    return {url: titre for url, titre in sources.items() if not reservee(url)}


def citations(url, titre):
    lecture = LiensCites()
    brut = lire_public(url)
    if b"<html" not in brut[:16384].lower() and b"<!doctype html" not in brut[:16384].lower():
        raise ValueError("Document sans page HTML lisible")
    lecture.feed(brut.decode("utf-8", "replace"))
    return [{"plateforme": publication(u)[0], "url": u, "titre": "Publication liée à « " + titre + " »",
             "editeur": "Auteur à vérifier", "reference": url, "lecture": "citation"}
            for u in sorted(lecture.urls)]


def chercher_moteur(cle, canal, q, page):
    # La clé est transmise uniquement à l'hôte de l'API, sans suivre les redirections.
    route = "news" if canal == "presse" else "web"
    conn = http.client.HTTPSConnection("api.search.brave.com", timeout=20)
    try:
        conn.request("GET", f"/res/v1/{route}/search?" + urlencode({"q": q, "count": 20, "offset": page, "search_lang": "fr"}),
                     headers={"Accept": "application/json", "X-Subscription-Token": cle})
        rep = conn.getresponse()
        if rep.status != 200:
            raise ValueError(f"Index de recherche HTTP {rep.status}")
        brut = rep.read(4_000_001)
        if len(brut) > 4_000_000:
            raise ValueError("Réponse de l’index trop volumineuse")
        doc = json.loads(brut)
        entrees = doc.get("results", []) if canal == "presse" else (doc.get("web") or {}).get("results", [])
    finally:
        conn.close()
    candidats = []
    for r in entrees:
        url = r.get("url") or ""
        if not adresse_publique(url):
            continue
        titre = unescape(re.sub(r"<[^>]+>", "", r.get("title", "")))
        extrait = unescape(re.sub(r"<[^>]+>", " ", r.get("description", "")))
        indice = piste_article(url, None, {}, titre, extrait=extrait)
        if not titre or not indice:
            continue
        id_social = publication(url, canal)
        if (canal == "presse" and (id_social or not (urlsplit(url).path.strip("/") or urlsplit(url).query))) or (canal != "presse" and (not id_social or id_social[0] != canal)):
            continue
        editeur = (r.get("profile") or {}).get("long_name") or urlsplit(url).hostname
        candidats.append({"canal": "presse" if canal == "presse" else "reseau-social",
                          "plateforme": None if canal == "presse" else canal, "url": url,
                          "titre": titre, "editeur": editeur, "lecture": "index", "signalExtrait": indice["signalExtrait"]})
    return candidats, len(entrees)


def mastodon(url):
    donnees = json.loads(lire_public(url))
    if not isinstance(donnees, list):
        raise ValueError("Réponse de timeline non reconnue")
    resultats = []
    for r in donnees:
        adresse = r.get("url") or ""
        contenu = unescape(re.sub(r"<[^>]+>", " ", r.get("content") or ""))
        date = r.get("created_at", "")[:10]
        if r.get("visibility") != "public" or not publication(adresse, "mastodon"):
            continue
        indice = piste_article(adresse, None, {}, extrait=contenu)
        if indice:
            # Ne pas recopier le nom du compte, souvent celui d'un particulier.
            resultats.append({"plateforme": "mastodon", "url": adresse, "date": date,
                              "editeur": "Auteur à vérifier", "titre": "Publication publique sur les colis ou paniers",
                              "lecture": "publication", "signalExtrait": indice["signalExtrait"]})
    return resultats, len(donnees)


def executer(args):
    with reserver_sortie(args.sortie):
        etat = json.loads(args.sortie.read_text()) if args.sortie.exists() else {}
        pistes = {identifiant(p): p for p in etat.get("pistes", [])}
        journal = {}
        jour = args.date.isoformat()

        def enregistrer(ligne):
            k = tuple(ligne.get(v) for v in ("date", "mode", "plateforme", "requete", "page"))
            journal[k] = ligne

        for ligne in etat.get("journal", []):
            enregistrer(ligne)
        for fichier in args.importer:
            lot = json.loads(fichier.read_text())
            for p in lot["pistes"]:
                ajouter(pistes, p)
            for ligne in lot["journal"]:
                enregistrer({"date": jour, **ligne})
        erreurs = (OSError, EOFError, ValueError, http.client.HTTPException)
        def passage(mode, reseau, q, travail, page=None):
            ligne = {"date": jour, "mode": mode, "plateforme": reseau, "requete": q, "page": page}
            try:
                candidats, total = travail()
                ligne.update(etat="lu", examines=total, retenus=len(candidats))
                return ligne, candidats
            except erreurs as exc:
                ligne.update(etat="erreur", motif=str(exc)[:160])
                return ligne, []

        def enregistrer_etat():
            lignes = sorted(journal.values(), key=lambda l: (l["date"], l["mode"], l.get("plateforme") or "", l["requete"], l.get("page") or 0))
            sauvegarder(args.sortie, {"date": max(jour, etat.get("date", jour)), "journal": lignes,
                                      "pistes": sorted(pistes.values(), key=lambda p: p["url"])})

        def integrer(resultat):
            ligne, candidats = resultat
            for p in candidats:
                ajouter(pistes, p)
            enregistrer(ligne)

        if args.citations:
            sources = sources_citations(pistes)
            visites = {l["requete"]: l["date"] for l in sorted(journal.values(), key=lambda l: l["date"]) if l["mode"] == "citation"}
            disponibles = sorted((u for u in sources if visites.get(u) != jour and not urlsplit(u).path.lower().endswith(".pdf")), key=lambda u: (visites.get(u, ""), u))
            groupes = {}
            for u in disponibles[:args.citations]:
                groupes.setdefault(urlsplit(u).netloc, []).append(u)
            def examiner(groupe):
                return [passage("citation", None, u, lambda: (citations(u, sources[u]), 1)) for u in groupe]
            with ThreadPoolExecutor(max_workers=5) as pool:
                for groupe in pool.map(examiner, groupes.values()):
                    for resultat in groupe:
                        integrer(resultat)
                    enregistrer_etat()
        if args.mastodon:
            for tag in ("colisdenoel", "ccas", "aines"):
                url = "https://piaille.fr/api/v1/timelines/tag/" + tag + "?limit=40"
                integrer(passage("api", "mastodon", url, lambda: mastodon(url)))
        if args.index:
            cle = os.environ.get("BRAVE_SEARCH_API_KEY")
            if not cle:
                raise ValueError("La recherche par API nécessite BRAVE_SEARCH_API_KEY")
            for reseau, q in series(args, list(journal.values())):
                for page in range(args.pages):
                    resultat = passage("index-api", reseau, q, lambda: chercher_moteur(cle, reseau, q, page), page)
                    integrer(resultat)
                    enregistrer_etat()
                    if resultat[0].get("examines", 0) < 20:
                        break
        enregistrer_etat()
        print(len(pistes), "pièces distinctes et", len(journal), "passages documentés", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    p.add_argument("--sortie", type=Path, default=SORTIE)
    p.add_argument("--importer", type=Path, action="append", default=[], metavar="RELEVE")
    p.add_argument("--citations", type=int, default=0, metavar="PAGES")
    p.add_argument("--mastodon", action="store_true", help="Lire les trois timelines thématiques publiques sur Piaille")
    p.add_argument("--index", action="store_true", help="Interroger les index web et actualités avec BRAVE_SEARCH_API_KEY")
    p.add_argument("--plan", action="store_true", help="Afficher les requêtes utilisables dans un index public")
    p.add_argument("--titres-papier", type=int, default=0, help="Nombre de titres imprimés à explorer par nom, toutes dates")
    p.add_argument("--sujet", action="append")
    p.add_argument("--reseau", choices=[*RESEAUX, "presse"], action="append")
    p.add_argument("--pages", type=int, choices=range(1, 11), default=1)
    args = p.parse_args()
    if min(args.citations, args.titres_papier) < 0:
        p.error("Le budget de pages doit être positif")
    if args.plan:
        historique = json.loads(args.sortie.read_text()).get("journal", []) if args.sortie.exists() else []
        for reseau, q in series(args, historique):
            print(reseau, q, sep="\t")
    else:
        if not (args.index or args.importer or args.mastodon or args.citations):
            args.citations = 24
            args.mastodon = True
            args.index = bool(os.environ.get("BRAVE_SEARCH_API_KEY"))
        executer(args)


if __name__ == "__main__":
    main()
