"""Ajouter, après relecture, une dépense attestée à une campagne publiée.

Entrée standard uniquement. Sans --appliquer, aucune écriture. Le programme
ne consulte pas le réseau et ne déduit jamais une dépense d'un prix unitaire.
La vérification du contenu de la pièce précède l'appel de ce programme.
"""
import json
import re
import sys
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public" / "donnees"
DOSSIER = ROOT / "data" / "depenses-validees"
CHAMPS = ("code", "annee", "fiche", "centimes", "taxe", "source", "page")
LIMITE = 8192
MEGALIS = re.compile(r"https://data\.megalis\.bretagne\.bzh/OpenData/([0-9]{9})/Deliberation/"
                     r"(2025|2026)/[1-9][0-9]{0,9}/[a-f0-9]{64}\.pdf")
JEU_MEGALIS = "https://www.data.gouv.fr/datasets/60645c94e2bfd21cdc16c0be"
ACTE = re.compile(r"https://data\.megalis\.bretagne\.bzh/OpenData/([0-9]{9})/Deliberation/"
                  r"(20[0-9]{2})/[1-9][0-9]{0,9}/[a-f0-9]{64}\.pdf")
# Même motif que le relais des constats.
TELEPHONE = re.compile(r"(?:^|[^0-9])(?:\+33\s?(?:\(0\))?|0)[1-9](?:[ .-]?[0-9]{2}){4}(?![0-9])")


class Refus(ValueError):
    """Les messages ne reprennent aucune valeur reçue."""


def _objet(paires):
    objet = dict(paires)
    if len(objet) != len(paires):
        raise Refus("Clé JSON répétée.")
    return objet


def lire_json(flux):
    brut = flux.read(LIMITE + 1)
    if len(brut) > LIMITE:
        raise Refus("Entrée trop longue.")
    try:
        return json.loads(brut.decode("utf-8"), object_pairs_hook=_objet)
    except (ValueError, RecursionError):
        raise Refus("JSON UTF-8 invalide ou ambigu.") from None


def lire_catalogue(public=PUBLIC):
    return json.loads((Path(public) / "campagnes.json").read_text(encoding="utf-8"))


def _code_valide(code):
    return isinstance(code, str) and re.fullmatch(r"(?:[0-9]{2}|2[AB])[0-9]{3}", code)


def _disponible(fiche):
    # La sélection de Noël masque les totaux qui incluent d'autres saisons.
    # Ces dossiers nécessitent une révision de leur périmètre et de leur note.
    return (fiche.get("amount") is None and fiche.get("amountKind") in (None, "inconnu")
            and fiche.get("tax") is None and "plusieurs saisons" not in (fiche.get("note") or "")
            and not any(o.get("label") == "Colis de décembre" for o in fiche.get("observations") or []))


def candidats(code, annee, campagnes):
    if not _code_valide(code) or type(annee) is not int or not 1000 <= annee <= 9999:
        raise Refus("Commune ou année invalide.")
    return [c for c in campagnes if c.get("code") == code and c.get("year") == annee and _disponible(c)]


# Liste fermée pour un PDF encore inédit. Ne pas accepter de noms de personnes,
# de texte arbitraire, de paramètres de téléchargement ni de segments encodés.
PIECES = frozenset("""
acte actes annexe annexes budget budgets bp bs ca ccas cfu cm comite commande
commandes compte comptes conseil deliberation deliberations delib delibs
depense depenses facture factures finances financier grand mandat mandats
marche marches proces pv rapport releve seance seances vote
""".split())
MOTS = PIECES | frozenset("""
a achat achats action actions administratif administratifs affaires aine aines
alimentation annee annuel annuelle archives au aux bon bons bulletin caisse
centre colis communal communale communaux commune comptable comptabilite content
cr d dans de decembre decision decisions default des document documents docs du
et exercice exercices fichier fichiers files fin fonctionnement gourmand
gourmands journal la le les liste livre mairie municipal municipale municipales
municipaux noel novembre octobre page panier paniers pdf pour primitif public
publication publications publics rendu retraite retraites senior seniors site
sites social sociale sociaux synthese tableau unique upload uploads verbal ville wp
janvier fevrier mars avril mai juin juillet aout septembre
""".split())


def _chemin_officiel(chemin):
    if not chemin.lower().endswith(".pdf") or len(chemin) > 250:
        return False
    if re.search(r"(?:^|[^0-9])(?:0|33[._-]?)[1-9](?:[._-]?[0-9]{2}){4}(?![0-9])", chemin):
        return False
    mots = re.split(r"[/_.-]", chemin[1:-4].lower())
    return (len(mots) <= 24 and not PIECES.isdisjoint(mots)
            and all(mot in MOTS or re.fullmatch(r"[0-9]{1,4}", mot) for mot in mots))


@lru_cache(maxsize=4)
def _sites(public):
    # La seconde URL de l'annuaire est celle de Service-Public. Un hébergeur
    # mutualisé ne suffit pas à attribuer un fichier à une commune précise.
    communes = {}
    for chemin in sorted((public / "sites-mairies").glob("*.json")):
        annuaire = json.loads(chemin.read_text(encoding="utf-8"))
        for code, adresses in annuaire.items():
            if not adresses or not adresses[0]:
                continue
            site = urlsplit(adresses[0])
            if (site.scheme not in ("http", "https") or not site.hostname
                    or site.hostname != site.netloc.lower()
                    or site.hostname.endswith(("service-public.gouv.fr", "service-public.fr"))):
                continue
            communes.setdefault(site.hostname, set()).add(code)
    return {hote: next(iter(codes)) for hote, codes in communes.items() if len(codes) == 1}


def organisme(fiche):
    texte = (fiche.get("org") or "").lower()
    centre = bool(re.search(r"\bccas\b|centre communal", texte))
    ville = bool(re.search(r"\b(?:ville|commune|mairie)\b", texte))
    if centre != ville:
        return "ccas" if centre else "commune"
    return None


def megalis(source, code, annee, organisme, public=PUBLIC):
    """Admissibilité documentaire seule. La page et ses affirmations restent à vérifier."""
    m = MEGALIS.fullmatch(source) if isinstance(source, str) else None
    if (not m or not _code_valide(code) or type(annee) is not int or annee != 2025
            or organisme not in ("commune", "ccas") or code[:2] not in ("22", "29", "35", "56")):
        return False
    chemin = Path(public) / "pistes-scdl-2025.json"
    if not chemin.is_file() or chemin.is_symlink():
        return False
    doc = json.loads(chemin.read_bytes(), object_pairs_hook=_objet)
    if doc.get("annee") != 2025 or doc.get("version") != 1:
        return False
    pistes = [p for p in doc["pistes"] if p.get("url") == source]
    archive = not pistes
    if archive:
        pistes = [p for p in doc.get("archivesValidees", []) if p.get("url") == source]
    if len(pistes) != 1:
        return False
    p = pistes[0]
    indices = p.get("indices")
    if (p.get("code") != code or p.get("annee") != annee or p.get("organisme") != organisme
            or p.get("source") != JEU_MEGALIS or not isinstance(indices, list) or not indices
            or "perimetreMixte" in indices or m[2] == "2026" and "anneeExplicite" not in indices
            or not re.fullmatch(m[2] + r"-[0-9]{2}-[0-9]{2}", p.get("date", ""))):
        return False
    if sum(sum(map(int, str(int(c) * (1 + i % 2)))) for i, c in enumerate(m[1])) % 10:
        return False
    if archive and p.get("siren") != m[1]:
        return False
    if organisme == "commune":
        # Codification des SIREN municipaux historiques des quatre départements.
        return m[1].startswith("21" + code[:2] + "0" + code[2:])
    # Un compte annuel peut disparaître du dernier export. Le rattachement
    # antérieur d'une pièce déjà validée reste alors reproductible.
    if any((v.get("url"), v.get("code"), v.get("organisme"), v.get("siren")) ==
           (source, code, organisme, m[1]) for v in doc.get("archivesValidees", [])):
        return True
    centres = Path(public) / "contexte-ccas-2025.json"
    if not centres.is_file() or centres.is_symlink():
        return False
    comptes = json.loads(centres.read_bytes(), object_pairs_hook=_objet)
    return (comptes.get("annee") == 2025 and
            [c["siren"] for c in comptes["communes"] if c.get("code") == code] == [m[1]])


def organisme_acte(source):
    """Émetteur d'un acte publié, d'après son SIREN : 26 pour un CCAS, sinon la commune."""
    m = ACTE.fullmatch(source) if isinstance(source, str) else None
    return None if not m else "ccas" if m[1].startswith("26") else "commune"


def acte(source, code, annee, organisme, public=PUBLIC):
    """Délibération relevée par le registre, pour tous les Noëls.

    Elle peut étayer une campagne après lecture. Elle n'est jamais admise
    comme justificatif de paiement.
    """
    emetteur = organisme_acte(source)
    if emetteur is None or emetteur != organisme or not _code_valide(code) or type(annee) is not int:
        return False
    # Hors 2025 et 2026, le relais prend certaines empreintes pour un numéro
    # de téléphone. Une seule adresse refusée bloquerait tout le lot.
    if not re.search(r"/Deliberation/202[56]/", source) and TELEPHONE.search(source):
        return False
    chemin = Path(public).parents[1] / "data" / "actes-a-lire.json"
    if not chemin.is_file() or chemin.is_symlink():
        return False
    return any(a.get("url") == source and a.get("code") == code and a.get("year") == annee
               for a in json.loads(chemin.read_bytes(), object_pairs_hook=_objet))


def valider_source(source, code, campagnes, public=PUBLIC, page=None, *, annee=None, organisme=None):
    """Retourner l'URL documentaire sans son éventuel repère #page=N."""
    if not _code_valide(code) or not isinstance(source, str) or len(source) > 2048:
        raise Refus("Source ou code invalide.")
    if page is not None and (type(page) is not int or not 1 <= page <= 99999):
        raise Refus("Numéro de page invalide.")
    base, separateur, ancre = source.partition("#")
    if separateur and (not re.fullmatch(r"page=[1-9][0-9]{0,4}", ancre)
                       or (page is not None and ancre != f"page={page}")):
        raise Refus("Repère de page invalide ou contradictoire.")
    adresse = re.fullmatch(r"https://([a-z0-9.-]+)(/[A-Za-z0-9._~%/-]+)", base)
    if not adresse:
        raise Refus("Adresse HTTPS non admissible.")
    hote, chemin = adresse.groups()
    if hote == "data.megalis.bretagne.bzh":
        if page is not None and page <= 9999 and megalis(base, code, annee, organisme, public):
            return base
        raise Refus("Délibération non rattachée à cette campagne.")
    if (len(hote) > 253 or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", hote)
            or hote.rsplit(".", 1)[-1] in {"localhost", "local", "internal", "onion", "lan", "home", "invalid", "arpa", "intranet"}
            or re.search(r"%(?![0-9A-Fa-f]{2})|%(?:0.|1.|2[eEfF]|5[cC]|7[fF])", chemin)
            or any(t in ("", ".", "..") for t in chemin.split("/")[1:])):
        raise Refus("Adresse non admissible.")
    for fiche in campagnes:
        if fiche.get("code") == code:
            for piece in fiche.get("sources", []):
                connue = piece["url"].partition("#")[0]
                if connue == base:
                    return connue
    if _chemin_officiel(chemin) and _sites(Path(public)).get(hote) == code:
        return base
    raise Refus("Document absent des sources de cette commune et des PDF municipaux admissibles.")


def valider(depense, campagnes, public=PUBLIC):
    if not isinstance(depense, dict) or set(depense) != set(CHAMPS):
        raise Refus("Sept champs publics strictement requis.")
    code, annee, identifiant, centimes, taxe, source, page = (depense[k] for k in CHAMPS)
    if (not isinstance(identifiant, str)
            or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", identifiant)):
        raise Refus("Identifiant de fiche invalide.")
    if type(centimes) is not int or not 1 <= centimes <= 999_999_999_999:
        raise Refus("Montant en centimes invalide.")
    if taxe not in ("HT", "TTC", None) or type(page) is not int:
        raise Refus("Fiscalité ou page invalide.")
    correspondances = [c for c in campagnes if c["id"] == identifiant]
    if len(correspondances) != 1 or not candidats(code, annee, correspondances):
        raise Refus("Fiche absente, ambiguë, incompatible ou déjà chiffrée.")
    lien = valider_source(source, code, campagnes, public, page, annee=annee,
                          organisme=organisme(correspondances[0]))
    return dict(code=code, annee=annee, fiche=identifiant, centimes=centimes,
                taxe=taxe, source=lien, page=page)


def enregistrer(depense, campagnes, public=PUBLIC, dossier=DOSSIER, *, appliquer=False):
    valide = valider(depense, campagnes, public)
    dossier = Path(dossier)
    chemin = dossier / (valide["fiche"] + ".json")
    if dossier.is_symlink() or chemin.is_symlink() or chemin.exists():
        raise Refus("Ajout existant ou chemin non admissible.")
    if appliquer:
        dossier.mkdir(exist_ok=True)
        try:
            with chemin.open("x", encoding="utf-8", newline="\n") as fichier:
                fichier.write(json.dumps(valide, ensure_ascii=False, indent=2) + "\n")
        except FileExistsError:
            raise Refus("Ajout déjà présent.") from None
    return valide


def _completer(campagne, depense):
    annee, page = depense["annee"], depense["page"]
    url = depense["source"] + f"#page={page}"
    sources = campagne["sources"]
    indice = next((i for i, s in enumerate(sources) if s["url"] == url), None)
    if indice is None:
        campagne["sources"] = [*sources, dict(url=url, title=f"Dépense des colis de Noël · {annee}",
                                              publisher=None, date=None, locator=f"Page {page}, dépense constatée.")]
    else:
        campagne["observations"] = [*(campagne.get("observations") or []), dict(
            label="Justificatif de la dépense", value=f"Colis de Noël {annee}, page {page}.",
            sourceIndex=indice)]
    campagne.update(amount=depense["centimes"] / 100, amountKind="depense", tax=depense["taxe"])


def integrer(campagnes, dossier=DOSSIER, public=PUBLIC):
    """Valider tous les ajouts sur le catalogue d'origine avant de le compléter."""
    dossier = Path(dossier)
    if dossier.is_symlink():
        raise Refus("Dossier non admissible.")
    ajouts = []
    for chemin in sorted(dossier.glob("*.json")):
        if chemin.is_symlink() or not chemin.is_file():
            raise Refus("Chemin non admissible.")
        with chemin.open("rb") as flux:
            objet = lire_json(flux)
        depense = valider(objet, campagnes, public)
        if chemin.name != depense["fiche"] + ".json" or objet != depense:
            raise Refus("Nom de fichier ou données non canoniques.")
        ajouts.append(depense)
    if ajouts:
        index = {c["id"]: c for c in campagnes}
        for depense in ajouts:
            _completer(index[depense["fiche"]], depense)
    return len(ajouts)


def main():
    if sys.argv[1:] not in ([], ["--appliquer"]):
        print("Usage : depenses_validees.py [--appliquer] < depense.json", file=sys.stderr)
        return 2
    appliquer = len(sys.argv) > 1
    try:
        demande = lire_json(sys.stdin.buffer)
        enregistrer(demande, lire_catalogue(), appliquer=appliquer)
    except Refus as erreur:
        print(str(erreur), file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError):
        print("Catalogue ou annuaire indisponible.", file=sys.stderr)
        return 1
    print("Ajout enregistré. Régénérer le catalogue." if appliquer else "Validation réussie, aucune écriture.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
