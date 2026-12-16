"""Rattacher un total payé à un Noël, sans jamais l'imputer à chaque lot."""
from datetime import date
import json
from pathlib import Path
import re

if __package__:
    from . import depenses_validees as depenses
else:
    import depenses_validees as depenses

ROOT = Path(__file__).resolve().parents[1]
DOSSIER = ROOT / "data" / "paiements-valides"
PUBLIC = ROOT / "public" / "donnees"
CHAMPS = ("code", "annee", "centimes", "taxe", "source", "page", "marches", "payeur")


def cle(d):
    return d["code"], d["annee"]


def nom(d):
    return f'{d["code"]}-{d["annee"]}.json'


def lire(chemin):
    return json.loads(chemin.read_bytes(), object_pairs_hook=depenses._objet)


def couvre(marche, annee):
    debut = marche["year"]
    if debut == annee:
        return True
    if annee < debut:
        return False
    # Une durée ferme peut couvrir un autre Noël. Ne jamais supposer qu'une
    # reconduction optionnelle a eu lieu, ni diviser un montant pluriannuel.
    periode = marche.get("period") or ""
    if fin := re.fullmatch(r"Jusqu[’']au 31 décembre ([0-9]{4})", periode):
        return annee <= int(fin[1])
    mois = re.fullmatch(r"([0-9]{1,3}) mois", periode)
    if not mois or not marche.get("date"):
        return False
    origine = date.fromisoformat(marche["date"])
    return 0 <= (annee - origine.year) * 12 + 12 - origine.month <= int(mois[1])


def fiches(d, campagnes):
    return [c for c in campagnes if (c.get("code"), c.get("year")) == cle(d)]


def valider(d, marches, campagnes, public=PUBLIC):
    """Le contrôle documentaire privé précède ce contrôle du registre public."""
    if type(d) is not dict or set(d) != set(CHAMPS):
        raise ValueError("Champs du paiement non conformes.")
    code, annee, montant, taxe, source, page, ids, payeur = (d[k] for k in CHAMPS)
    if (not depenses._code_valide(code) or type(annee) is not int or not 2004 <= annee <= min(2099, date.today().year)
            or type(montant) is not int or not 1 <= montant <= 999_999_999_999
            or taxe not in ("HT", "TTC", None) or payeur not in ("commune", "ccas")
            or type(page) is not int or not 1 <= page <= 9999
            or type(ids) is not list or len(ids) > 40
            or not all(isinstance(k, str) and len(k) <= 250 and re.fullmatch(r"(?:decp|boamp)-[A-Za-z0-9_-]+", k) for k in ids)
            or sorted(set(ids)) != ids):
        raise ValueError("Paiement incomplet ou ambigu.")
    candidates = fiches(d, campagnes)
    if ids:
        index = {m["id"]: m for m in marches}
        if any(k not in index or index[k].get("code") != code or not couvre(index[k], annee) for k in ids):
            raise ValueError("Marché absent ou hors du périmètre de la campagne.")
    elif not candidates:
        raise ValueError("Paiement sans marché ni campagne publiée pour ce Noël.")
    if any(c.get("amountKind") == "depense" for c in candidates):
        raise ValueError("Une dépense existe déjà pour ce Noël.")
    if (not isinstance(source, str) or not source.lower().endswith(".pdf")
            or depenses.valider_source(source, code, campagnes, public, page,
                                       annee=annee, organisme=payeur) != source):
        raise ValueError("Justificatif non admissible.")
    return {k: d[k] for k in CHAMPS}


def completer(d, campagnes):
    # Le dossier communal porte le total même en l'absence de fiche ou
    # en présence d'un budget. Ne compléter qu'une remise sans ambiguïté.
    candidates = fiches(d, campagnes)
    if len(candidates) != 1 or not depenses._disponible(candidates[0]):
        return
    fiche = candidates[0]
    org = (fiche.get("org") or "").lower()
    ccas = bool(re.search(r"\bccas\b|centre communal", org))
    ville = bool(re.search(r"\b(?:commune|mairie|ville)\b", org))
    if (ccas if d["payeur"] == "ccas" else ville) and ccas != ville:
        depenses._completer(fiche, d)


def integrer(lignes, marches, campagnes, public=PUBLIC):
    paiements = [valider(d, marches, campagnes, public) for d in lignes]
    if (len(set(map(cle, paiements))) != len(paiements)
            or len({(d["source"], d["page"]) for d in paiements}) != len(paiements)):
        raise ValueError("Campagne ou pièce en double.")
    for d in paiements:
        completer(d, campagnes)
    return sorted(paiements, key=cle)


def appliquer(campagnes, marches, dossier=DOSSIER, public=PUBLIC):
    if dossier.is_symlink():
        raise ValueError("Répertoire de paiements non conforme.")
    lignes = []
    for chemin in sorted(dossier.glob("*.json")):
        if chemin.is_symlink() or not chemin.is_file():
            raise ValueError("Fichier de paiement non conforme.")
        d = lire(chemin)
        if chemin.name != nom(d):
            raise ValueError("Nom du paiement incohérent.")
        lignes.append(d)
    return integrer(lignes, marches, campagnes, public)
