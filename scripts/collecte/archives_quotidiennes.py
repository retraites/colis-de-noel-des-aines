"""Extrait les liens des sommaires quotidiens de la presse régionale."""

import datetime as dt
import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit


QUOTIDIENS = {
    "Le Progrès": "https://www.leprogres.fr/archives",
    "L’Est Républicain": "https://www.estrepublicain.fr/archives",
    "Le Dauphiné Libéré": "https://www.ledauphine.com/archives",
    "Dernières Nouvelles d’Alsace": "https://www.dna.fr/archives",
}


def numeros(index, depuis, jusquau):
    for i in range((jusquau - depuis).days + 1):
        jour = jusquau - dt.timedelta(days=i)
        yield f"{index}/{jour:%Y/%d-%m}", jour.isoformat()


class Sommaire(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.articles = []
        self.article = None
        self.champ = None
        self.balise = None

    def handle_starttag(self, tag, attrs):
        if tag == "article":
            self.article = {"href": "", "titre": "", "extrait": ""}
            self.champ = None
        elif self.article is not None:
            attributs = dict(attrs)
            if tag == "a" and not self.article["href"]:
                self.article["href"] = attributs.get("href") or ""
            elif tag == "h2":
                self.champ, self.balise = "titre", tag
            elif tag == "span" and "desc" in (attributs.get("class") or "").split():
                self.champ, self.balise = "extrait", tag

    def handle_data(self, data):
        if self.article is not None and self.champ:
            self.article[self.champ] += data

    def handle_endtag(self, tag):
        if tag == "article" and self.article is not None:
            self.articles.append(self.article)
            self.article = self.champ = None
        elif tag == self.balise:
            self.champ = None


def lire_sommaire(contenu, archive, jour):
    parseur = Sommaire()
    parseur.feed(contenu.decode("utf-8", "replace"))
    parseur.close()
    attendue = "/" + jour.replace("-", "/") + "/"
    hote = urlsplit(archive).netloc
    liens = {}
    for article in parseur.articles:
        url = urlsplit(urljoin(archive, article["href"]))
        if url.scheme != "https" or url.netloc != hote or attendue not in url.path:
            continue
        titre = re.sub(r"\s+", " ", article["titre"]).strip()
        if titre:
            adresse = url._replace(fragment="", query="").geturl()
            liens[adresse] = (adresse, titre, jour, article["extrait"])
    if not liens:
        raise ValueError("Aucun article daté reconnu dans le sommaire")
    return liens.values()
