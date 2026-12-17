"""Repérage de liens municipaux sur une base HTTPS de l'annuaire DILA.

L'appelant sélectionne les hôtes rattachés à une seule commune. Le lecteur
n'ouvre ni formulaire ni PDF. Il ne restitue que des types fermés et des URL.
"""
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
    from . import controle_piece as piece
else:
    import controle_piece as piece


AGENT = "Collectif-colis"
DELAI = 26
REQUETES = 5
TYPES = ("colis", "pv", "registre")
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
COLIS = re.compile(r"\b(?:colis|paniers?|coffrets?|corbeilles?|ballotins?)\b")
SENIORS = re.compile(r"\b(?:noel|fin d annee|aines?|seniors?|retraites?|personnes agees|gourmands?|ccas)\b")
ACTE = re.compile(r"\b(?:deliberations?|delibs?|actes(?: administratifs)?|conseils? municipaux|"
                  r"conseil municipal|conseil d administration|conseil du ccas|seances?|"
                  r"proces verb(?:al|aux)|comptes? rendus?|pv(?:cm|ca)?|crcm|dccas|decisions du maire|"
                  r"publicite des actes|recueil des actes|rapports? d activite|bilan du ccas|cm)\b")
SOCIAL = re.compile(r"\b(?:ccas|centre communal d action sociale|action sociale|vie municipale|"
                    r"vie democratique|vie du conseil|assemblees|ma mairie|la mairie|municipalite|solidarites?)\b")
COMPTES = re.compile(
    r"\b(?:c ?f ?u|comptes? financiers? uniques?|comptes? administratifs?|comptes? de gestion|"
    r"grands? ?livres?|execution (?:du budget|budgetaire)|depenses? (?:reelles?|executees?|payees?|reglees?)|"
    r"(?:listes?|etats?|bordereaux?) (?:des? )?mandats?)\b")
FINANCES = re.compile(
    r"\b(?:finances|budgets?|comptabilite|(?:documents?|informations?|donnees?|annexes?) "
    r"(?:budgetaires?|financieres?|financiers?)|comptes? (?:de la commune|de la ville|communaux|municipaux))\b")
PREVISION = re.compile(
    r"\b(?:budgets? (?:primitifs?|previsionnels?|supplementaires?|initiaux?)|previsions?|"
    r"orientations? budgetaires?|projets? de budget|debats? budgetaires?|dob|rob|bp)\b")
BILAN = re.compile(r"\b(?:(?:rapports?|bilans?) (?:d |des? )?activites?|bilans? (?:financiers?|"
                   r"municipaux|municipal|du ccas|de la commune|de la ville)|rapports? financiers?)\b")
CCAS = re.compile(r"\b(?:ccas|centre communal d action sociale)\b")
AN = re.compile(r"(?<!\d)(?:\d{4})?(20[0-9]{2})(?:\d{4})?(?!\d)")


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
            or re.search(r"[^a-zA-Z0-9éèêëÉÈÊËàâäÀÂÄïîÏÎôöÔÖçÇùûüÙÛÜœŒ._ /~-]", chemin)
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
        return bool(origine and cible and cible.hostname == origine.hostname
                    and ACCUEIL.fullmatch(origine.path or "/"))
    except (ValueError, UnicodeError):
        return False


def _resoudre(base, depuis, brut):
    if (not brut or len(brut) > 1024 or brut.startswith("//") or re.search(r"[\x00-\x1f\x7f\\?]", brut)
            or re.search(r"(?:^|/)\.{1,2}(?:/|$)", brut)):
        return None
    try:
        cible = urljoin(depuis, quote(brut.partition("#")[0], safe=":/%._~-"))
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

    def handle_starttag(self, tag, attrs):
        if tag in self.ignores:
            self.bloc += 1
        if self.bloc or tag != "a":
            return
        a = dict(attrs)
        self.lien = None if any(k in a for k in ("onclick","hidden")) else a.get("href")
        self.texte = ((a.get("title") or "") + " " + (a.get("aria-label") or ""))[:220]

    def handle_data(self, contenu):
        if not self.bloc and self.lien and len(self.texte) < 280:
            self.texte += " " + contenu[:280]

    def handle_endtag(self, tag):
        if tag in self.ignores:
            self.bloc = max(0, self.bloc-1)
        if tag == "a":
            if not self.bloc and self.lien and len(self.liens) < 1500:
                self.liens.append((self.lien.strip(), self.texte))
            self.lien = None


def _classer(url, titre, contexte=False):
    brut = unquote(urlsplit(url).path)
    chemin = _net(brut)
    texte = _net(titre)
    ensemble = chemin + " " + texte
    pdf = url.lower().endswith(".pdf")
    # Le millésime d'un fichier est plus utile que le mois du répertoire
    # d'import, par exemple /uploads/2025/06/CFU-2024.pdf.
    nom = _net(brut.rstrip("/").rsplit("/", 1)[-1])
    libelle = re.sub(r"\b(cfu|bp)(?=20[0-9]{2}\b)", r"\1 ", nom + " " + texte)
    dates = set(AN.findall(texte)) or set(AN.findall(nom)) or set(AN.findall(chemin))
    if dates and not {"2025", "2026"}.intersection(dates):
        return None
    if re.search(r"\b(?:enfants|ecoles?|colissimo|courrier|poste|recrutement|elections?|trombinoscope|elus?|annuaire|videos?)\b", ensemble):
        return None
    colis = COLIS.search(ensemble) and SENIORS.search(ensemble)
    acte = ACTE.search(ensemble)
    social = SOCIAL.search(ensemble)
    # L'intitulé de la pièce ou de la rubrique doit être explicite. La simple
    # présence du répertoire /finances/ ne qualifie pas tous ses descendants.
    compte = COMPTES.search(libelle)
    finances = FINANCES.search(libelle)
    prevision = PREVISION.search(libelle)
    bilan = BILAN.search(libelle) or (re.search(r"\b(?:bilans?|rapports?)\b", libelle)
                                      and (CCAS.search(ensemble) or FINANCES.search(chemin)))
    if contexte == "finances" and "2026" in dates:
        # Le lien « Bilan 2026 » n'est exploitable seul que sous une rubrique
        # financière ou sociale, jamais depuis un menu sans contexte.
        bilan = bilan or re.fullmatch(r"bilans? (?:annuels? )?2026(?: pdf)?", texte or nom)
    if re.search(r"\b(?:budgets? (?:participatifs?|de poche)|payer|regler|(?:paiement|reglement) en ligne|"
                 r"formulaires?|teleservices?|connexion|demande de subvention|mes factures|"
                 r"espace (?:usager|personnel|famille))\b", libelle):
        return None
    # Les comptes de l'exercice sont souvent mis en ligne l'année suivante.
    # Une rubrique budgétaire seule est une piste de navigation, pas une dépense.
    financier = (compte or bilan or finances or prevision) and (not pdf or "2025" in dates or bilan)
    if pdf and dates == {"2026"} and (compte or prevision) and not colis:
        return None
    # Pour 2026, préférer les bilans et les séances de début d'année.
    if dates == {"2026"} and not bilan and not re.search(r"\b(?:bilan|rapport|retour|compte administratif)\b", ensemble):
        debut = r"\b(?:janvier|fevrier|mars|avril|mai|juin|2026 0?[1-6]|0?[1-6] 2026)\b"
        if (pdf or colis) and not re.search(debut, ensemble):
            return None
    date_seule = re.fullmatch(r"(?:[0-9]+ )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|"
                              r"septembre|octobre|novembre|decembre|[0-9]+)(?: [0-9]+){0,2}", texte)
    if colis:
        nature = "colis"
    elif pdf and (acte or financier or contexte and date_seule and dates or social and dates):
        nature = "pv"
    elif not pdf and (acte or financier or social or contexte and date_seule and dates):
        nature = "registre"
    else:
        return None
    rubrique = re.search(r"\b(?:deliberations?|documents?|archives?|actes|proces|comptes? rendus?)\b", ensemble)
    priorite = 0 if "ccas" in ensemble else 1 if rubrique or finances else 2 if acte else 3
    if re.search(r"\b(?:decembre|12 2025|2025 12)\b", ensemble):
        saison = 0
    elif re.search(r"\b(?:novembre|octobre|septembre|(?:09|10|11) 2025|2025 (?:09|10|11))\b", ensemble):
        saison = 1
    else:
        saison = 2
    # Les quatre places vont d'abord aux colis, puis aux comptes d'exécution
    # et bilans. Un budget voté ne vaut pas preuve d'un montant effectivement payé.
    niveau = 2
    if compte:
        niveau = 0
    elif prevision:
        niveau = 3
    elif bilan:
        niveau = 1
    elif finances and pdf:
        niveau = 3
    rang = (TYPES.index(nature), niveau, 0 if "2025" in dates else 1 if "2026" in dates else 2,
            priorite, saison, len(url), url)
    return rang, nature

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
                    if not 0 <= delai <= 4:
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
        chemin = unquote(urlsplit(url).path or "/", errors="strict")
        return max(((taille, oui) for taille, oui, regle in self.regles if regle.match(chemin)),
                   default=(-1, True))[1]


def _destination(hote):
    adresses = socket.getaddrinfo(hote, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    if not adresses or not all(piece._publique(a[4][0]) for a in adresses):
        raise ValueError()
    return min(adresses, key=lambda a: a[0] != socket.AF_INET)


def _http(url, cible, contexte, robots=False):
    """Une seule résolution par domaine. Aucun proxy, cookie, secret ou suivi implicite."""
    u = urlsplit(url)
    famille, _, _, _, adresse = cible
    with socket.socket(famille, socket.SOCK_STREAM) as tcp:
        tcp.settimeout(4)
        tcp.connect(adresse)
        with contexte.wrap_socket(tcp, server_hostname=u.hostname) as tls:
            accepte = "text/plain" if robots else "text/html, application/xhtml+xml"
            tls.sendall((f"GET {u.path or '/'} HTTP/1.1\r\nHost: {u.hostname}\r\n"
                         f"User-Agent: {AGENT}/1\r\nAccept: {accepte}\r\n"
                         "Accept-Encoding: identity\r\nConnection: close\r\n\r\n").encode("ascii"))
            with http.client.HTTPResponse(tls) as rep:
                rep.begin()
                if rep.status in (301,302,303,307,308):
                    return rep.status, rep.getheader("Location", "")
                if rep.status != 200:
                    return rep.status, ""
                types = ("text/plain",) if robots else ("text/html", "application/xhtml+xml")
                if (rep.headers.get_content_type() not in types or rep.getheader("Content-Encoding","identity") != "identity"
                        or rep.getheader("Content-Disposition") or "Content-Type" not in rep.headers):
                    raise ValueError()
                taille = rep.getheader("Content-Length")
                plafond = 256 * 1024 if robots else 2 * 1024**2
                if taille is not None and (not re.fullmatch(r"[0-9]{1,9}",taille) or int(taille)>plafond):
                    raise ValueError()
                brut = rep.read(plafond+1)
                if (len(brut)>plafond or taille is not None and len(brut)!=int(taille)
                        or b"\x00" in brut or brut.lstrip().startswith(b"%PDF-")):
                    raise ValueError()
                encodage = rep.headers.get_content_charset("utf-8")
                if encodage not in {"utf-8","iso-8859-1","windows-1252","us-ascii"}:
                    raise ValueError()
                return 200, brut.decode(encodage, "strict" if robots else "replace")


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


def _visiter(base, verrous=None, identite=None):
    if not autorise(base, base):
        return _vide()
    fin = time.monotonic() + DELAI - 2
    origine = urlsplit(base)
    cible = _destination(origine.hostname)
    with _verrou_ip(verrous, cible) as disponible:
        if not disponible:
            return _vide("differe")
        return _parcourir(base, origine, cible, fin, identite)


def _parcourir(base, origine, cible, fin, identite=None):
    contexte = ssl.create_default_context()
    statut, texte = _http(f"https://{origine.hostname}/robots.txt", cible, contexte, True)
    if statut not in (200, 404, 410):
        return _vide("robots" if statut in (401,403) else "indisponible")
    try:
        politique = _Robots(texte if statut==200 else "")
    except (ValueError, ArithmeticError):
        return _vide("robots")
    if not politique.accepte(base):
        return _vide("robots")

    accueil = base if origine.path else base + "/"
    attente = {accueil: (0,)}
    trouves, visites = {}, set()
    finances = set()
    pages, reste = 0, REQUETES - 1
    while attente and reste and pages < 4:
        if pages and time.monotonic() + politique.delai + 4 >= fin:
            break
        actuel = min(attente, key=attente.get)
        attente.pop(actuel)
        if actuel in visites or not politique.accepte(actuel) or actuel.lower().endswith(".pdf"):
            continue
        visites.add(actuel)
        reste -= 1
        time.sleep(politique.delai)
        try:
            statut, corps = _http(actuel, cible, contexte)
            if statut in (301,302,303,307,308):
                suite = _resoudre(base, actuel, corps)
                if suite and suite not in visites and not suite.lower().endswith(".pdf") and politique.accepte(suite):
                    attente[suite] = (-1,)
                if actuel != accueil:
                    trouves.pop(actuel, None)
                continue
            if statut != 200:
                trouves.pop(actuel, None)
                continue
            if not pages and identite is not None:
                if __package__:
                    from .identite_mairie import correspond
                else:
                    from identite_mairie import correspond
                if not correspond(corps, *identite):
                    return _vide("a_confirmer")
            lecteur = _Liens()
            lecteur.feed(corps)
            lecteur.close()
        except (ValueError, OSError, http.client.HTTPException):
            trouves.pop(actuel, None)
            continue
        pages += 1
        chemin = _net(unquote(urlsplit(actuel).path))
        rubrique = "finances" if actuel in finances else bool(ACTE.search(chemin))
        for href, titre in lecteur.liens:
            url = _resoudre(base, actuel, href)
            if not url or url in visites or not politique.accepte(url):
                continue
            valeur = _classer(url, titre, rubrique)
            if valeur is None:
                continue
            rang, nature = valeur
            if url not in trouves or rang < trouves[url][0]:
                trouves[url] = rang, nature
                if not url.lower().endswith(".pdf"):
                    attente[url] = rang
                    libelle = _net(unquote(urlsplit(url).path) + " " + titre)
                    if FINANCES.search(libelle) or COMPTES.search(libelle) or CCAS.search(libelle):
                        finances.add(url)
    if not pages:
        return _vide()
    liens = [(nature, url) for url, (_, nature) in sorted(trouves.items(), key=lambda item:item[1][0])
             if politique.accepte(url)]
    return {"etat":"lu", "liens":liens[:4]}


def lire(url, verrous=None, identite=None):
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
            commande, input=(url if identite is None else json.dumps([url, identite], ensure_ascii=True)).encode("ascii"),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environnement, cwd="/",
            timeout=DELAI, check=False, shell=False)
        if enfant.returncode or len(enfant.stdout)>8192:
            return _vide()
        valeurs = json.loads(enfant.stdout)
        etat = valeurs["etat"]
        if etat == "differe" and verrous is not None:
            return _vide("differe")
        if etat not in ("robots","indisponible","lu","a_confirmer") or type(valeurs["liens"]) is not list:
            return _vide()
        if etat != "lu":
            return _vide(etat)
        liens = []
        for nature, lien in valeurs["liens"][:4]:
            if nature in TYPES and autorise(url,lien) and lien not in {l for _,l in liens}:
                liens.append((nature,lien))
        return {"etat":etat, "liens":liens}
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired):
        return _vide()


if __name__ == "__main__":
    try:
        if sys.platform.startswith("linux"):
            import resource
            for limite, valeur in ((resource.RLIMIT_AS, 256*1024**2), (resource.RLIMIT_CPU, 6),
                                   (resource.RLIMIT_CORE, 0), (resource.RLIMIT_FSIZE, 0)):
                resource.setrlimit(limite, (valeur, valeur))
        brut = sys.stdin.buffer.read(4096).decode("ascii")
        entree, identite = json.loads(brut) if brut.startswith("[") else (brut, None)
        if len(sys.argv) > 2:
            raise ValueError()
        verrous = sys.argv[1] if len(sys.argv) == 2 else None
        sys.stdout.buffer.write(json.dumps(_visiter(entree, verrous, identite)).encode("ascii"))
    except Exception:
        sys.exit(1)
