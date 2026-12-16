"""Rectifier une seule fois une dépense attestée, sur une nouvelle pièce municipale."""
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

if __package__:
    from . import depenses_validees as depenses
else:
    import depenses_validees as depenses

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public/donnees"
DOSSIER = ROOT / "data/rectifications-validees"
CHAMPS = ("fiche", "code", "annee", "empreinte", "centimes", "taxe", "source", "page")
TRACE = "Rectification de la dépense de Noël 2025"


def lire(chemin):
    return json.loads(chemin.read_bytes(), object_pairs_hook=depenses._objet)


def empreinte(fiche):
    return hashlib.sha256(json.dumps(fiche, ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def nom(d):
    identifiant = d.get("fiche") if type(d) is dict else None
    if not isinstance(identifiant, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", identifiant):
        raise ValueError("Identifiant de campagne invalide.")
    return identifiant + ".json"


def document(source):
    url = urlsplit(source)
    return (url.hostname or "").lower().removeprefix("www."), unquote(url.path).casefold()


def _existe(dossier, fichier):
    chemin = dossier / fichier
    return dossier.is_symlink() or chemin.is_symlink() or chemin.exists()


def valider(d, campagnes, public=PUBLIC, *, paiements=None, dossier=DOSSIER, depots=depenses.DOSSIER):
    """Vérifier la fiche avant correction. Le lecteur privé a déjà contrôlé le PDF."""
    if type(d) is not dict or set(d) != set(CHAMPS):
        raise ValueError("Champs de rectification inattendus.")
    fichier = nom(d)
    ident, code, annee, h, centimes, taxe, source, page = (d[k] for k in CHAMPS)
    if (not depenses._code_valide(code) or type(annee) is not int or annee != 2025
            or not ident.startswith(code.lower() + "-2025-")
            or not isinstance(h, str) or not re.fullmatch("[a-f0-9]{64}", h)
            or type(centimes) is not int or not 1 <= centimes <= 999_999_999_999
            or taxe not in (None, "HT", "TTC") or type(page) is not int or not 1 <= page <= 150
            or not isinstance(source, str) or not source.lower().endswith(".pdf")):
        raise ValueError("Rectification incomplète ou ambiguë.")
    if _existe(depots, fichier) or (dossier is not None and _existe(dossier, fichier)):
        raise ValueError("Dépense déjà validée ou rectifiée.")
    cibles = [c for c in campagnes if c.get("code") == code and c.get("year") == annee]
    if len(cibles) != 1 or cibles[0]["id"] != ident or sum(c["id"] == ident for c in campagnes) != 1:
        raise ValueError("Campagne absente ou ambiguë.")
    c = cibles[0]
    ancien = c.get("amount")
    if (empreinte(c) != h or c.get("amountKind") != "depense" or c.get("tax") != taxe
            or type(ancien) not in (int, float) or not ancien > 0 or not c.get("sources")
            or Decimal(str(ancien)) * 100 == centimes or Decimal(str(ancien)) * 100 % 1
            or "plusieurs saisons" in (c.get("note") or "").lower()
            or any(o.get("label") == "Colis de décembre" for o in c.get("observations") or [])
            or any(s.get("title") == TRACE for s in c["sources"])):
        raise ValueError("Dépense initiale incompatible ou inchangée.")
    if paiements is None:
        paiements = lire(Path(public) / "paiements.json")
    if any((p["code"], p["annee"]) == (code, annee) for p in paiements):
        raise ValueError("Un paiement existe déjà pour ce Noël.")
    # Une liste de campagnes vide oblige valider_source à contrôler l'annuaire
    # et le nom du PDF, même si ce lien figure déjà dans une autre fiche.
    if depenses.valider_source(source, code, [], public, page) != source:
        raise ValueError("Justificatif municipal non conforme.")
    cle = document(source)
    if (any(document(s["url"]) == cle for f in campagnes for s in f["sources"])
            or any(document(p["source"]) == cle for p in paiements)):
        raise ValueError("Cette pièce est déjà utilisée.")
    return {k: d[k] for k in CHAMPS}


def _euros(valeur):
    return f"{valeur:,.2f}".replace(",", " ").replace(".", ",") + " €"


def integrer(lignes, campagnes, public=PUBLIC, *, paiements=None, depots=depenses.DOSSIER):
    # Les fichiers sont déjà enregistrés. Leur nom et leur unicité sont
    # vérifiés par appliquer ou par l'inspection des seuls ajouts Git.
    controles = [valider(d, campagnes, public, paiements=paiements, depots=depots, dossier=None)
                 for d in lignes]
    if (len({d["fiche"] for d in controles}) != len(controles)
            or len({document(d["source"]) for d in controles}) != len(controles)):
        raise ValueError("Fiche ou pièce de rectification en double.")
    par_id = {c["id"]: c for c in campagnes}
    for d in controles:
        c = par_id[d["fiche"]]
        ancien, nouveau = c["amount"], d["centimes"] / 100
        indice = len(c["sources"])
        c["sources"].append(dict(url=d["source"] + f'#page={d["page"]}', title=TRACE,
                                 publisher=None, date=None, locator=f'Page {d["page"]}. Total rectifié.'))
        precision = f"Le total payé passe de {_euros(ancien)} à {_euros(nouveau)}."
        c["observations"] = [*(c.get("observations") or []),
                             dict(label=TRACE, value=precision, sourceIndex=indice)]
        note = c.get("note")
        c["note"] = "Dépense rectifiée. " + precision + (f" Note initiale conservée « {note} »" if note else "")
        c["amount"] = nouveau


def appliquer(campagnes, paiements, dossier=DOSSIER, public=PUBLIC, depots=depenses.DOSSIER):
    if dossier.is_symlink():
        raise ValueError("Dossier de rectifications non conforme.")
    lignes = []
    for chemin in sorted(dossier.glob("*.json")):
        if chemin.is_symlink() or not chemin.is_file():
            raise ValueError("Fichier de rectification non conforme.")
        d = lire(chemin)
        if chemin.name != nom(d):
            raise ValueError("Nom de rectification incohérent.")
        lignes.append(d)
    if lignes:
        integrer(lignes, campagnes, public, paiements=paiements, depots=depots)
