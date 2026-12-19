"""Repérer, sur le site d'une mairie, les pages et les PDF qui peuvent parler des colis.

Les bulletins municipaux racontent la plupart des distributions, souvent en
janvier. Toutes les années comptent. L'appelant sélectionne les hôtes rattachés
à une seule commune. Ce lecteur n'ouvre ni formulaire ni PDF. Il ne restitue
que des types fermés et des URL.
"""
from collections import defaultdict
from contextlib import contextmanager
import errno
import fnmatch
import hashlib
from html.parser import HTMLParser
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import sys
import time
import unicodedata
from urllib.parse import quote, unquote, urljoin, urlsplit

if __name__ == "__main__" and sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
if __package__:
    from . import controle_piece as piece, lecture_pdfs
else:
    import controle_piece as piece
    import lecture_pdfs


AGENT = "Collectif-colis"
DELAI = 100
REQUETES = 20
PAGES = 9
MEDIAS = 4
COLIS_MAX, PDF_MAX = 8, 16
TYPES = ("colis", "pdf")
PLATEFORMES = (
    "intramuros.org", "lapagelocale.fr", "panneaupocket.com", "illiwap.com",
    "google.com", "google.fr", "facebook.com", "instagram.com", "x.com", "twitter.com",
    "wordpress.com", "wixsite.com", "jimdofree.com", "blogspot.com", "e-monsite.com",
    "maelis.info", "collectivite.fr", "commune-mairie.fr", "la-mairie.com",
    "service-public.fr", "service-public.gouv.fr", "github.io", "sharepoint.com",
    "dropbox.com", "linktr.ee", "example", "test", "private",
)
ACCUEIL = re.compile(r"/(?:(?:fr|francais|home|site|web|website|wordpress|mairie|la-mairie|index\.php)/?){0,2}"
                     r"(?:(?:accueil|page-d-accueil|index)(?:\.html?|\.php)?/?)?", re.I)
INTERDIT = re.compile(
    r"(?<![a-z0-9])(?:admin|wp-admin|wp-json|wp-login|wp-includes|plugins|xmlrpc|login|connexion|logout|"
    r"deconnexion|auth|authentication|identification|mon-compte|prive|espace-client|espace-famille|"
    r"formulaires?|contact|candidature|inscription-en-ligne|demarches|paiement|panier-client|"
    r"password|secret|signature|token|api[-_]?key|sessionid|authorization|bearer|s|cgi-bin|"
    r"mailto|javascript|redirect|redirection|partage|download|unsubscribe|desinscription|newsletter|"
    r"trombinoscope|annuaire|organigramme|elus?|elections?|candidats?|personnel|etat-civil|recrutement|videos?)"
    r"(?![a-z0-9])|github_pat_|gh[pousr]_|[a-f0-9]{28}|[a-z0-9]{45}|"
    r"(?<!\d)(?:\+33[ .-]?(?:\(0\))?|0)[1-9](?:[ .-]?\d{2}){4}(?!\d)", re.I)
COLIS = re.compile(r"\b(?:colis|paniers?|coffrets?|corbeilles?|ballotins?|valisettes?|mallettes?)\b")
SENIORS = re.compile(r"\b(?:noel|fin d annee|aines?|anciens|seniors?|retraites?|personnes agees|gourmands?|ccas)\b")
CCAS = re.compile(r"\b(?:ccas|centre communal d action sociale)\b")
# Rubriques à parcourir, puis noms usuels d'un bulletin. Un titre propre à la
# commune est admis dans sa rubrique ou s'il date de l'hiver.
BULLETINS = re.compile(
    r"\b(?:bulletins?|magazines?|mag|gazettes?|kiosque|publications?|parutions?|echos?|"
    r"journa(?:l|ux) (?:municipa(?:l|ux)|communa(?:l|ux)|d informations?|de la (?:ville|commune))|"
    r"lettres? (?:d infos?|d informations?|municipales?|communales?|du maire)|"
    r"(?:infos?|informations?|feuilles?|revues?) (?:municipales?|communales?))\b")
TITRE = re.compile(
    BULLETINS.pattern + r"|\b(?:journal|lemag|[a-z]+mag|infos?|lettre|flash|feuille|revue|bm|bmi?m?|trait d union|"
    r"vivre|petite?|ptit|lien|edition|actu(?:alite)?s?|contact|municipal|communal)\b")
NUMERO = re.compile(r"\bn(?:o|um|umero)? ?[0-9]{1,3}\b")
POSTE = re.compile(r"\b(?:colissimo|poste|courrier)\b")
AINES = re.compile(
    r"\b(?:ccas|centre communal|action sociale|affaires sociales|solidarites?|social|aines?|seniors?|"
    r"personnes agees|troisieme age|noel)\b")
MENU = re.compile(
    r"\b(?:(?:la |ma |votre )?(?:mairie|commune|municipalite)|vie (?:municipale|communale|pratique|locale)|"
    r"documents?|archives?|documentation|telechargements?|mediatheque|communication|actualites?)\b")
SEANCE = re.compile(
    r"\b(?:deliberations?|delibs?|conseils? municipa(?:l|ux)|seances?|proces verb(?:al|aux)|"
    r"comptes? rendus?|pv(?:cm)?|cr(?:cm)?|cm)\b")
BILAN = re.compile(r"\b(?:rapports?|bilans?) (?:d |des? )?activites?\b")
HORS_SUJET = re.compile(
    r"\b(?:colissimo|courrier|poste|recrutement|menus?|cantine|restauration|arretes?|reglements?|formulaires?|"
    r"plui?|zonage|enquete|permis|urbanisme|tarifs?|appels? d offres|marches? publics?|dicrim|conventions?|"
    r"budgets?|comptes? (?:administratifs?|de gestion|financiers?)|cfu|cerfa|autorisations?|calendriers?|dechets|"
    r"affiches?|devis|attestations?|ordre du jour|convocations?|statuts|assainissement|demande|dossier)\b")
AN = re.compile(r"(?<!\d)(?:\d{4})?(20[0-9]{2})(?:\d{4})?(?!\d)")
CHIFFRES = re.compile(r"(?<!\d)(?:(20[0-2]\d) ?(0[1-9]|1[0-2])(?: ?[0-3]\d)?|(?:[0-3]\d ?)?(0[1-9]|1[0-2]) ?(20[0-2]\d))(?!\d)")
MOIS = {m: n for n, noms in enumerate((
    "janvier janv jan", "fevrier fevr fev", "mars", "avril avr", "mai", "juin", "juillet juil", "aout",
    "septembre sept", "octobre oct", "novembre nov", "decembre dec"), 1) for m in noms.split()}
# Un bulletin de janvier raconte Noël, ceux des mois voisins l'annoncent ou y
# reviennent. Le conseil décide plutôt du colis à l'automne. Zéro, mois inconnu.
PARUTION = {1: 0, 12: 1, 2: 1, 0: 2, 3: 2, 11: 2, 4: 3, 10: 3}
DECISION = {10: 0, 11: 0, 12: 0, 9: 1, 1: 1, 0: 2}
PREMIER_NOEL = 2004


def _net(texte):
    return " ".join(re.sub(r"[^a-z0-9]+", " ", piece._normaliser(texte)).split())


def _url(lien):
    if (type(lien) is not str or len(lien) > 1024 or not re.fullmatch(
            r"https://[a-z0-9.-]+(?:/[a-zA-Z0-9_%./~-]*)?", lien)):
        return None
    u = urlsplit(lien)
    if not u.hostname or not piece._adresse("https://" + u.hostname + "/controle"):
        return None
    if (any(u.hostname == d or u.hostname.endswith("." + d) for d in PLATEFORMES)
            or re.search(r"%(?![0-9a-f]{2})|%(?:2[ef]|5c)", u.path, re.I)):
        return None
    chemin = unicodedata.normalize("NFKC", unquote(u.path, errors="strict"))
    if ("//" in chemin or any(s.startswith(".") for s in chemin.split("/"))
            or any(unicodedata.category(c).startswith("C") for c in chemin)
            or re.search(r"[^a-zA-Z0-9éèêëÉÈÊËàâäÀÂÄïîÏÎôöÔÖçÇùûüÙÛÜœŒ._ /~°'’()+,&-]", chemin)
            or INTERDIT.search(piece._normaliser(lien.split("://")[1].split("/")[0] + chemin))):
        return None
    fin = chemin.rstrip("/").rsplit("/", 1)[-1]
    if "." in fin and not re.search(r"\.(?:pdf|html?|xhtml|php|aspx?)$", fin, re.I):
        return None
    if chemin.lower().endswith(".pdf/"):
        return None
    return u


def autorise(base, url):
    """Filtre déterministe hors ligne, à répéter dans le traitement de confiance."""
    try:
        origine = _url(base)
        cible = _url(url)
        return bool(origine and cible and ACCUEIL.fullmatch(origine.path or "/")
                    and cible.hostname.removeprefix("www.") == origine.hostname.removeprefix("www."))
    except (ValueError, UnicodeError):
        return False


def _resoudre(base, depuis, brut):
    if (not brut or len(brut) > 1024 or brut.startswith("//") or re.search(r"[\x00-\x1f\x7f\\?]", brut)
            or re.search(r"(?:^|/)\.{1,2}(?:/|$)", brut)):
        return None
    try:
        cible = urljoin(depuis, quote(brut.partition("#")[0], safe=":/%._~-"))
        # D'anciens menus gardent des adresses HTTP sur un site servi en HTTPS.
        cible = re.sub("^http://", "https://", cible)
        return cible if autorise(base, cible) else None
    except (UnicodeError, ValueError):
        return None


class _Liens(HTMLParser):
    ignores = {"script", "style", "form", "template", "noscript", "iframe", "object", "svg", "button"}

    def __init__(self):
        super().__init__()
        self.bloc = 0
        self.liens = []
        self.lien = None
        self.texte = ""
        self.corps = []

    def handle_starttag(self, tag, attrs):
        if tag in self.ignores:
            self.bloc += 1
        if self.bloc or tag != "a":
            return
        a = dict(attrs)
        self.lien = None if any(k in a for k in ("onclick","hidden")) else a.get("href")
        self.texte = ((a.get("title") or "") + " " + (a.get("aria-label") or ""))[:220]

    def handle_data(self, contenu):
        if self.bloc:
            return
        self.corps.append(contenu)
        if self.lien and len(self.texte) < 280:
            self.texte += " " + contenu[:280]

    def handle_endtag(self, tag):
        if tag in self.ignores:
            self.bloc = max(0, self.bloc-1)
        if tag == "a":
            if not self.bloc and self.lien and len(self.liens) < 1500:
                self.liens.append((self.lien.strip(), self.texte))
            self.lien = None


def _periode(texte, depot=""):
    """Noël dont un document daté peut parler et mois de cette date. Zéro s'ils sont inconnus."""
    annees = sorted({int(a) for a in AN.findall(texte)})
    mois = [MOIS[mot] for mot in texte.split() if mot in MOIS]
    chiffres = CHIFFRES.search(texte)
    if not annees and mois and depot:
        annees = [int(depot[:4])]
    if annees and mois:
        m = min(mois, key=lambda n: PARUTION.get(n, 5))
        an = annees[0] if m > 8 else annees[-1]
    elif chiffres:
        an, m = int(chiffres[1] or chiffres[4]), int(chiffres[2] or chiffres[3])
    elif annees:
        # « Hiver 2022-2023 » ou « Bulletin 2022 ». Le lecteur privé tranchera.
        return annees[0], 12 if len(annees) == 2 or re.search(r"\b(?:hiver|noel)\b", texte) else 0
    elif depot:
        an, m = int(depot[:4]), int(depot[5:7])
    else:
        return 0, 0
    return an - (m <= 8), m


def _classer(url, titre, rubrique=False, date=""):
    """Nature et rang d'un lien, le plus petit d'abord. None s'il ne peut pas servir."""
    brut = unquote(urlsplit(url).path)
    chemin, titre = _net(brut), _net(titre)
    texte = _net(brut.rstrip("/").rsplit("/", 1)[-1]).removesuffix(" pdf") + " " + titre
    ensemble = chemin + " " + titre
    depot = re.search(r"/(20[0-2][0-9])/(0[1-9]|1[0-2])/", brut)
    noel, mois = _periode(texte, date or (depot[1] + "-" + depot[2] if depot else ""))
    if noel and noel < PREMIER_NOEL - 1:
        return None
    interet = PARUTION.get(mois, 5) if noel else 3
    colis = COLIS.search(ensemble) and SENIORS.search(ensemble) and not POSTE.search(ensemble)
    if not url.lower().endswith(".pdf"):
        if colis:
            return "colis", (-noel,)
        if HORS_SUJET.search(texte):
            return None
        if BULLETINS.search(ensemble):
            return "rubrique", (0, interet if rubrique else 0, -noel)
        if rubrique and (noel or NUMERO.search(texte)):
            return "rubrique", (1, interet, -noel)
        return ("rubrique", (2,)) if AINES.search(texte) else ("rubrique", (3,)) if MENU.search(texte) else None
    if colis:
        nature = 0
    elif CCAS.search(texte) or BILAN.search(texte):
        nature = 2
    elif SEANCE.search(texte):
        # Un village sans bulletin parle souvent du colis dans ses comptes rendus.
        nature, interet = 4, DECISION.get(mois, 3)
    elif HORS_SUJET.search(texte):
        return None
    elif TITRE.search(texte) or NUMERO.search(texte) or rubrique:
        nature = 1
    elif noel and (interet < 2 or MOIS.keys() & set(texte.split())):
        # Un nom propre à la commune, daté d'un mois ou déposé en plein hiver.
        nature = 3
    else:
        return None
    return "pdf", (nature, interet, noel)


def _choisir(documents):
    """Le meilleur document de chaque Noël d'abord, puis le deuxième de chacun."""
    noels = defaultdict(list)
    for url, (nature, interet, noel) in documents.items():
        noels[noel].append((nature, interet, url))
    ordre = [(tour, nature, interet, -noel, url) for noel, lignes in noels.items()
             for tour, (nature, interet, url) in enumerate(sorted(lignes))]
    return [ligne[-1] for ligne in sorted(ordre)][:PDF_MAX]


class _Robots:
    """Groupes explicites prioritaires, règles les plus précises, jokers et délais."""
    def __init__(self, texte):
        groupes, noms, regles = [], [], []
        for ligne in texte.lstrip("\ufeff").splitlines():
            cle, sep, valeur = ligne.partition("#")[0].partition(":")
            if not sep:
                continue
            cle, valeur = cle.strip().lower(), valeur.strip()
            if cle == "user-agent":
                if regles:
                    groupes.append((noms, regles))
                    noms, regles = [], []
                noms.append(valeur.lower())
            elif noms and cle in ("allow","disallow","crawl-delay","request-rate"):
                regles.append((cle, valeur))
        groupes.append((noms, regles))
        explicites = [g for noms, g in groupes if any(n and n != "*" and n in AGENT.lower() for n in noms)]
        groupes = explicites or [g for noms, g in groupes if "*" in noms]
        self.regles = []
        self.delai = 1.0
        for groupe in groupes:
            for cle, valeur in groupe:
                if not valeur:
                    continue
                if cle in ("crawl-delay","request-rate"):
                    if cle == "request-rate":
                        nb, secondes = valeur.split("/")
                        delai = float(secondes) / int(nb)
                    else:
                        delai = float(valeur)
                    if not 0 <= delai <= 10:
                        raise ValueError()
                    self.delai = max(self.delai, delai)
                    continue
                if len(self.regles) >= 500 or len(valeur) > 1024:
                    raise ValueError()
                motif = unquote(valeur, errors="strict")
                motif = motif[:-1] if motif.endswith("$") else motif + "*"
                if not motif.startswith(("/", "*")):
                    motif = "/" + motif
                motif = motif.replace("[", "[[]").replace("?", "[?]")
                self.regles.append((len(valeur.rstrip("$").replace("*","")), cle == "allow",
                                    re.compile(fnmatch.translate(motif))))

    def accepte(self, url):
        u = urlsplit(url)
        chemin = unquote((u.path or "/") + ("?" + u.query if u.query else ""), errors="strict")
        return max(((taille, oui) for taille, oui, regle in self.regles if regle.match(chemin)),
                   default=(-1, True))[1]


def _destination(hote):
    adresses = socket.getaddrinfo(hote, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    if not adresses or not all(piece._publique(a[4][0]) for a in adresses):
        raise ValueError()
    return min(adresses, key=lambda a: a[0] != socket.AF_INET)


FORMATS = {
    "robots": (("text/plain", "text/html"), 256 * 1024),
    "page": (("text/html", "application/xhtml+xml"), 2 * 1024**2),
    "liste": (("application/json",), 1024**2),
}
RENVOIS = (301, 302, 303, 307, 308)


def _http(url, cible, contexte, genre="page"):
    """Une seule résolution par domaine. Aucun proxy, cookie, secret ou suivi implicite."""
    u = urlsplit(url)
    types, plafond = FORMATS[genre]
    famille, _, _, _, adresse = cible
    with socket.socket(famille, socket.SOCK_STREAM) as tcp:
        tcp.settimeout(6)
        tcp.connect(adresse)
        with contexte.wrap_socket(tcp, server_hostname=u.hostname) as tls:
            chemin = (u.path or "/") + ("?" + u.query if u.query else "")
            tls.sendall((f"GET {chemin} HTTP/1.1\r\nHost: {u.hostname}\r\n"
                         f"User-Agent: {AGENT}/1\r\nAccept: {', '.join(types)}\r\n"
                         "Accept-Encoding: identity\r\nConnection: close\r\n\r\n").encode("ascii"))
            with http.client.HTTPResponse(tls) as rep:
                rep.begin()
                if rep.status in RENVOIS:
                    return rep.status, rep.getheader("Location", "")
                if rep.status != 200:
                    return rep.status, ""
                if rep.getheader("Content-Encoding", "identity") != "identity" or genre != "robots" and (
                        rep.headers.get_content_type() not in types or rep.getheader("Content-Disposition")
                        or "Content-Type" not in rep.headers):
                    raise ValueError()
                taille = rep.getheader("Content-Length")
                if taille is not None and (not re.fullmatch(r"[0-9]{1,9}",taille) or int(taille)>plafond):
                    raise ValueError()
                brut = rep.read(plafond+1)
                if (len(brut)>plafond or taille is not None and len(brut)!=int(taille)
                        or b"\x00" in brut or brut.lstrip().startswith(b"%PDF-")):
                    raise ValueError()
                encodage = rep.headers.get_content_charset("utf-8")
                if encodage not in {"utf-8","iso-8859-1","iso-8859-15","windows-1252","us-ascii"}:
                    raise ValueError()
                return 200, brut.decode(encodage, "replace")


class _Visite:
    """Requêtes successives vers un seul site, au rythme qu'il demande."""
    def __init__(self, hote, cible, fin):
        self.hote, self.cibles, self.fin = hote, {hote: cible}, fin
        self.tls = ssl.create_default_context()
        self.reste, self.politique = REQUETES, None

    def possible(self):
        return self.reste > 0 and time.monotonic() + (self.politique.delai if self.politique else 0) + 6 < self.fin

    def demander(self, url, genre="page"):
        self.reste -= 1
        if self.politique:
            time.sleep(self.politique.delai)
        hote = urlsplit(url).hostname
        if hote not in self.cibles:
            self.cibles[hote] = _destination(hote)
        return _http(url, self.cibles[hote], self.tls, genre)

    def regles(self):
        """Règles du site. Rend un état de refus, ou None si la visite peut continuer."""
        for _ in range(2):
            statut, texte = self.demander(f"https://{self.hote}/robots.txt", "robots")
            suite = urlsplit(texte).hostname if statut in RENVOIS else None
            if not suite or suite == self.hote or suite.removeprefix("www.") != self.hote.removeprefix("www."):
                break
            self.hote = suite
        if statut not in (200, 404, 410):
            return "robots" if statut in (401,403) else "indisponible"
        try:
            self.politique = _Robots(texte if statut==200 else "")
        except (ValueError, ArithmeticError):
            return "robots"


def _vide(etat="indisponible"):
    return {"etat":etat, "liens":[]}


@contextmanager
def _verrou_ip(verrous, cible):
    """Un seul lecteur par IP épinglée, y compris entre processus distincts."""
    if verrous is None:
        yield True
        return
    nom = hashlib.sha256(ipaddress.ip_address(cible[4][0]).packed).hexdigest()
    dossier = Path(verrous)
    if not dossier.is_absolute() or dossier.is_symlink():
        raise ValueError()
    if os.name == "nt":
        import msvcrt
        chemin = dossier / nom
        if chemin.is_symlink():
            raise ValueError()
        fd = os.open(chemin, os.O_CREAT | os.O_RDWR, 0o600)
    else:
        import fcntl
        parent = os.open(dossier, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            info = os.fstat(parent)
            if info.st_uid != os.geteuid() or info.st_mode & 0o077:
                raise ValueError()
            fd = os.open(nom, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=parent)
        finally:
            os.close(parent)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError()
        try:
            if os.name == "nt":
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as erreur:
            if erreur.errno not in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):
                raise
            yield False
            return
        yield True
    finally:
        # La fermeture libère le verrou même sur erreur. Ne jamais retirer
        # un fichier en cours de lot, un autre lecteur peut déjà l'avoir ouvert.
        os.close(fd)


def _visiter(base, verrous=None):
    if not autorise(base, base):
        return _vide()
    origine = urlsplit(base)
    cible = _destination(origine.hostname)
    with _verrou_ip(verrous, cible) as disponible:
        if not disponible:
            return _vide("differe")
        visite = _Visite(origine.hostname, cible, time.monotonic() + DELAI - 4)
        refus = visite.regles()
        if refus:
            return _vide(refus)
        accueil = f"https://{visite.hote}{origine.path or '/'}"
        if not visite.politique.accepte(accueil):
            return _vide("robots")
        return _parcourir(base, accueil, visite)


def _medias(base, visite, noter):
    """PDF publiés par un site WordPress : les plus récents, puis les bulletins et les colis."""
    adresse = (f"https://{visite.hote}/wp-json/wp/v2/media?media_type=application&mime_type=application/pdf"
               "&per_page=100&_fields=source_url,title,date&")
    pages = [f"page={n}" for n in range(1, MEDIAS + 1)]
    for suite in pages + ["search=" + mot for mot in ("bulletin", "magazine", "colis")]:
        if not visite.possible() or not visite.politique.accepte(adresse + suite):
            return
        try:
            statut, corps = visite.demander(adresse + suite, "liste")
            lignes = json.loads(corps) if statut == 200 else []
            for ligne in lignes:
                date = re.match(r"20[0-9]{2}-(?:0[1-9]|1[0-2])", str(ligne["date"]))
                noter(_resoudre(base, f"https://{visite.hote}/", str(ligne["source_url"])),
                      str(ligne["title"]["rendered"]), False, date[0] if date else "")
        except (ValueError, KeyError, TypeError, OSError, http.client.HTTPException):
            return
        if suite in pages and len(lignes) < 100:
            # Toute la médiathèque a été vue, une recherche n'ajouterait rien.
            return


def _parcourir(base, accueil, visite):
    attente, rubriques = {accueil: (-2,)}, set()
    pages, documents, visites = {}, {}, set()
    lues = 0

    def noter(url, titre, rubrique, date=""):
        if not url or url in visites or not visite.politique.accepte(url):
            return
        nature, rang = _classer(url, titre, rubrique, date) or (None, None)
        trouves = {"colis": pages, "pdf": documents, "rubrique": attente}.get(nature)
        if trouves is not None and (url not in trouves or rang < trouves[url]):
            trouves[url] = rang
            if nature == "rubrique" and rang[0] < 2:
                rubriques.add(url)

    while attente and lues < PAGES and visite.possible():
        actuel = min(attente, key=attente.get)
        attente.pop(actuel)
        if actuel in visites:
            continue
        visites.add(actuel)
        try:
            statut, corps = visite.demander(actuel)
            if statut in RENVOIS:
                suite = _resoudre(base, actuel, corps)
                if suite and suite not in visites and not suite.lower().endswith(".pdf") and visite.politique.accepte(suite):
                    attente[suite] = (-1,)
                    if actuel in rubriques:
                        rubriques.add(suite)
                continue
            if statut != 200:
                continue
            lecteur = _Liens()
            lecteur.feed(corps)
            lecteur.close()
        except (ValueError, OSError, http.client.HTTPException):
            continue
        lues += 1
        # Une page du CCAS ou des aînés décrit parfois le colis sans l'annoncer dans son titre.
        if actuel not in rubriques and lues > 1 and lecture_pdfs.parle_du_colis(" ".join(lecteur.corps)):
            pages.setdefault(actuel, (0,))
        for href, titre in lecteur.liens:
            noter(_resoudre(base, actuel, href), titre, actuel in rubriques)
        if lues == 1 and "/wp-content/" in corps:
            _medias(base, visite, noter)
    if not lues:
        return _vide()
    liens = [("colis", u) for u in sorted(pages, key=pages.get)][:COLIS_MAX]
    return {"etat":"lu", "liens":liens + [("pdf", u) for u in _choisir(documents)], "delai":visite.politique.delai}


def lire(url, verrous=None):
    """Bornes par domaine, y compris DNS, TLS et serveurs qui répondent au compte-gouttes."""
    if not autorise(url,url):
        return _vide()
    try:
        environnement = dict(piece.ENV)
        if os.name == "nt" and "SystemRoot" in os.environ:
            environnement["SystemRoot"] = os.environ["SystemRoot"]
        commande = [sys.executable, "-I", "-B", str(Path(__file__).resolve())]
        if verrous is not None:
            commande.append(str(Path(verrous).absolute()))
        enfant = subprocess.run(
            commande, input=url.encode("ascii"),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environnement, cwd="/",
            timeout=DELAI, check=False, shell=False)
        if enfant.returncode or len(enfant.stdout)>32768:
            return _vide()
        valeurs = json.loads(enfant.stdout)
        etat = valeurs["etat"]
        if etat == "differe" and verrous is not None:
            return _vide("differe")
        if etat not in ("robots","indisponible","lu") or type(valeurs["liens"]) is not list:
            return _vide()
        if etat != "lu":
            return _vide(etat)
        liens = []
        for nature, lien in valeurs["liens"][:COLIS_MAX + PDF_MAX]:
            if nature in TYPES and autorise(url,lien) and lien not in {l for _,l in liens}:
                liens.append((nature,lien))
        # Le rythme demandé par le site vaut aussi pour la lecture de ses PDF.
        return {"etat":etat, "liens":liens, "delai":min(10.0, max(1.0, float(valeurs["delai"])))}
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired):
        return _vide()


if __name__ == "__main__":
    try:
        if sys.platform.startswith("linux"):
            import resource
            for limite, valeur in ((resource.RLIMIT_AS, 384*1024**2), (resource.RLIMIT_CPU, 15),
                                   (resource.RLIMIT_CORE, 0), (resource.RLIMIT_FSIZE, 0)):
                resource.setrlimit(limite, (valeur, valeur))
        entree = sys.stdin.buffer.read(4096).decode("ascii")
        if len(sys.argv) > 2:
            raise ValueError()
        verrous = sys.argv[1] if len(sys.argv) == 2 else None
        sys.stdout.buffer.write(json.dumps(_visiter(entree, verrous)).encode("ascii"))
    except Exception:
        sys.exit(1)
