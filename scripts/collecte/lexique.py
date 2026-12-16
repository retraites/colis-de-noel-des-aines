"""Vocabulaire de repérage partagé avec la recherche dans le registre."""
import json
from pathlib import Path
import re

LEXIQUE = json.loads((Path(__file__).resolve().parents[2] / "data/lexique-seniors.json").read_text(encoding="utf-8"))
PANIER = re.compile(LEXIQUE["panier"])
PUBLIC_AGE = re.compile(LEXIQUE["public"])
AGE = re.compile(LEXIQUE["age"])
LIMITE_HAUTE = re.compile(LEXIQUE["ageExclu"])
HORS_SUJET = re.compile(LEXIQUE["horsSujet"])
HORS_SUJET_SENIOR = re.compile(LEXIQUE["horsSujetSenior"])
NOMBRE_AVANT_COLIS = re.compile(LEXIQUE["nombreAvantColis"])
CONTEXTE_MAIRIE = re.compile(LEXIQUE["contexteMairies"])
TERMES_MAIRIES = LEXIQUE["termesMairies"]


def mention_senior(texte):
    return bool(PUBLIC_AGE.search(texte) or AGE.search(LIMITE_HAUTE.sub("", texte)))


def piste_municipale(texte):
    return bool(PANIER.search(texte) and not HORS_SUJET.search(texte)
                and (mention_senior(texte) or CONTEXTE_MAIRIE.search(texte)))


def piste_senior(texte):
    return bool(PANIER.search(texte) and mention_senior(texte)
                and not HORS_SUJET.search(texte) and not HORS_SUJET_SENIOR.search(texte))
