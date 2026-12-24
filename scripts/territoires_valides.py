"""Intégrer uniquement des constats territoriaux relus, sans données financières."""
from datetime import datetime, timezone
from functools import lru_cache
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote, urlsplit

if __package__:
    from . import depenses_validees as depenses
else:
    import depenses_validees as depenses

ROOT = Path(__file__).resolve().parents[1]
DOSSIER = ROOT / "data" / "territoires-valides"
PUBLIC = ROOT / "public" / "donnees"
PRECISIONS = ROOT / "data" / "precisions-campagnes.json"
EXAMENS = ROOT / "data" / "examens-recherche.json"
CHAMPS = ("code", "annee", "etat", "organisme", "source", "page")
LIBELLES = {"indice": "Indice public daté", "annonce": "Distribution annoncée", "partielle": "Remise partielle attestée",
            "remise": "Remise documentée"}
NOTES = {
    "indice": "Une source publique datée mentionne les colis de Noël des aînés. La remise et la dépense restent à vérifier.",
    "annonce": "La distribution de Noël est annoncée. Cette pièce ne confirme pas la remise des colis.",
    "partielle": "Le document atteste la remise d’une partie des colis de Noël. Le bilan complet reste à établir.",
    "remise": "La pièce citée atteste la remise de colis de Noël aux aînés.",
}


# Un panneau numérique ou un article de petit site n'a parfois d'adresse qu'avec
# un paramètre, sans pagination ni suivi publicitaire. Le relais
# (cloudflare/territoires.mjs) refuse tout un lot pour une adresse plus libre.
_MOT = r"[A-Za-z][A-Za-z0-9_-]{0,40}(?:=(?:[A-Za-z0-9_.:,~+/-]|%[0-9A-Fa-f]{2}){0,200})?"
_PARAMETRES = re.compile(rf"{_MOT}(?:&{_MOT}){{0,7}}")
_LISTE = re.compile(r"(?:^|&)(?:(?:page|paged|start|offset|limitstart)=[0-9]+(?=&|$)"
                    r"|utm_|(?:fbclid|gclid|msclkid)(?:[=&]|$))", re.I)
_SENSIBLE = re.compile(r"[?#@\\%<>|]|//|token|secret|signature|password|authorization|bearer|session"
                       r"|api[_-]?key|github_pat_|gh[pousr]_|[a-f0-9]{32}", re.I)
# Somme de contrôle publique des sites TYPO3.
_CONTROLE = re.compile(r"(?:^|&)cHash=[a-f0-9]{32}(?=&|$)")


# Copie d'une page disparue, gardée par Internet Archive. L'adresse d'origine y
# figure en clair et suit les mêmes règles. D'autres archives la masquent.
COPIE = re.compile(r"https://web\.archive\.org/web/([0-9]{14})(?:if_)?/"
                   r"(https://(?!web\.archive\.org/|data\.megalis\.bretagne\.bzh/).+)")
ARCHIVES = re.compile(r"(?:^|\.)(?:web\.archive\.org|archive\.(?:ph|is|today|li|vn|fo|md))$")
MOIS = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()


def originale(url):
    """Adresse d'origine d'une copie archivée, sinon l'adresse elle-même."""
    copie = COPIE.fullmatch(url)
    return copie[2] if copie else url


def capture(url):
    """Jour où la copie a été prise. Aucun pour une page en ligne ou une date impossible."""
    copie = COPIE.fullmatch(url)
    try:
        return datetime.strptime(copie[1], "%Y%m%d%H%M%S").date() if copie else None
    except ValueError:
        return None


def parametres(suite):
    """Paramètres qui désignent une page publique, sans accès réservé ni coordonnées."""
    if not _PARAMETRES.fullmatch(suite) or _LISTE.search(suite):
        return False
    suite = _CONTROLE.sub("", suite)
    try:
        clair = unicodedata.normalize("NFKC", unquote(suite, errors="strict"))
    except UnicodeError:
        return False
    return not (_SENSIBLE.search(clair) or re.search("[a-f0-9]{32}", suite, re.I) or any(unicodedata.category(s) in ("Cc", "Cf") for s in clair)
                or any(s in (".", "..") for s in re.split("[/=&]", clair))
                or depenses.TELEPHONE.search(clair)
                or re.search(r"(?<!\d)(?:0|33)[ ._:+-]?[1-9](?:[ ._:+-]?[0-9]{2}){4}(?!\d)", clair))


def lire(fichier):
    return json.loads(fichier.read_bytes(), object_pairs_hook=depenses._objet)


# Une liste par année de Noël admise. Un cache plus étroit relirait les
# fichiers à chaque constat.
@lru_cache(maxsize=32)
def communes(public, annee):
    villes = {c[0]: c for c in lire(public / "communes.json")}
    millesimes = lire(public / "millesimes-communes.json")
    variations = lire(public / "variations-communes.json")
    # Hors des millésimes disponibles, retenir le plus proche.
    ans = list(map(int, millesimes))
    annee = min(max(annee, min(ans)), max(ans))
    for an in range(max(ans) - 1, annee - 1, -1):
        for code in variations[str(an)]["supprimer"]:
            del villes[code]
        for c in variations[str(an)]["inscrire"]:
            villes[c[0]] = c
    if str(annee) in millesimes and len(villes) != millesimes[str(annee)]["total"]:
        raise ValueError("Millésime communal incomplet.")
    return villes


def nom(d):
    phase = d["etat"] if d["etat"] in {"annonce", "indice"} else "remise"
    return f'{d["code"]}-{d["annee"]}-{phase}.json'


def lien(d):
    return d["source"] + (f'#page={d["page"]}' if d["page"] else "")


def _piece(url, page, code, public, organisme=None, indice=False, annee=None):
    if not isinstance(url, str) or len(url) > 2048:
        return False
    if COPIE.fullmatch(url):
        return bool(capture(url)) and _piece(originale(url), page, code, public, organisme, indice, annee)
    url, question, suite = url.partition("?")
    if question and (page != 0 or url.lower().endswith(".pdf") or not parametres(suite)):
        return False
    if (type(page) is not int
            or not re.fullmatch(r"https://[a-z0-9.-]+/[A-Za-z0-9_.%/-]*", url)):
        return False
    site = urlsplit(url)
    if site.hostname == "data.megalis.bretagne.bzh":
        return 1 <= page <= 9999 and (depenses.megalis(url, code, annee, organisme, public)
                                      or depenses.acte(url, code, annee, organisme, public))
    if not site.hostname or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}",site.hostname):
        return False
    if (site.hostname.split(".")[-1] in {"home", "lan", "local", "onion", "arpa", "internal", "invalid", "localhost", "test", "private", "intranet"}
            or ARCHIVES.search(site.hostname)):
        return False
    # Toute publication peut étayer un constat : mairie, presse, association.
    # Seul le site d'une autre commune est écarté. Le lecteur exige ensuite que
    # la pièce nomme la commune quand elle ne vient pas de son propre site.
    commune = depenses._sites(public).get(site.hostname)
    if commune not in (None, code):
        return False
    if url.lower().endswith(".pdf"):
        if not 1 <= page <= 9999:
            return False
    elif page != 0 or site.path == "/" and not question or re.search(r"\.(?:zip|docx?|xlsx?|js|exe|png|jpe?g)$", url, re.I):
        return False
    if re.search(r"%(?![0-9a-fA-F]{2})|%(?:0.|1.|2[eEfF]|5[cC]|7[fF])", url):
        return False
    # Le relais refuse tout un lot pour une seule adresse contenant un caractère invisible.
    clair = unicodedata.normalize("NFKC", unquote(site.path, errors="strict"))
    if (site.path != "/" and any(s in ("", ".", "..") for s in clair.strip("/").split("/"))
            or any(unicodedata.category(s) in ("Cc", "Cf") for s in clair)
            or re.search(r"[?#@\\%]|token|secret|signature|password|authorization|bearer|sessionid"
                         r"|api[_-]?key|github_pat_|gh[pousr]_", clair, re.I)
            or depenses.TELEPHONE.search(clair)
            or re.search(r"(?<!\d)(?:0|33[._-]?)[1-9](?:[._-]?[0-9]{2}){4}(?!\d)", clair)):
        return False
    # Le contenu d'une page HTML est relu en amont. Aucun mot n'est exigé dans
    # son adresse. Les PDF sont relus sur la page exacte, dont le numéro n'est
    # jamais fourni en texte libre.
    if indice or commune is None:
        # Le lecteur privé relit la pièce elle-même. Le journal public ne reçoit
        # que son adresse, jamais le texte fourni par le visiteur ou le modèle.
        if (site.hostname.endswith((".example", ".private")) and commune != code
                or site.hostname in {"bit.ly", "t.co", "tinyurl.com", "goo.gl", "is.gd"}
                or len(site.hostname) > 253 or re.search(r"[\x00-\x1f\x7f<>|]|[a-f0-9]{32}|/s/|sharepoint", clair, re.I)):
            return False
        return bool(page or not re.search(r"\.[a-z0-9]{1,6}/?$", clair, re.I)
                    or re.search(r"\.(?:html?|php|aspx?|jsp)/?$", clair, re.I))
    return True


def _organisme(fiche):
    texte = (fiche.get("org") or "").lower()
    if texte.startswith("organisme local à "):
        return "autre"
    # La commune et son CCAS mènent souvent la même campagne : « Ville et CCAS ».
    if re.search(r"\b(?:ccas|ville|commune|mairie|conseil municipal|commission)\b|centre communal", texte):
        return "commune"
    return None


def _meme_organisme(a, b):
    """Une pièce cite la mairie, une autre son CCAS : il s'agit de la même campagne."""
    return a is not None and (a == b or {a, b} == {"commune", "ccas"})


def _fiches(campagnes, d):
    return [c for c in campagnes if (c.get("code"), c["year"]) == (d["code"], d["annee"])]


def _deja(c, d):
    return any(s["url"] == lien(d) and s.get("title") == LIBELLES[d["etat"]] + f' · Noël {d["annee"]}'
               for s in c["sources"])


def _adresse(url):
    """Une même pièce, avec ou sans page, « www. », barre finale ou copie archivée."""
    return re.sub(r"^https?://(?:www\.)?", "", originale(url.partition("#")[0])).rstrip("/")


@lru_cache(maxsize=1)
def ecartees():
    """Pièces relues puis écartées pour le Noël d'une commune.

    Une fiche corrigée ne les cite plus. Sans ce refus, le lecteur automatique
    les croirait nouvelles et remettrait l'erreur en ligne."""
    return {(e["code"], annee, _adresse(e["url"])) for e in lire(EXAMENS) if e["statut"] == "ecarte"
            for annee in (e["annee"], *e.get("anneesEcartees", []))}


def valider(d, campagnes, public=PUBLIC):
    """Contrôle partagé par le lecteur privé et l'éditeur de la branche principale."""
    if type(d) is not dict or set(d) != set(CHAMPS):
        raise ValueError("Champs du constat non conformes.")
    code, annee, etat, org, source, page = (d[k] for k in CHAMPS)
    if (not depenses._code_valide(code) or type(annee) is not int
            or not 2004 <= annee <= datetime.now(timezone.utc).year
            or not isinstance(etat, str) or etat not in LIBELLES or org not in ("commune", "ccas", "autre")
            or code not in communes(Path(public), annee)
            or not _piece(source, page, code, Path(public), org, etat=="indice", annee)):
        raise ValueError("Commune, année, état ou source non admissible.")
    if capture(source) and annee > capture(source).year:
        raise ValueError("Copie antérieure au Noël.")
    if (code, annee, _adresse(source)) in ecartees():
        raise ValueError("Pièce écartée à la relecture.")
    fiches = _fiches(campagnes, d)
    if len(fiches) > 1:
        raise ValueError("Plusieurs campagnes possibles.")
    if fiches and not _deja(fiches[0], d):
        c = fiches[0]
        # Une campagne signalée, préparée, commandée ou annoncée peut devenir une
        # remise. Ne pas transformer son volume prévu en quantité remise.
        if (etat not in {"remise","partielle"} or c["stage"] == "distribue" or c.get("q") is not None
                or c.get("family") != "festif" or not _meme_organisme(_organisme(c), org)
                or any(s["url"].partition("#")[0] == source for s in c["sources"])
                or "plusieurs saisons" in (c.get("note") or "")):
            raise ValueError("Campagne déjà couverte ou rapprochement ambigu.")
    return {k: d[k] for k in CHAMPS}


@lru_cache(maxsize=1)
def precisions():
    """Conditions, dates et autres sources relues pour une fiche née d'un constat.

    Un constat ne donne que l'adresse d'une pièce, sans dire à qui la campagne
    s'adresse. La fiche est complétée dès sa création. Reconstruire le registre
    ou y ajouter une remise aboutit ainsi au même texte."""
    lues = lire(PRECISIONS)
    for fiche, p in lues.items():
        if (not p or not set(p) <= {"eligibility", "note", "sources"}
                or "plusieurs saisons" in p.get("note", "")
                or any(set(s) != {"url", "title", "publisher", "date", "locator"} for s in p.get("sources", []))):
            raise ValueError("Précision non conforme : " + fiche)
    return lues


def _ajouter(campagnes, d, public, depts):
    annee = d["annee"]
    code, ville, dept = communes(public, annee)[d["code"]][:3]
    etat = d["etat"]
    stage = etat if etat in {"annonce","indice"} else "distribue"
    org = {"commune": "Ville de " + ville, "ccas": "CCAS de " + ville,
           "autre": "Organisme local à " + ville}[d["organisme"]]
    hote = urlsplit(originale(d["source"])).hostname
    municipal = etat != "indice" and depenses._sites(public).get(hote) == d["code"]
    editeur = org if depenses.ACTE.fullmatch(d["source"]) else "Ville de " + ville if municipal else hote
    repere = (f'Page {d["page"]}.' if d["page"]
              else "Publication municipale." if municipal else "Publication en ligne.")
    if jour := capture(d["source"]):
        repere += f" Copie archivée du {'1er' if jour.day == 1 else jour.day} {MOIS[jour.month - 1]} {jour.year}."
    source = dict(url=lien(d), title=LIBELLES[etat] + f" · Noël {annee}",
                  publisher=editeur, date=None, locator=repere)
    existantes = _fiches(campagnes, d)
    if existantes:
        fiche = existantes[0]
        if _deja(fiche, d):
            raise ValueError("Constat en double.")
        fiche["sources"].append(source)
        fiche["stage"] = stage
        initiale = fiche.get("note")
        fiche["note"] = NOTES[etat]
        if initiale and initiale not in {NOTES["annonce"], NOTES["indice"]}:
            fiche["note"] += " Avant cette remise, le dossier indiquait « " + initiale + " »"
        if etat == "partielle":
            fiche["title"] += " · remise partielle"
        return
    titre = "Colis de Noël des aînés" + (" · remise partielle" if etat == "partielle" else "")
    identifiant = f"{code.lower()}-{annee}-colis-de-noel-des-aines"
    relue = precisions().get(identifiant, {})
    campagnes.append(dict(city=ville, code=code, dept=dept, region=depts[dept][1],
                          year=annee, org=org, title=titre, q=None, stage=stage, approx=False,
                          amount=None, amountKind="inconnu", tax=None, unit=None, unitKind="inconnu",
                          unitTax=None, eligibility=relue.get("eligibility"), note=relue.get("note", NOTES[etat]),
                          sources=[source, *map(dict, relue.get("sources", []))],
                          id=identifiant, family="festif"))


def progression(avant, apres):
    return ((avant["code"], avant["annee"]) == (apres["code"], apres["annee"])
            and avant["etat"] in {"annonce","indice"} and apres["etat"] in ("remise", "partielle")
            and _meme_organisme(avant["organisme"], apres["organisme"]) and avant["source"] != apres["source"])


def ordre(c):
    """Ordre unique du registre. L'identifiant départage les communes homonymes."""
    return -c["year"], c["city"], c["title"], c["id"]


def integrer(lignes, connus, campagnes, public=PUBLIC, departements=None):
    if departements is None:
        departements = lire(ROOT / "data" / "departements.json")
    courants = {(d["code"], d["annee"]): d for d in connus}
    if len(courants) != len(connus):
        raise ValueError("Plusieurs constats pour le même Noël.")
    for d in sorted(lignes, key=nom):
        d = valider(d, campagnes, public)
        avant = courants.get((d["code"], d["annee"]))
        if avant and not progression(avant, d):
            raise ValueError("Écrasement de constat interdit.")
        _ajouter(campagnes, d, Path(public), departements)
        courants[d["code"], d["annee"]] = d
    if len({c["id"] for c in campagnes}) != len(campagnes):
        raise ValueError("Identifiant de campagne répété.")
    campagnes.sort(key=ordre)
    return [courants[k] for k in sorted(courants)]


def appliquer(campagnes, dossier=DOSSIER, public=PUBLIC):
    if dossier.is_symlink():
        raise ValueError("Répertoire non conforme.")
    lignes = []
    for chemin in sorted(dossier.glob("*.json")):
        if chemin.is_symlink() or not chemin.is_file():
            raise ValueError("Fichier non conforme.")
        d = lire(chemin)
        if chemin.name != nom(d):
            raise ValueError("Nom de fichier incohérent.")
        lignes.append(d)
    return integrer(lignes, [], campagnes, public)
