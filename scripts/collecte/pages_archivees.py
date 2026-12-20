"""Retrouve dans Internet Archive les anciennes pages et les bulletins des mairies sur le colis des aînés.

L'archive liste ses copies, y compris celles des documents disparus. Une copie n'est
signalée que si elle montre un colis pour les aînés et un Noël encore absent du
registre. La lecture vient ensuite et établit elle-même l'année et le niveau.
"""

import argparse
import collections
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import gzip
import hashlib
from html.parser import HTMLParser
import http.client
import io
import itertools
import json
import math
from pathlib import Path
from queue import Queue
import re
import sys
import threading
import time
from urllib.parse import quote, unquote, urlencode, urlsplit

from lexique import HORS_SUJET, PANIER, mention_senior, piste_municipale, piste_senior
from liens_publics import RESEAUX, adresse_publique, cle_url, domaine
from mairies import AGENT
from presse import simple
from verrou import reserver_sortie

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
# La veille des sites reconnaît déjà un bulletin à son nom, le Noël qu'il raconte et la page du colis.
from veille_publique import lecture_actes, lecture_pdfs

PUBLIC = ROOT / "public/donnees"
RESULTAT = PUBLIC / "collecte/pages-archivees.json"
ARCHIVE = "web.archive.org"
PREMIER_NOEL = 2004
# L'archive répond lentement et refuse les connexions nombreuses. Trois suffisent, gardées ouvertes et
# partagées entre les visites, dont une partie du temps se passe sur les sites des mairies.
PARALLELE, VISITES, DELAI, PAUSE = 3, 6, 90, 1
# Surchargée, elle refuse tout pendant quelques secondes ou quelques minutes. Une demande refusée garde
# donc sa place et attend de plus en plus longtemps. Toute autre erreur ne vaut qu'une nouvelle demande.
SATUREE, ATTENTES = {"erreur 429", "erreur 503", "ConnectionRefusedError"}, (10, 30, 120, 600)
MAX_LISTE, LIGNES, MAX_PAGE = 12_000_000, 3000, 2_000_000
# Elle abandonne aussi toute question qui dépasse une minute. La liste d'un grand site se demande
# donc par morceaux de tant de blocs, et pas au-delà de tant de morceaux.
BLOCS, MORCEAUX = 20, 8
# Temps, copies ouvertes et copies signalées par Noël, au plus, pour une visite.
MAX_VISITE, MAX_COPIES, PAR_NOEL = 600, 24, 2
# Un bulletin qui ne dit rien du colis dans tant de copies de suite n'en parle sans doute jamais.
VAINES = 5
# L'archive n'a souvent gardé que le premier mégaoctet d'un fichier, qui ne s'ouvre plus. Taille compressée.
TRONQUE = range(900_000, 1_060_000)
# L'archive ne reçoit presque rien de neuf sur les années passées.
REPRISE, RETOUR = 2, 180
# Après tant d'échecs de suite, elle est sans doute arrêtée.
PANNE, DUREE = 15, "durée"

_BOITE, _POUR = "(panier|coffret|cabas|ballotin)", "(noel|aine|senior|ancien|fetes)"
# Adresses qui parlent d'un colis. Le « Colisée » est souvent un cinéma.
MOTIF = f"urlkey:.*(colis(?!ee|eum)|{_BOITE}.*{_POUR}|{_POUR}.*{_BOITE}).*"
FICHIERS = "urlkey:.*[.]pdf.*"
# Mots qui varient d'un numéro à l'autre d'un même bulletin, en plus des mois.
VARIABLES = set("hiver printemps ete automne trimestre semestre no num numero page pages web bd hd def version "
                "compresse compressed de du des la le les et".split())
ANNEXES = re.compile(r"/(?:feed|amp|embed|print|tag|category|author|page/[0-9]+)(?:/|$)"
                     r"|[?&](?:share|replytocom|print|format|tmpl|lang)=", re.I)
VOISINAGE = 260
NOEL = re.compile(r"\b(?:noel|fetes|fin d annee|decembre)\b")
ANNEE = re.compile(r"\b(?:(janvier|fevrier|mars|avril|mai|juin|juillet|aout|0?[1-8]) )?(20[0-2][0-9])\b")
JOURS = "lundi mardi mercredi jeudi vendredi samedi dimanche".split()
MOIS = {"janvier": 1, "fevrier": 2, "novembre": 11, "decembre": 12}
JOUR = re.compile(rf"\b({'|'.join(JOURS)}) ([0-3]?[0-9])(?:er)? ({'|'.join(MOIS)})\b")
DATE = r"(20[0-2][0-9])-(0[1-9]|1[0-2])-"
DEPOT = re.compile(r"/(20[0-2][0-9])/(0[1-9]|1[0-2])/")


class Muette(Exception):
    """L'archive n'a pas répondu."""


class Arretee(Muette):
    """Elle refuse encore après une longue attente. La visite s'arrête là."""


def hiver(an, mois):
    """Un article de janvier raconte le Noël précédent."""
    return an if mois >= 9 else an - 1


def noels_dits(texte):
    """Noëls que désignent les années d'un texte simplifié."""
    return {int(an) - bool(mois) for mois, an in ANNEE.findall(texte)}


def noels_du_jour(texte, dernier):
    """Noëls que désignent les jours cités : « samedi 14 décembre » convient à 2019, pas à 2020."""
    noels = set()
    for nom, quantieme, mois in JOUR.findall(texte):
        for an in range(dernier, dernier - 7, -1):
            try:
                if dt.date(an + (MOIS[mois] < 3), MOIS[mois], int(quantieme)).weekday() == JOURS.index(nom):
                    noels.add(an)
                    break
            except ValueError:
                pass
    return noels


def noel(lien):
    """Noël que l'adresse désigne elle-même, sinon None."""
    chemin = unquote(urlsplit(lien).path)
    dits = noels_dits(simple(chemin.rstrip("/").rsplit("/", 1)[-1]))
    if dits and max(dits) - min(dits) <= 1:
        # « 2018-2019 » désigne l'hiver qui commence en 2018.
        return min(dits)
    date = DEPOT.search(chemin)
    return hiver(int(date[1]), int(date[2])) if date and not dits else None


def adresse(originale):
    """Adresse de la page d'origine, telle que le registre la cite. None pour une page annexe."""
    try:
        p = urlsplit(originale)
        if p.scheme not in ("http", "https") or p.port not in (None, 80, 443):
            return None
    except ValueError:
        return None
    lien = (f"https://{p.hostname}{quote(p.path or '/', safe='/%:@!$&()*+,;=~')}"
            + (f"?{quote(p.query, safe='/%:@!$&()*+,;=~?')}" if p.query else ""))
    return lien if adresse_publique(lien) and not ANNEXES.search(lien) else None


def cle(lien):
    return cle_url(lien).replace("://www.", "://", 1)


def dernier_noel(horodatage):
    """Dernier Noël dont une copie peut parler. Les inscriptions s'ouvrent dès l'été."""
    return int(horodatage[:4]) - (int(horodatage[4:6]) < 6)


def choisir(prises, manquants, connues=()):
    """Copies à ouvrir, page par page : [[(horodatage, adresse, fichier, Noël visé), …], …].

    Une adresse datée n'en demande qu'une. Sinon la page a pu changer d'un hiver à
    l'autre : sa première copie, puis une par Noël absent, au plus près de la mi-janvier.
    """
    pages, choix = collections.defaultdict(dict), []
    for horodatage, originale, nature, empreinte, _ in sorted(prises):
        lien = adresse(originale)
        fichier = nature == "application/pdf"
        if (not lien or not re.fullmatch("20[0-9]{12}", horodatage) or not (fichier or nature == "text/html")
                or fichier != urlsplit(lien).path.lower().endswith(".pdf")):
            continue
        titre = simple(unquote(urlsplit(lien).path))
        # Un fichier ne s'ouvre pas ici. Son adresse doit parler du colis à elle seule.
        if HORS_SUJET.search(titre) or fichier and not piste_municipale(titre):
            continue
        pages[cle(lien)].setdefault(empreinte, (horodatage, lien, fichier))
    for page in pages.keys() - set(connues):
        versions = list(pages[page].values())
        dit = noel(versions[0][1])
        hivers = collections.defaultdict(list)
        for version in versions:
            dernier = dernier_noel(version[0])
            if dit is None or dit <= dernier:
                hivers[dernier if dit is None else dit].append(version)

        def ecart(version, vise):
            an, mois, jour = int(version[0][:4]), int(version[0][4:6]), int(version[0][6:8])
            return abs((dt.date(an, mois, min(jour, 28)) - dt.date(vise + 1, 1, 15)).days)

        retenues = {min(lot, key=lambda v: ecart(v, vise)): vise for vise, lot in hivers.items() if vise in manquants}
        if dit is None and any(an <= min(hivers) for an in manquants):
            # La plus ancienne raconte parfois des Noëls antérieurs.
            retenues.setdefault(versions[0], min(hivers))
        if retenues:
            titre = simple(unquote(urlsplit(versions[0][1]).path))
            choix.append((dit is None, not piste_senior(titre), sorted((*v, vise) for v, vise in retenues.items())))
    return [copies for _, _, copies in sorted(choix)]


def publication(lien):
    """Mots qui nomment un bulletin, sans ses dates ni ses numéros."""
    nom = lecture_actes._net(unquote(urlsplit(lien).path).rsplit("/", 1)[-1][:-4])
    return frozenset(m for m in re.sub("[0-9]+", " ", nom).split()
                     if len(m) > 1 and m not in lecture_actes.MOIS and m not in VARIABLES)


def bulletins(prises, manquants, connus):
    """Autres numéros des bulletins connus, (adresse, Noël, à chercher en ligne, date de la copie à ouvrir).

    Le meilleur de chaque Noël absent vient d'abord, puis le deuxième de chacun.
    """
    fichiers, rangs, noms = collections.defaultdict(dict), {}, set(connus.values())
    for horodatage, originale, nature, empreinte, taille in sorted(prises):
        lien = adresse(originale)
        if (nature == "application/pdf" and re.fullmatch("20[0-9]{12}", horodatage) and lien
                and lien.lower().endswith(".pdf") and cle(lien) not in connus):
            entier = not (taille.isdigit() and int(taille) in TRONQUE)
            fichiers[cle(lien)].setdefault(empreinte, (horodatage, lien, entier))
    for versions in fichiers.values():
        versions = list(versions.values())
        premiere, lien, _ = versions[0]
        chemin, mots = unquote(urlsplit(lien).path), publication(lien)
        # La moitié des mots suffit. Un fichier dont l'adresse parle du colis est déjà choisi.
        if piste_municipale(simple(chemin)) or not any(2 * len(mots & m) >= len(mots | m) for m in noms):
            continue
        copies = [horodatage for horodatage, _, entier in versions if entier]
        nom, depot = lecture_actes._net(chemin.rsplit("/", 1)[-1][:-4]), DEPOT.search(chemin)
        an, mois = lecture_actes._periode(nom, f"{depot[1]}-{depot[2]}" if depot else "")
        if an:
            seance = lecture_actes.SEANCE.search(nom)
            interet = lecture_actes.DECISION.get(mois, 3) if seance else lecture_actes.PARUTION.get(mois, 5)
            # Un numéro d'été ne parle guère du colis. Un « Bulletin 2019 » raconte plus souvent le Noël 2018.
            if interet <= 3 and (vises := [n for n in ((an,) if mois else (an - 1, an)) if n in manquants]):
                rangs[lien, vises[0], True, (copies or [""])[0]] = 0, interet, vises[0]
            continue
        # Sans date dans son adresse, un bulletin précède sa copie. Une telle adresse en porte parfois plusieurs.
        for horodatage in copies if len(copies) > 1 else [(copies or [""])[0]]:
            vise = int((horodatage or premiere)[:4]) - 1
            if vise in manquants:
                rangs[lien, vise, len(copies) < 2, horodatage] = 0, 3, vise
    return lecture_actes._choisir(rangs)


def parcourir(copies, ouvrir):
    """Ouvrir la première et la dernière copies, puis celles du milieu tant que le texte change entre deux."""
    lues = {rang: ouvrir(copies[rang]) for rang in sorted({0, len(copies) - 1})}
    suites = [(0, len(copies) - 1)]
    while suites:
        debut, fin = suites.pop()
        if fin - debut > 1 and (lues[debut] is None or lues[debut] != lues[fin]):
            milieu = (debut + fin) // 2
            lues[milieu] = ouvrir(copies[milieu])
            suites += (milieu, fin), (debut, milieu)


class Page(HTMLParser):
    """Texte visible d'une page et dates qu'elle déclare."""

    def __init__(self, brut):
        super().__init__()
        self.morceaux, self.hivers = [], set()
        self.feed(brut)
        self.close()
        self.texte = simple(" ".join(self.morceaux))

    def dater(self, dates):
        self.hivers |= {hiver(int(an), int(mois)) for an, mois in dates}

    def handle_starttag(self, balise, attributs):
        if balise in ("meta", "time"):
            self.dater(d.groups() for _, valeur in attributs if (d := re.match(DATE, valeur or "")))

    def handle_data(self, texte):
        if self.cdata_elem in ("script", "style"):
            self.dater(re.findall(r'"datePublished"\s*:\s*"' + DATE, texte))
        else:
            self.morceaux.append(texte)


def passages(texte):
    """Passages d'un texte simplifié où un colis est destiné aux aînés pour Noël."""
    for m in PANIER.finditer(texte):
        autour = texte[max(0, m.start() - VOISINAGE):m.end() + VOISINAGE]
        if mention_senior(autour) and NOEL.search(autour) and not HORS_SUJET.search(autour):
            yield autour


def noels_montres(page, dernier, lien, extraits):
    """Noëls que la page peut établir : celui de l'adresse, ceux des passages, sinon ceux de ses dates."""
    dit = noel(lien)
    if dit is not None:
        return {dit}
    dits = set()
    for extrait in extraits:
        dits |= noels_dits(extrait) or noels_du_jour(extrait, dernier)
    return {an for an in dits or page.hivers if an <= dernier}


def fermer(connexion):
    """Une connexion fermée se remplace à la demande suivante."""
    if connexion:
        connexion.close()


class Archive:
    """Connexions gardées ouvertes et partagées, pour ne pas en demander une par question.

    À la fin du passage, les visites en cours s'achèvent sans plus attendre.
    """

    def __init__(self, fin=math.inf):
        self.fin, self.visite, self.refus = fin, threading.local(), collections.Counter()
        self.connexions = Queue()
        for _ in range(PARALLELE):
            self.connexions.put(None)

    def horloge(self):
        """Temps de la visite, sans les attentes que l'archive lui impose."""
        return time.monotonic() - getattr(self.visite, "attente", 0)

    def attendre(self, action, *options):
        debut = time.monotonic()
        resultat = action(*options)
        self.visite.attente = getattr(self.visite, "attente", 0) + time.monotonic() - debut
        return resultat

    @staticmethod
    def recevoir(reponse, maximum):
        """Corps d'une réponse, None s'il est trop gros ou trop long à venir."""
        corps, fin = bytearray(), time.monotonic() + DELAI
        if (reponse.length or 0) > maximum:
            return None
        while bloc := reponse.read(1 << 18):
            corps += bloc
            if len(corps) > maximum or time.monotonic() > fin:
                return None
        return bytes(corps)

    def demander(self, chemin, maximum):
        connexion = self.attendre(self.connexions.get)
        reprises = {True: iter(ATTENTES), False: iter(ATTENTES[:1])}
        try:
            if time.monotonic() > self.fin + MAX_VISITE:
                raise Muette(DUREE)
            while True:
                try:
                    connexion = connexion or http.client.HTTPSConnection(ARCHIVE, timeout=DELAI)
                    connexion.request("GET", chemin, headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"})
                    reponse = connexion.getresponse()
                    corps = self.recevoir(reponse, maximum)
                    if corps is None:
                        connexion = fermer(connexion)
                        return None, b""
                    if corps[:2] == b"\x1f\x8b":
                        with gzip.GzipFile(fileobj=io.BytesIO(corps)) as flux:
                            corps = flux.read(maximum)
                    if reponse.status != 429 and reponse.status < 500:
                        time.sleep(PAUSE)
                        return reponse, corps
                    motif = "délai" if reponse.status == 504 else f"erreur {reponse.status}"
                except (OSError, EOFError, http.client.HTTPException) as erreur:
                    motif = "délai" if isinstance(erreur, TimeoutError) else type(erreur).__name__
                    connexion = fermer(connexion)
                self.refus[motif] += 1
                # Une question trop lourde le reste. Elle reviendra un autre jour.
                attente = None if motif == "délai" else next(reprises[motif in SATUREE], None)
                if attente is None or time.monotonic() + attente > self.fin:
                    raise (Arretee if motif in SATUREE else Muette)(motif)
                if attente > 60:
                    # La connexion se fermerait d'elle-même.
                    connexion = fermer(connexion)
                self.attendre(time.sleep, attente)
        finally:
            self.connexions.put(connexion)

    def lister(self, **question):
        """Réponse de l'index des copies. None si l'éditeur s'oppose à leur lecture."""
        reponse, corps = self.demander("/cdx/search/cdx?" + urlencode(question, doseq=True), MAX_LISTE)
        if not reponse or reponse.status != 200:
            return None
        try:
            return json.loads(corps or b"null")
        except ValueError:
            raise Muette("liste illisible") from None

    def questions(self, url, *motif):
        """Questions à poser pour une page, ou pour les adresses d'un dossier ou d'un site qui suivent ce motif."""
        question = dict(url=url, output="json", fl="timestamp,original,mimetype,digest,length",
                        filter=["statuscode:200", *motif], collapse="digest")
        if not motif:
            return [question | dict(matchType="exact", limit=LIGNES)]
        site = dict(matchType="prefix" if url.endswith("/") else "host", pageSize=BLOCS)
        morceaux = self.lister(url=url, showNumPages="true", **site) or 0
        return [question | site | dict(page=rang) for rang in range(min(morceaux, MORCEAUX))]

    def prises(self, question):
        return [tuple(ligne) for ligne in (self.lister(**question) or [])[1:] if len(ligne) == 5]

    def page(self, horodatage, lien):
        """Page telle qu'elle était ce jour-là, sans le bandeau de l'archive. None si elle est illisible."""
        reponse, corps = self.demander(f"/web/{horodatage}id_/{lien}", MAX_PAGE)
        if not reponse or reponse.status != 200 or reponse.headers.get_content_type() != "text/html":
            return None
        declare = re.search(rb"charset\s*=\s*[\"']?([a-z0-9_-]+)", corps[:4000].lower())
        encodage = reponse.headers.get_content_charset() or (declare[1].decode() if declare else "utf-8")
        try:
            return Page(corps.decode(encodage, "replace"))
        except (AssertionError, LookupError, ValueError):
            return None

    def bulletin(self, horodatage, lien):
        """Page d'un bulletin qui parle du colis des aînés, zéro si aucune, None s'il est illisible."""
        reponse, corps = self.demander(f"/web/{horodatage}id_/{lien}", lecture_pdfs.MAX_PDF)
        return lecture_pdfs.reperer_recu(corps) if reponse and reponse.status == 200 else None


class Mairie:
    """Site actuel d'une mairie, interrogé selon ses règles. Un bulletin resté en ligne s'y lit bien plus vite."""

    def __init__(self):
        self.politiques = {}

    def politique(self, hote):
        if hote not in self.politiques:
            try:
                visite = lecture_actes._Visite(hote, lecture_actes._destination(hote), math.inf)
                self.politiques[hote] = None if visite.regles() else visite.politique
            except (OSError, ValueError, http.client.HTTPException):
                self.politiques[hote] = None
        return self.politiques[hote]

    def bulletin(self, lien):
        """Même résultat que dans l'archive, None si le bulletin n'est plus en ligne ou si le site est fermé."""
        politique = self.politique(urlsplit(lien).hostname)
        try:
            if not politique or not politique.accepte(lien):
                return None
        except ValueError:
            return None
        time.sleep(politique.delai)
        return lecture_pdfs.reperer(lien)


def fouiller(archive, question, manquants, connues=(), connus=()):
    """Copies à lire d'une page, d'un dossier ou d'un site, et raison de l'arrêt si l'archive n'a pas répondu jusqu'au bout.

    Les pages connues se cherchent à part. Les bulletins connus servent à reconnaître leurs autres numéros.
    """
    mairie, fin, reste, vaines = Mairie(), archive.horloge() + MAX_VISITE, MAX_COPIES, 0
    pistes, vus, parus, prises, arret = [], set(), collections.Counter(), [], None

    def ouvrir(copie):
        """Passages utiles de cette copie. Elle est signalée si elle montre un Noël absent."""
        nonlocal reste
        horodatage, lien, fichier, vise = copie
        if parus[vise] >= PAR_NOEL or not reste or archive.horloge() > fin:
            return None
        extraits, montres = None, {vise}
        if not fichier:
            reste -= 1
            page = archive.page(horodatage, lien)
            extraits = page and frozenset(passages(page.texte))
            # Le même texte, repris d'une copie à l'autre, ne dit rien de plus.
            if not extraits or extraits in vus:
                return extraits
            vus.add(extraits)
            montres = noels_montres(page, dernier_noel(horodatage), lien, extraits)
        if montres := {an for an in montres & manquants if parus[an] < PAR_NOEL}:
            annee = min(montres, key=lambda an: (abs(an - vise), an))
            parus[annee] += 1
            pistes.append({"annee": annee, "url": f"https://{ARCHIVE}/web/{horodatage}/{lien}"})
        return extraits

    try:
        for morceau in archive.questions(*question):
            try:
                if archive.horloge() > fin:
                    raise Muette(DUREE)
                prises += archive.prises(morceau)
            except Arretee:
                raise
            except Muette as muette:
                # Les autres morceaux servent déjà. Le site entier reviendra plus tard.
                arret = str(muette)
        for copies in choisir(prises, manquants, connues):
            parcourir(copies, ouvrir)
        for lien, annee, en_ligne, horodatage in bulletins(prises, manquants, connus) if connus else ():
            if parus[annee]:
                continue
            try:
                if archive.horloge() > fin:
                    raise Muette(DUREE)
                page, source = mairie.bulletin(lien) if en_ligne else None, lien
                if page is None and horodatage and vaines < VAINES:
                    page, source = archive.bulletin(horodatage, lien), f"https://{ARCHIVE}/web/{horodatage}/{lien}"
                    vaines = 0 if page else vaines + 1
            except Arretee:
                raise
            except Muette as muette:
                arret = str(muette)
                continue
            if page:
                parus[annee] += 1
                pistes.append({"annee": annee, "url": f"{source}#page={page}"})
    except Muette as muette:
        arret = str(muette)
    return pistes, arret


def sites():
    """Site propre à chaque commune. Un réseau social, un hébergeur ou un site partagés n'en sont pas un."""
    adresses, partage = {}, collections.Counter()
    for f in sorted((PUBLIC / "sites-mairies").glob("*.json")):
        for code, (site, *_) in json.loads(f.read_text(encoding="utf-8")).items():
            p = urlsplit(site or "")
            if p.scheme not in ("http", "https") or not adresse_publique(site):
                continue
            hote = p.hostname.removeprefix("www.")
            partage[hote] += 1
            # Un dossier « communes » appartient au site d'une intercommunalité.
            if (not re.search(r"/(?:les-)?communes?(?:/|$)", p.path, re.I)
                    and not any(domaine(hote, d) for _, domaines in RESEAUX.values() for d in domaines)):
                adresses[code] = hote
    return {code: hote for code, hote in adresses.items() if partage[hote] == 1}


def pages_connues(pieces, hotes):
    """Pages déjà repérées sur le site de chaque commune, quand leur adresse ne dit pas l'année."""
    pages = collections.defaultdict(set)
    for code, url in pieces:
        lien = adresse(url.partition("#")[0])
        p = urlsplit(lien or "")
        if (lien and p.hostname.removeprefix("www.") == hotes.get(code) and p.path.strip("/")
                and not p.path.lower().endswith(".pdf") and noel(lien) is None):
            pages[code].add(cle(lien))
    return pages


def dossiers_connus(pieces, hotes):
    """Dossiers du site de chaque commune où se trouvent les bulletins déjà repérés, sans leur année, et noms de ces bulletins."""
    dossiers, connus = collections.defaultdict(set), collections.defaultdict(dict)
    for code, url in pieces:
        lien = adresse(url.partition("#")[0])
        p = urlsplit(lien or "")
        if lien and p.hostname.removeprefix("www.") == hotes.get(code) and p.path.lower().endswith(".pdf"):
            parents = itertools.takewhile(lambda dossier: not re.search("(19|20)[0-9]{2}", dossier), p.path.split("/")[:-1])
            dossiers[code].add(f"https://{hotes[code]}{'/'.join(parents)}/")
            connus[code][cle(lien)] = publication(lien)
    return dossiers, connus


def recherches(hotes, noels, pages, dossiers, releve, jour):
    """Recherches à faire, (cible, commune) : les pages et les dossiers de bulletins connus, puis les sites entiers.

    Les communes du registre passent d'abord, les questions restées sans réponse à la fin.
    """
    recentes = {cible for nom, delai in (("visites", RETOUR), ("echecs", REPRISE))
                for date, cibles in releve[nom].items() if (jour - dt.date.fromisoformat(date)).days < delai
                for cible in cibles}
    muettes = {cible for cibles in releve["echecs"].values() for cible in cibles}

    def rang(recherche):
        cible, code = recherche
        return cible in muettes, code not in noels, hashlib.sha256(cible.encode()).digest()

    lots = ([(cible, code) for groupe in (pages, dossiers) for code, cibles in groupe.items() for cible in cibles],
            [(code, code) for code in hotes])
    return [r for lot in lots for r in sorted(lot, key=rang) if r[0] not in recentes]


def noter(releve, nom, cibles, date):
    """Inscrire des recherches à cette date, et nulle part ailleurs."""
    for rubrique in ("visites", "echecs"):
        restes = {d: [c for c in liste if c not in cibles] for d, liste in releve[rubrique].items()}
        releve[rubrique] = {d: liste for d, liste in restes.items() if liste}
    if cibles:
        releve[nom][date] = sorted({*releve[nom].get(date, ()), *cibles})


def collecter(jour, duree, limite):
    releve = json.loads(RESULTAT.read_text(encoding="utf-8"))
    fiches = json.loads((PUBLIC / "campagnes.json").read_text(encoding="utf-8"))
    file = json.loads((PUBLIC / "collecte/file-documentaire.json").read_text(encoding="utf-8"))
    noels = collections.defaultdict(set)
    for f in fiches:
        noels[f.get("code")].add(f["year"])
    hotes = sites()
    pieces = [(f.get("code"), piece["url"]) for f in fiches for piece in f["sources"]]
    pages = pages_connues(pieces + [(p.get("code"), p["url"]) for p in file], hotes)
    dossiers, connus = dossiers_connus(pieces, hotes)
    fin = time.monotonic() + duree
    archive, arrets = Archive(fin), []

    def visiter(recherche):
        # À l'échéance, ou si l'archive ne répond plus, les recherches restantes gardent leur tour.
        if time.monotonic() >= fin or len(arrets) >= PANNE and all(a and a != DUREE for a in arrets[-PANNE:]):
            return None
        cible, code = recherche
        manquants = set(range(PREMIER_NOEL, jour.year + 1)) - noels.get(code, set())
        if cible == code:
            # Un site entier se cherche sans ses pages connues, déjà suivies une à une.
            demande = (hotes[code], MOTIF), manquants, pages.get(code, ())
        elif cible.endswith("/"):
            demande = (cible, FICHIERS), manquants, (), connus[code]
        else:
            demande = (cible,), manquants
        try:
            pistes, arret = fouiller(archive, *demande)
        except Exception as erreur:
            # Une réponse aberrante ne doit pas perdre tout le passage.
            pistes, arret = [], type(erreur).__name__
        arrets.append(arret)
        return cible, code, pistes, arret

    with ThreadPoolExecutor(max_workers=VISITES) as pool:
        suite = recherches(hotes, noels, pages, dossiers, releve, jour)[:limite]
        visites = list(filter(None, pool.map(visiter, suite)))
    date = jour.isoformat()
    noter(releve, "visites", {cible for cible, _, _, arret in visites if not arret}, date)
    noter(releve, "echecs", {cible for cible, _, _, arret in visites if arret}, date)
    pistes = {(p["code"], p["url"]): p for p in releve["pistes"]}
    pistes.update({(code, p["url"]): {"code": code, **p} for _, code, lot, _ in visites for p in lot})
    # Un Noël entré au registre depuis n'a plus besoin de sa copie.
    releve.update(date=date, pistes=[p for _, p in sorted(pistes.items())
                                     if p["annee"] not in noels.get(p["code"], ())])
    temp = RESULTAT.with_suffix(".tmp")
    temp.write_text(json.dumps(releve, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    temp.replace(RESULTAT)
    genres = collections.Counter("sites" if cible == code else "dossiers" if cible.endswith("/") else "pages"
                                 for cible, code, _, _ in visites)
    signalees = [p["url"] for v in visites for p in v[2]]
    print("Recherches dans l'archive", dict(genres), "· sans réponse", dict(collections.Counter(filter(None, arrets))),
          "· refus reçus", dict(archive.refus), "·", len(signalees), "pièces signalées, dont",
          sum("#page=" in url for url in signalees), "bulletins ·", len(releve["pistes"]), "à lire.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--duree", type=int, default=240, help="Arrêt des nouvelles recherches après ce nombre de secondes")
    parser.add_argument("--limite", type=int, default=25000, help="Nombre de recherches")
    parser.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    args = parser.parse_args()
    if min(args.duree, args.limite) < 1:
        parser.error("Indiquer une durée et un nombre de recherches positifs.")
    with reserver_sortie(RESULTAT):
        collecter(args.date, args.duree, args.limite)


if __name__ == "__main__":
    main()
