"""Sélection des marchés de paniers dont les aînés font partie des destinataires."""
import re

from .boamp import norme
from .lexique import HORS_SUJET, PANIER, mention_senior


def _texte(valeur):
    """Corriger les espaces perdus et les graphies des avis BOAMP et DECP."""
    texte = norme(valeur)
    texte = re.sub(r"\b(\d+)ans\b", r"\1 ans", texte)
    texte = re.sub(r"\bauxseniors\b", "aux seniors", texte)
    texte = re.sub(r"\bageesde\b", "agees de", texte)
    # « sénios » à Elbeuf, accent illisible à Villeneuve-le-Roi.
    return re.sub(r"\b(?:senios|s niors)\b", "seniors", texte)


def _public_age(texte):
    return mention_senior(texte) or bool(re.search(r"\bage vermeil\b", texte))


def marche_senior(marche: dict) -> bool:
    """Retenir aussi les marchés mixtes, mais vérifier le destinataire du lot."""
    objet = marche.get("title") or ""
    titre = _texte(objet)
    if not PANIER.search(titre) or HORS_SUJET.search(titre):
        return False

    # Les DECP accolent parfois le titre commun à l'objet précis du lot.
    # À Douai, seuls les lots du troisième âge sont retenus, pas les lots RSA.
    lots = re.split(r"\blot\s*(?:n[°o]?\s*)?\d+\b\s*[:.–—-]?\s*", objet, flags=re.I)
    if len(lots) > 1:
        lot = _texte(re.split(r"\s+[-–—]\s+", lots[-1])[0])
    else:
        lot = _texte(re.split(r"\s+[-–—]\s+", objet)[-1])
    if not _public_age(lot) and re.search(
        r"\b(?:rsa|r s a|agents?|personnel|enfants?|ecoliers?|etudiants?|familles?|elus?|"
        r"personnes (?:en difficultes?|isolees|handicapees)|demunis?|sans domicile)\b", lot
    ):
        return False

    # Repas servis à table et cadeaux exclusivement non alimentaires.
    if re.search(r"\b(?:non alimentaires?|necessaires? de toilette|colis d hygiene)\b", titre):
        return False
    if lot.startswith("repas ") and not PANIER.search(lot):
        return False

    if _public_age(titre) or _public_age(_texte(marche.get("audience"))):
        return True
    # Certains avis ne nomment le public que dans l'extrait du cahier des charges.
    extrait = _texte(marche.get("note")).partition("extrait de la rubrique quantites")[2]
    return bool(PANIER.search(extrait) and _public_age(extrait))
