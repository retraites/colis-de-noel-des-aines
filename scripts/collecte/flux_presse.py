"""Découvre flux et archives à partir de titres de presse de toute provenance."""

import csv
import datetime as dt
import io
import json
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from liens_publics import adresse_publique, reservee
from presse import AGENT, PUBLIC, ROOT, articles_xml, lire, piste_article, politique, sauvegarder
from verrou import reserver_sortie

CPPAP = "https://www.data.gouv.fr/api/1/datasets/r/a98cced2-babe-45b4-95dd-ce5336155dbc"
SORTIE = PUBLIC / "collecte/flux-presse.json"


class FluxDeclares(HTMLParser):
    def __init__(self):
        super().__init__()
        self.liens = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "link" and "alternate" in (a.get("rel") or "").lower().split() and (a.get("type") or "").lower().split(";")[0] in ("application/rss+xml", "application/atom+xml", "application/rdf+xml"):
            if a.get("href"):
                self.liens.append(a["href"])


def nettoyer_url(url):
    url = url.strip()
    if "://" not in url:
        url = "https://" + url
    return url.rstrip("/") if adresse_publique(url) and not re.search(r"\s", url) else None


def repertoire():
    source = io.StringIO(lire(CPPAP).decode("utf-8-sig"))
    lignes = csv.DictReader(source, delimiter=";")
    if not {"nom_du_titre_de_presse", "url_spel"}.issubset(lignes.fieldnames or []):
        raise ValueError("Colonnes du répertoire CPPAP non reconnues")
    titres, imprimes = {}, set()
    for ligne in lignes:
        url = nettoyer_url(ligne["url_spel"] or "")
        nom = (ligne["nom_du_titre_de_presse"] or "").strip()
        if nom and ligne.get("type_de_presse") == "Publication imprimée":
            imprimes.add(nom)
        if url and nom:
            titres[url] = nom
    if not titres:
        raise ValueError("Répertoire CPPAP vide")
    return titres, sorted(imprimes)


def date_flux(valeur):
    valeur = valeur.strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}", valeur):
        return valeur[:10]
    try:
        return parsedate_to_datetime(valeur).date().isoformat()
    except (TypeError, ValueError, OverflowError):
        return ""


def articles_flux(doc, base):
    nature = doc.tag.rsplit("}", 1)[-1].lower()
    if nature not in {"feed", "rss", "rdf"}:
        raise ValueError("Format de flux inconnu")
    for item in doc.findall(".//{*}entry") + doc.findall(".//{*}item"):
        liens = item.findall("./{*}link")
        url = next((el.get("href") or el.text for el in liens if el.get("rel", "alternate") == "alternate" and (el.get("href") or el.text)), "")
        if not url:
            continue
        def champ(*noms):
            return next((item.findtext("./{*}" + n) for n in noms if item.findtext("./{*}" + n)), "")
        extrait = unescape(re.sub(r"<[^>]+>", " ", champ("description", "summary", "content")))
        yield urljoin(base, url.strip()), champ("title"), date_flux(champ("published", "pubDate", "date")), extrait


def depouiller(titre, precedent, communes, jour, lots):
    accueil, editeur = titre["accueil"], titre["editeur"]
    flux = set(titre.get("flux", [])) | set(precedent.get("flux", []))
    plans = dict(precedent.get("plans", {}))
    erreurs, pistes = [], {}
    examens = lectures = 0
    robots, acces = {}, {}

    def regles(url):
        origine = urlsplit(url).netloc
        if origine not in robots:
            robots[origine] = politique(url)
        return robots[origine]

    def charger(url):
        if not adresse_publique(url) or not regles(url).can_fetch(AGENT, url):
            raise ValueError("Accès limité par le site")
        h = urlsplit(url).netloc
        delai = max(0.35, regles(url).crawl_delay(AGENT) or 0)
        time.sleep(max(0, acces.get(h, 0) + delai - time.monotonic()))
        acces[h] = time.monotonic()
        return lire(url)

    def retenir(lignes, origine):
        nonlocal examens
        for url, mots, date, extrait in lignes:
            if not adresse_publique(url):
                continue
            examens += 1
            r = piste_article(url, None, communes, mots, date, extrait)
            if r and (not r["datePublication"] or r["datePublication"] <= jour):
                pistes[url] = {**r, "editeur": editeur, "archive": origine}

    exceptions = (OSError, EOFError, ValueError, ET.ParseError)
    try:
        for plan in regles(accueil).site_maps() or []:
            if adresse_publique(plan):
                plans.setdefault(plan, None)
        if not flux:
            html = FluxDeclares()
            html.feed(charger(accueil).decode("utf-8", "replace"))
            flux.update(urljoin(accueil + "/", l) for l in html.liens)
    except exceptions as exc:
        erreurs.append([accueil, str(exc)[:160]])
    # Les flux annoncés et les enfants d'index restent dans le journal entre les passages.
    dates_flux = dict(precedent.get("datesFlux", {}))
    for url in sorted((u for u in flux if adresse_publique(u)), key=lambda u: (dates_flux.get(u, ""), u))[:lots]:
        try:
            retenir(articles_flux(ET.fromstring(charger(url)), url), url)
            lectures += 1
        except exceptions as exc:
            erreurs.append([url, str(exc)[:160]])
        dates_flux[url] = jour
    for _ in range(lots):
        disponibles = [u for u, date in plans.items() if date != jour]
        if not disponibles:
            break
        url = min(disponibles, key=lambda u: (plans[u] or "", u))
        try:
            doc = ET.fromstring(charger(url))
            if doc.tag.rsplit("}", 1)[-1] == "sitemapindex":
                for el in doc.findall("./{*}sitemap/{*}loc"):
                    enfant = (el.text or "").strip()
                    if adresse_publique(enfant):
                        plans.setdefault(enfant, None)
            else:
                retenir(articles_xml(doc), url)
            lectures += 1
        except exceptions as exc:
            erreurs.append([url, str(exc)[:160]])
        plans[url] = jour
    return {"accueil": accueil, "editeur": editeur, "date": jour, "flux": sorted(flux), "datesFlux": dates_flux,
            "plans": plans, "lectures": lectures, "examines": examens, "retenus": len(pistes), "erreurs": erreurs}, pistes


def collecter_flux(date, communes, budget, lots, medias=(), sortie=SORTIE):
    jour = date.isoformat()
    with reserver_sortie(sortie):
        etat = json.loads(sortie.read_text()) if sortie.exists() else {}
        annuaire = etat.get("annuaire", {})
        if "imprimes" not in annuaire or not annuaire.get("date") or (date - dt.date.fromisoformat(annuaire["date"])).days >= 7:
            try:
                titres, imprimes = repertoire()
                annuaire = {"source": CPPAP, "credit": "Ministère de la Culture · CPPAP · Licence Ouverte 2.0", "date": jour, "titres": titres, "imprimes": imprimes}
            except (OSError, EOFError, ValueError) as exc:
                annuaire = {**annuaire, "erreur": str(exc)[:160], "tentative": jour}
        catalogue = {url: {"accueil": url, "editeur": nom}
                     for url, nom in annuaire.get("titres", {}).items() if not reservee(url)}
        ajouts = dict(etat.get("ajouts", {}))
        veille = PUBLIC / "collecte/veille-ouverte.json"
        if veille.exists():
            for p in json.loads(veille.read_text())["pistes"]:
                if p["canal"] == "presse" and p["lecture"] == "publication" and not reservee(p["url"]):
                    adresse = urlsplit(p["url"])
                    ajouts.setdefault(f"{adresse.scheme}://{adresse.netloc}", p["editeur"])
        for nom, adresse in medias:
            url = nettoyer_url(adresse)
            if not url:
                raise ValueError("Adresse de média non reconnue")
            ajouts[url] = nom
        catalogue.update((url, {"accueil": url, "editeur": nom}) for url, nom in ajouts.items())
        graines = set()
        for f in json.loads((ROOT / "data/flux-presse.json").read_text()):
            url = nettoyer_url(f["accueil"])
            catalogue[url] = {**catalogue.get(url, {}), "accueil": url, "editeur": f["editeur"], "flux": [f["url"]]}
            graines.add(url)
        passages = {p["accueil"]: p for p in etat.get("passages", [])}
        pistes = {p["url"]: p for p in etat.get("pistes", [])}
        # Alterner des titres inédits et des actualisations, même lorsque le répertoire est très grand.
        neufs = sorted((u for u in catalogue if u not in passages), key=lambda u: (u not in graines | ajouts.keys(), u))
        anciens = sorted((u for u in catalogue if u in passages and passages[u]["date"] != jour), key=lambda u: (passages[u]["date"], u))
        places = min(len(anciens), budget // 2)
        selection = anciens[:places] + neufs[:budget - places]
        selection += anciens[places:places + budget - len(selection)]
        # Les éditions partageant un domaine sont traitées successivement.
        def enregistrer():
            sauvegarder(sortie, {"date": jour, "annuaire": annuaire, "ajouts": ajouts,
                                 "passages": sorted(passages.values(), key=lambda p: p["accueil"]),
                                 "pistes": sorted(pistes.values(), key=lambda p: p["url"])})
        groupes = {}
        for u in selection:
            groupes.setdefault(urlsplit(u).netloc, []).append(u)
        def traiter(groupe):
            return [depouiller(catalogue[u], passages.get(u, {}), communes, jour, lots) for u in groupe]
        with ThreadPoolExecutor(max_workers=5) as pool:
            for groupe in pool.map(traiter, groupes.values()):
                for passage, trouves in groupe:
                    passages[passage["accueil"]] = passage
                    pistes.update(trouves)
                enregistrer()
        enregistrer()
        print(len(catalogue), "sites de presse proposés,", len(selection), "sites interrogés,", len(pistes), "pièces conservées.", flush=True)
