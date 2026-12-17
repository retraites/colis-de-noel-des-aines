"""Vérification locale du rattachement d'une page d'accueil à une mairie.

Le résultat est un booléen. Ni le texte ni les identifiants lus dans la page
ne sont transmis, enregistrés ou journalisés. Aucun script n'est exécuté.
"""
from html.parser import HTMLParser
import re
import unicodedata


_VIDES = set("area base br col embed hr img input link meta param source track wbr".split())
_EXCLUS = set(("script style template noscript svg math iframe object canvas textarea select "
               "article aside nav dialog details form").split())
_MASQUES = set(("hidden hide is-hidden d-none invisible sr-only visually-hidden "
                "screen-reader-only screen-reader-text").split())
_CACHE = re.compile(r"(?:^|;)(?:display:none|visibility:(?:hidden|collapse)|opacity:0(?:\.0+)?"
                    r"|font-size:0(?:px|em|rem|%)?|content-visibility:hidden)(?:!important)?(?:;|$)")
_HORS_SERVICE = re.compile(
    r"\b(?:domaine (?:est |a ete )?(?:a vendre|en vente|reserve|expire|disponible|enregistre)"
    r"|domain (?:name )?(?:is |has )?(?:for sale|parked|expired|available)|buy this domain"
    r"|domain parking|parking de domaine|page de stationnement|sedo domain parking"
    r"|site (?:web |internet )?(?:est |actuellement )?(?:en construction|suspendu|non officiel)"
    r"|coming soon|under construction|account suspended|annuaire des (?:mairies|communes))\b")
_INSEE = re.compile(r"\b(?:code )?insee(?: (?:commune|de la commune))?(?: n[oº]?)? "
                    r"((?:[0-9]{2}|2[ab])[0-9]{3})\b")
_ENTREPRISE = re.compile(r"\b(siren|siret)(?: (?:mairie|commune|de la mairie|de la commune))?"
                         r"(?: n[oº]?)? ([0-9](?: ?[0-9]){8,13})(?![a-z0-9]| ?[0-9])")


def _normaliser(s):
    s = unicodedata.normalize("NFKD", s.casefold().replace("œ", "oe").replace("æ", "ae"))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^\w]+|_+", " ", s).strip()


def _masque(css):
    return _CACHE.search("".join(css.lower().split())) is not None


class _Styles(HTMLParser):
    """Repérer les règles locales simples, sans télécharger de feuille de style."""
    def __init__(self):
        super().__init__()
        self.style = False
        self.caches = set()

    def handle_starttag(self, tag, attrs):
        self.style = tag == "style"

    def handle_endtag(self, tag):
        self.style = False

    def handle_data(self, data):
        if self.style:
            for bloc in data.split("}"):
                selecteurs, _, css = bloc.rpartition("{")
                if _masque(css):
                    for cible in selecteurs.lower().split(","):
                        if cible.strip():
                            self.caches.add(cible.split()[-1])


class _Page(HTMLParser):
    def __init__(self, caches):
        super().__init__()
        self.caches = caches
        self.pile = []
        self.entetes = []
        self.visible = []

    def handle_starttag(self, tag, attrs):
        if tag in _VIDES:
            return
        if len(self.pile) >= 128:
            raise ValueError
        _, masque, contenu, zone = self.pile[-1] if self.pile else ("", False, False, None)
        a = {k: (v or "").lower() for k, v in attrs}
        classes = set(a.get("class", "").split())
        selecteurs = {tag, "#" + a.get("id", ""), *("." + c for c in classes)}
        masque = (masque or tag in _EXCLUS or "hidden" in a or "inert" in a
                  or a.get("aria-hidden", "").strip() == "true" or _masque(a.get("style", ""))
                  or bool(classes & _MASQUES or selecteurs & self.caches)
                  or a.get("role") in ("article", "navigation", "complementary"))
        contenu = contenu or tag in ("main", "section", "footer") or a.get("role") == "main"
        if not masque and not contenu and (tag in ("title", "h1", "header") or a.get("role") == "banner"
                                           or "site-title" in classes):
            zone = []
            self.entetes.append(zone)
        self.pile.append((tag, masque, contenu, zone))

    def handle_endtag(self, tag):
        for i in range(len(self.pile)-1, -1, -1):
            if self.pile[i][0] == tag:
                del self.pile[i:]
                break

    def handle_data(self, data):
        if not data.strip():
            return
        if self.pile:
            tag, masque, contenu, zone = self.pile[-1]
            if masque or tag == "head":
                return
            if zone is not None and not contenu:
                zone.append(data)
        self.visible.append(data)


def _identite(nom, insee):
    # Reconnaître la contraction de l'article sans sacrifier le nom complet.
    ville = re.escape(nom)
    rattachement = rf"(?:(?:de|d) )?{ville}"
    if nom.startswith(("le ", "les ")):
        article, reste = nom.split(" ", 1)
        rattachement = rf"(?:{rattachement}|{'du' if article == 'le' else 'des'} {re.escape(reste)})"
    mairie = r"(?:mairie|ville|commune(?: nouvelle)?|hotel de ville)"
    site = r"site (?:internet |web )?officiel"
    debut = (r"(?:(?:page d )?accueil )?(?:bienvenue (?:sur le |a la )?)?"
             r"(?:site (?:internet |web )?(?:officiel )?de la |la )?")
    departement = re.escape(insee[:3] if insee.startswith(("97", "98")) else insee[:2].lower())
    return re.compile(rf"{debut}(?:{mairie} {rattachement}|{ville} (?:{site} de la )?{mairie})"
                      rf"(?: {departement})?(?: (?:{site}|accueil))?")


def correspond(html, insee, nom, siren, unique):
    """Accepter un en-tête municipal exact, corroboré pour tout homonyme."""
    if (type(html) not in (str, bytes) or not 0 < len(html) <= 2 * 1024 * 1024
            or type(insee) is not str or not re.fullmatch(r"(?:[0-9]{2}|2[AB])[0-9]{3}", insee)
            or type(nom) is not str or not 0 < len(nom) <= 180 or type(unique) is not bool
            or type(siren) is not str or not re.fullmatch("[0-9]{9}", siren)):
        return False
    try:
        if isinstance(html, bytes):
            html = html.decode("utf-8-sig")
        commune = _normaliser(nom)
        if not commune:
            return False
        styles = _Styles()
        if "<style" in html.lower():
            styles.feed(html)
            styles.close()
        page = _Page(styles.caches)
        page.feed(html)
        page.close()
        motif = _identite(commune, insee)
        trouve = False
        for zone in page.entetes:
            titre = _normaliser(" ".join(zone))
            if motif.fullmatch(titre):
                trouve = True
            elif re.match(r"^(?:(?:site officiel de la|la) )?(?:commune|mairie|ville) (?:de|du|des|d) ", titre):
                return False
        if not trouve:
            return False
        texte = _normaliser(" ".join(page.visible))
        if _HORS_SERVICE.search(texte):
            return False
        preuve = False
        for code in _INSEE.findall(texte):
            if code.upper() != insee:
                return False
            preuve = True
        for nature, valeur in _ENTREPRISE.findall(texte):
            numero = valeur.replace(" ", "")
            if len(numero) != (9 if nature == "siren" else 14) or numero[:9] != siren:
                return False
            preuve = True
        return unique or preuve
    except (ValueError, AssertionError, RecursionError, OverflowError):
        # Un document malformé ne doit ni interrompre la tournée ni finir dans un journal.
        return False
