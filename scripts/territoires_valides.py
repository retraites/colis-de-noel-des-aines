"""Intégrer uniquement des constats territoriaux relus, sans données financières."""
from functools import lru_cache
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

if __package__:
    from . import depenses_validees as depenses
else:
    import depenses_validees as depenses

ROOT = Path(__file__).resolve().parents[1]
DOSSIER = ROOT / "data" / "territoires-valides"
PUBLIC = ROOT / "public" / "donnees"
CHAMPS = ("code", "annee", "etat", "organisme", "source", "page")
ANNEE = 2025
LIBELLES = {"indice": "Indice public daté", "annonce": "Distribution annoncée", "partielle": "Remise partielle attestée",
            "remise": "Remise documentée"}
NOTES = {
    "indice": "Une source publique datée mentionne les colis de Noël des aînés. La remise et la dépense restent à vérifier.",
    "annonce": "La distribution de Noël est annoncée. Cette pièce ne confirme pas la remise des colis.",
    "partielle": "Le document atteste la remise d’une partie des colis de Noël. Le bilan complet reste à établir.",
    "remise": "La pièce citée atteste la remise de colis alimentaires aux aînés pour Noël.",
}


def lire(fichier):
    return json.loads(fichier.read_bytes(), object_pairs_hook=depenses._objet)


@lru_cache(maxsize=4)
def communes(public):
    villes = {c[0]: c for c in lire(public / "communes.json")}
    millesimes = lire(public / "millesimes-communes.json")
    variations = lire(public / "variations-communes.json")
    for an in range(max(map(int, millesimes)) - 1, ANNEE - 1, -1):
        for code in variations[str(an)]["supprimer"]:
            del villes[code]
        for c in variations[str(an)]["inscrire"]:
            villes[c[0]] = c
    if len(villes) != millesimes[str(ANNEE)]["total"]:
        raise ValueError("Millésime communal incomplet.")
    return villes


def nom(d):
    phase = d["etat"] if d["etat"] in {"annonce", "indice"} else "remise"
    return f'{d["code"]}-{d["annee"]}-{phase}.json'


def lien(d):
    return d["source"] + (f'#page={d["page"]}' if d["page"] else "")


def _piece(url, page, code, public, organisme=None, indice=False):
    if (type(page) is not int or not isinstance(url, str) or len(url) > 2048
            or not re.fullmatch(r"https://[a-z0-9.-]+/[A-Za-z0-9_.%/-]+", url)):
        return False
    site = urlsplit(url)
    if site.hostname == "data.megalis.bretagne.bzh":
        return 1 <= page <= 9999 and depenses.megalis(url, code, ANNEE, organisme, public)
    if not site.hostname or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}",site.hostname):
        return False
    if site.hostname.split(".")[-1] in {"home", "lan", "local", "onion", "arpa", "internal", "invalid", "localhost", "test", "private", "intranet"}:
        return False
    commune = depenses._sites(public).get(site.hostname)
    if commune != code and (not indice or commune is not None):
        return False
    if url.lower().endswith(".pdf"):
        if not 1 <= page <= 9999:
            return False
    elif page != 0 or site.path == "/" or re.search(r"\.(?:zip|docx?|xlsx?|js|exe|png|jpe?g)$", url, re.I):
        return False
    if re.search(r"%(?![0-9a-fA-F]{2})|%(?:0.|1.|2[eEfF]|5[cC]|7[fF])", url):
        return False
    clair = unquote(site.path, errors="strict")
    if (any(s in ("", ".", "..") for s in clair.strip("/").split("/"))
            or re.search(r"[?#@\\%]|token|secret|signature|password|authorization|api[_-]?key|github_pat_|gh[pousr]_", clair, re.I)
            or re.search(r"(?<!\d)(?:0|33[._-]?)[1-9](?:[._-]?[0-9]{2}){4}(?!\d)", clair)):
        return False
    # Une page HTML doit être dédiée à cette opération. Les PDF sont relus
    # sur la page exacte, dont le numéro n'est jamais fourni en texte libre.
    if indice:
        # Le lecteur privé relit la pièce elle-même. Le journal public ne reçoit
        # que son adresse, jamais le texte fourni par le visiteur ou le modèle.
        if (site.hostname.endswith((".example", ".private")) and commune != code
                or site.hostname in {"bit.ly", "t.co", "tinyurl.com", "goo.gl", "is.gd"}
                or len(site.hostname) > 253 or re.search(r"[\x00-\x1f\x7f<>|]|[a-f0-9]{32}|/s/|sharepoint|sessionid|bearer", clair, re.I)):
            return False
        return bool(page or not re.search(r"\.[a-z0-9]{1,6}/?$", clair, re.I)
                    or re.search(r"\.(?:html?|php|aspx?)/?$", clair, re.I))
    return bool(page or re.search(r"colis|panier|coffret|noel|noël|fin-d-annee", clair, re.I))


def _organisme(fiche):
    texte = fiche.get("org", "").lower()
    if texte.startswith("organisme local à "):
        return "autre"
    centre = bool(re.search(r"\bccas\b|centre communal", texte))
    ville = bool(re.search(r"\b(?:ville|commune|mairie)\b", texte))
    if centre != ville:
        return "ccas" if centre else "commune"
    return None


def _fiches(campagnes, d):
    return [c for c in campagnes if (c.get("code"), c["year"]) == (d["code"], d["annee"])]


def _deja(c, d):
    return any(s["url"] == lien(d) and s.get("title") == LIBELLES[d["etat"]] + " · Noël 2025"
               for s in c["sources"])


def valider(d, campagnes, public=PUBLIC):
    """Contrôle partagé par le lecteur privé et l'éditeur de la branche principale."""
    if type(d) is not dict or set(d) != set(CHAMPS):
        raise ValueError("Champs du constat non conformes.")
    code, annee, etat, org, source, page = (d[k] for k in CHAMPS)
    if (not depenses._code_valide(code) or type(annee) is not int or annee != ANNEE
            or not isinstance(etat, str) or etat not in LIBELLES or org not in ("commune", "ccas", "autre")
            or code not in communes(Path(public)) or not _piece(source, page, code, Path(public), org, etat=="indice")):
        raise ValueError("Commune, année, état ou source non admissible.")
    fiches = _fiches(campagnes, d)
    if len(fiches) > 1:
        raise ValueError("Plusieurs campagnes possibles.")
    if fiches and not _deja(fiches[0], d):
        c = fiches[0]
        # Ne pas transformer le volume commandé ou annoncé en quantité remise.
        if (etat not in {"remise","partielle"} or c["stage"] not in {"annonce","indice"} or c.get("q") is not None
                or c.get("family") != "festif" or _organisme(c) != org
                or any(s["url"].partition("#")[0] == source for s in c["sources"])
                or "plusieurs saisons" in (c.get("note") or "")):
            raise ValueError("Campagne déjà couverte ou rapprochement ambigu.")
    return {k: d[k] for k in CHAMPS}


def _ajouter(campagnes, d, public, depts):
    code, ville, dept = communes(public)[d["code"]][:3]
    etat = d["etat"]
    stage = etat if etat in {"annonce","indice"} else "distribue"
    org = {"commune": "Ville de " + ville, "ccas": "CCAS de " + ville,
           "autre": "Organisme local à " + ville}[d["organisme"]]
    repere = f'Page {d["page"]}.' if d["page"] else "Publication municipale."
    editeur = org if depenses.MEGALIS.fullmatch(d["source"]) else "Ville de " + ville
    if etat == "indice":
        editeur = urlsplit(d["source"]).hostname
        repere = f'Page {d["page"]}.' if d["page"] else "Publication en ligne."
    source = dict(url=lien(d), title=LIBELLES[etat] + " · Noël 2025",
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
            fiche["note"] += " Lors de l’annonce initiale, le dossier indiquait « " + initiale + " »"
        if etat == "partielle":
            fiche["title"] += " · remise partielle"
        return
    titre = "Colis de Noël des aînés" + (" · remise partielle" if etat == "partielle" else "")
    campagnes.append(dict(city=ville, code=code, dept=dept, region=depts[dept][1],
                          year=ANNEE, org=org, title=titre, q=None, stage=stage, approx=False,
                          amount=None, amountKind="inconnu", tax=None, unit=None, unitKind="inconnu",
                          unitTax=None, eligibility=None, note=NOTES[etat], sources=[source],
                          id=f"{code.lower()}-{ANNEE}-colis-de-noel-des-aines", family="festif"))


def progression(avant, apres):
    return (avant["etat"] in {"annonce","indice"} and apres["etat"] in ("remise", "partielle")
            and avant["organisme"] == apres["organisme"] and avant["source"] != apres["source"])


def integrer(lignes, connus, campagnes, public=PUBLIC, departements=None):
    if departements is None:
        departements = lire(ROOT / "data" / "departements.json")
    courants = {d["code"]: d for d in connus}
    if len(courants) != len(connus):
        raise ValueError("Plusieurs constats pour le même Noël.")
    for d in sorted(lignes, key=nom):
        d = valider(d, campagnes, public)
        avant = courants.get(d["code"])
        if avant and not progression(avant, d):
            raise ValueError("Écrasement de constat interdit.")
        _ajouter(campagnes, d, Path(public), departements)
        courants[d["code"]] = d
    if len({c["id"] for c in campagnes}) != len(campagnes):
        raise ValueError("Identifiant de campagne répété.")
    campagnes.sort(key=lambda c: (-c["year"], c["city"], c["title"]))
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
