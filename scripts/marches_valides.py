"""Rapprocher une décision de lecture d'une ligne déjà présente dans le fonds.

Seules l'identité, l'empreinte et les références publiques sont admissibles.
Le montant, la fiscalité, la période et le stade restent ceux du marché.
"""
import hashlib
import json
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urlsplit

if __package__:
    from .collecte.perimetre_marches import marche_senior, _texte
else:
    from collecte.perimetre_marches import marche_senior, _texte

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public/donnees"
DOSSIER = ROOT / "data/marches-valides"
FONDS = ROOT / "data/contrats.json"
PISTES = ROOT / "data/marches-a-relire.json"
# Les mairies de secteur ont des sites distincts de celui de Marseille.
SECTEURS = {
    "decp-211300553062862025F18710_15897300": "https://marseille1112.fr/sites/default/files/pdf/programme-festivite-mairie1112-2025-v4-1.pdf",
    "decp-211300553062862025F18765_15897300": "https://mairie1-7.marseille.fr/actualites/week-end-magique-samedi-6-et-dimanche-7-decembre-2025",
}
IDENTIFIANT = re.compile(r"(?:decp|boamp)-[A-Za-z0-9_-]{1,244}")
BOAMP = re.compile(r"https://www\.boamp\.fr/(?:telechargements/FILES/PDF/20[0-9]{2}/(?:0[1-9]|1[0-2])/[0-9]{2}-[0-9]{1,7}\.pdf|pages/avis/\?q=idweb:[0-9]{2}-[0-9]{1,7})")
LYON = re.compile(r"https://marchespublics\.grandlyon\.com/avis/index\.cfm\?IDS=[0-9]{1,3}&fuseaction=pub\.affPublication&refPub=MPI-pub-[0-9]{6,15}&serveur=MPI")
NOTE = ("Rapprochement sur pièces pour les colis de Noël des aînés. "
        "Le marché peut couvrir d’autres publics ou plusieurs années. "
        "La dépense effective pour cette distribution reste à établir.")


def empreinte(m):
    return hashlib.sha256(json.dumps(m, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":")).encode()).hexdigest()


def identifiant(obj):
    if not isinstance(obj, dict) or set(obj) != {"id", "empreinte", "sources"}:
        raise ValueError("Champs inattendus.")
    cle = obj["id"]
    if not isinstance(cle, str) or not IDENTIFIANT.fullmatch(cle):
        raise ValueError("Référence invalide.")
    return cle


def charger(fichier):
    return json.loads(Path(fichier).read_bytes())


def reunir(fonds, pistes):
    """Conserver l'ordre des deux fonds et interdire toute substitution."""
    lignes = [*fonds, *pistes]
    if len({m["id"] for m in lignes}) != len(lignes):
        raise ValueError("Identifiant de marché en double.")
    return lignes


def _domaine(nom):
    return (nom or "").lower().removeprefix("www.")


@lru_cache(maxsize=3)
def _mairies(public):
    sites = {}
    for chemin in sorted((public / "sites-mairies").glob("*.json")):
        for code, valeurs in charger(chemin).items():
            if valeurs and valeurs[0]:
                site = urlsplit(valeurs[0])
                if site.hostname and site.scheme in ("https", "http"):
                    sites.setdefault(_domaine(site.hostname), set()).add(code)
    return {h: next(iter(c)) for h, c in sites.items() if len(c) == 1}


def _document_municipal(adresse, m, public):
    hote = _domaine(adresse.hostname)
    if m.get("code") == "59291" and hote == "ville-hautmont.fr":
        hote = "mairie-hautmont.fr"
    if not m.get("code") or _mairies(public).get(hote) != m["code"]:
        return False
    if adresse.query or not re.fullmatch(r"/[A-Za-z0-9./_~%+-]+", adresse.path):
        return False
    chemin = unquote(adresse.path, errors="strict")
    if (re.search(r"[%@\\<>?#\x00-\x1f\x7f]|(?:gh[pousr]_|github_pat_|bearer|token|password|signature|sessionid)", chemin, re.I)
            or re.search(r"(?:^|[^0-9])(?:0|33)[1-9](?:[._ -]?[0-9]{2}){4}(?![0-9])", chemin)
            or re.search(r"%(?:2f|5c)", adresse.path, re.I)
            or any(t in ("", ".", "..") or len(t) > 180 for t in chemin.rstrip("/").split("/")[1:])):
        return False
    # Fichiers documentaires sur le seul site officiel de cette commune.
    return (chemin.lower().endswith(".pdf") or bool(re.fullmatch(r"/file/[0-9]+/download", chemin))
            or bool(re.search(r"\b(?:colis|paniers?|coffrets?|aines|seniors|noel|retraites|ccas)\b", _texte(chemin))))


def piece(url, m, public=PUBLIC):
    if (not isinstance(url, str) or len(url) > 2048
            or not re.fullmatch(r"https://[a-z0-9.-]+/[\x21-\x7e]+", url)):
        raise ValueError("URL invalide.")
    base, sep, ancre = url.partition("#")
    if sep and not re.fullmatch(r"page=[1-9][0-9]{0,4}", ancre):
        raise ValueError("Repère invalide.")
    if base.endswith("?") or "\\" in base:
        raise ValueError("URL non canonique.")
    u = urlsplit(base)
    sitiv = re.fullmatch(r"https://actes\.sitiv\.fr/actes/[A-Z0-9_]{3,48}/[0-9]{2}_DE-[0-9]{3}-([0-9]{9})-20[0-9]{6}-[A-Z0-9_-]{2,65}__[a-f0-9]{8,24}\.pdf", base)
    if BOAMP.fullmatch(base):
        editeur = "DILA · BOAMP"
    elif m.get("code") == "13055" and SECTEURS.get(m["id"]) == base:
        editeur = "Ville de Marseille · Mairie de secteur"
    elif re.fullmatch(r"https://ted\.europa\.eu/fr/notice/[1-9][0-9]{0,6}-20[0-9]{2}/pdf", base):
        editeur = "Journal officiel de l’Union européenne · TED"
    elif sitiv and m["id"].startswith("decp-" + sitiv[1]):
        editeur = "Actes de la collectivité · SITIV"
    elif LYON.fullmatch(base) and m.get("dept") == "69":
        editeur = "Profil d’acheteur du Grand Lyon"
    elif re.fullmatch(r"https://www\.marches-publics\.info/avis/index\.cfm\?IDS=[0-9]{1,4}&fuseaction=pub\.affPublication&refPub=MPI-pub-[0-9]{10}&serveur=MPI", base):
        editeur = "Profil d’acheteur · Marchés publics"
    elif (re.fullmatch(r"https://www\.e-marchespublics\.com/appel-offre/[a-z-]+/[a-z-]+/[a-z-]+/[0-9]{4,10}/[0-9]{2,9}", base)
          and "/" + "-".join(t for t in _texte(m["city"]).split() if len(t) > 1) + "/" in base):
        editeur = "Profil d’acheteur · e-marchespublics"
    elif _document_municipal(u, m, public):
        editeur = "Commune de " + m["city"]
    elif (any(base == s["url"].split("#")[0] for s in m["sources"])
          and u.hostname in {"colibre.fr", "www.data.gouv.fr", "annuaire-entreprises.data.gouv.fr"} and not u.query):
        editeur = "Commande publique"
    else:
        raise ValueError("Pièce hors périmètre.")
    return dict(url=url, title="Pièce de rapprochement", publisher=editeur, date=None,
                locator="Page " + ancre[5:] if sep else "Objet et public de l’opération")


def completer(m, decision, public=PUBLIC):
    if identifiant(decision) != m["id"] or decision["empreinte"] != empreinte(m):
        raise ValueError("La référence source a évolué.")
    liens = decision["sources"]
    if (not isinstance(liens, list) or not 1 <= len(liens) <= 3
            or not all(isinstance(s, str) for s in liens) or len(set(liens)) != len(liens)):
        raise ValueError("Justificatifs invalides.")
    if (m.get("relectureSuspendue") or not m.get("sources") or m.get("stage") not in {"consultation", "attribution"}
            or m.get("amountKind") == "depense" or not m.get("code")
            or any(re.search(r"^[=+@-]|[\r\n]|[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", m.get(champ) or "")
                   for champ in ("title", "org", "supplier", "city"))):
        raise ValueError("Marché non admissible.")
    # Seul le fonds versionné peut ventiler un marché. Aucune valeur
    # envoyée par le relais ne peut devenir le montant d’un lot.
    if "lotDecembre" in m:
        m = dict(m)
        lot = m.pop("lotDecembre")
        if (set(lot) != {"title","amount","amountKind","period","note"}
                or m["stage"] != "consultation" or not 0 < lot["amount"] < m["amount"]
                or not lot["amountKind"].startswith("Plafond provisoire")):
            raise ValueError("Ventilation invalide.")
        m.update(lot)
    titre = _texte(m["title"])
    if (re.search(r"\b(paques|14 juillet|ete|printemps|ramadan|fete des meres|semaine bleue)\b", titre)
            or re.search(r"\b(agents?|personnel|salaries?|enfants?|ecoliers?|etudiants?|elus?)\b",
                         _texte(m.get("audience")) + " " + titre)):
        raise ValueError("Saison ou public contradictoire.")
    pieces = [piece(url, m, public) for url in liens]
    if all(s["publisher"] == "Commande publique" for s in pieces):
        raise ValueError("Le seul renvoi à la déclaration initiale ne lève pas le doute.")
    sources = list(m["sources"])
    connues = {s["url"] for s in sources}
    sources += [s for s in pieces if s["url"] not in connues]
    resultat = dict(m, sources=sources,
                    note=((m.get("note") or "").strip() + " " + NOTE).strip())
    if not marche_senior(m) and all(s["publisher"].startswith("Commune de ") for s in pieces):
        resultat["note"] += (" Le rapprochement avec l’opération municipale ne permet pas "
                             "d’attribuer avec certitude ce lot aux seuls aînés.")
    if not marche_senior(m):
        resultat["audience"] = "Aînés ou retraités identifiés par rapprochement documentaire"
    if not marche_senior(resultat):
        raise ValueError("Objet ou lot incompatible.")
    return resultat


def doublon(m, autres):
    # Même notification redéclarée sous un autre identifiant, ou même avis.
    # Les lots différents doivent conserver leur identité propre.
    for x in autres:
        if x["id"] == m["id"]:
            return True
        if (x["code"], x["year"], x["stage"]) != (m["code"], m["year"], m["stage"]):
            continue
        if (x.get("date") == m.get("date") and x.get("amount") == m.get("amount")
                and _texte(x.get("supplier")) == _texte(m.get("supplier"))
                and _texte(x["title"]) == _texte(m["title"])):
            return True
    return False


def selection(lignes, decisions, publies, public=PUBLIC, limite=30):
    par_id = {m["id"]: m for m in lignes}
    if len(par_id) != len(lignes):
        raise ValueError("Fonds dupliqué.")
    comptes = Counter(identifiant(d) for d in decisions)
    deja = {m["id"] for m in publies}
    ajouts, retenus = [], []
    for decision in decisions:
        cle = decision["id"]
        if cle in deja or cle not in par_id or comptes[cle] != 1:
            continue
        try:
            m = completer(par_id[cle], decision, public)
        except ValueError:
            continue
        if doublon(m, publies) or doublon(m, retenus):
            continue
        ajouts.append(decision)
        retenus.append(m)
        if len(ajouts) == limite:
            break
    return ajouts


def appliquer(lignes, dossier=DOSSIER, public=PUBLIC, *, pistes=()):
    decisions = {}
    for fichier in sorted(dossier.glob("*.json")):
        d = charger(fichier)
        cle = identifiant(d)
        if fichier.name != cle + ".json" or cle in decisions or fichier.is_symlink():
            raise ValueError("Décision de marché incohérente.")
        decisions[cle] = d
    # Même un intitulé explicite de Noël reste invisible jusqu'à validation.
    # La décision lie l'identifiant au contenu exact par son empreinte.
    reunir(lignes, pistes)
    lignes = [*lignes, *(m for m in pistes if m["id"] in decisions)]
    if not decisions.keys() <= {m["id"] for m in lignes}:
        raise ValueError("Marché absent du fonds.")
    return [completer(m, decisions[m["id"]], public) if m["id"] in decisions else m for m in lignes]
