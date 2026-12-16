#!/usr/bin/env python3
"""Repérer des annonces de colis aux aînés dans l’agrégat public OpenAgenda.

Exemple depuis la racine du site :
  python scripts/collecter-openagenda.py --annuaire public/donnees/communes.json --sortie data/openagenda.json
Les fichiers COG annuels compactés variations-communes.json et millesimes-communes.json
sont lus à côté de l’annuaire. Python 3.10+ avec bibliothèque standard suffit.
"""

import argparse
import concurrent.futures
import datetime as dt
import html
import json
from pathlib import Path
import re
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

SOURCE = (
    "https://public.opendatasoft.com/explore/dataset/evenements-publics-openagenda/"
)
API = "https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records"
LICENCE = "https://doc.openagenda.com/fr/article/des-agendas-en-donnees-ouvertes-opendata-1kv0rno/"
CHAMPS = (
    "uid,canonicalurl,title_fr,description_fr,longdescription_fr,firstdate_begin,lastdate_end,"
    "location_insee,location_city,originagenda_title,originagenda_uid,updatedat,status"
)
ANGLES = {
    "titres": "(title_fr like 'colis' or title_fr like 'panier' or title_fr like 'coffret')",
    "texte": (
        "(search('colis') or search('panier') or search('coffret')) and "
        "(search('seniors') or search('aînés') or search('CCAS') or search('retraités') or search('personnes âgées'))"
    ),
}
PARIS = ZoneInfo("Europe/Paris")


def nettoyer(valeur):
    s = html.unescape(re.sub(r"<[^>]+>", " ", valeur or ""))
    return " ".join(s.split())


def normaliser(valeur):
    s = unicodedata.normalize("NFKD", nettoyer(valeur)).casefold().replace("œ", "oe")
    return re.sub(
        r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c))
    ).strip()


def lire_json(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def annuaires(chemin):
    communes = {c[0]: c[1] for c in lire_json(chemin)}
    variations = lire_json(chemin.with_name("variations-communes.json"))
    dernier = max(map(int, lire_json(chemin.with_name("millesimes-communes.json"))))
    # Mémoriser seulement les différences. La majorité des communes n’a pas changé.
    corrections = {dernier: {}}
    for annee in range(dernier - 1, min(map(int, variations)) - 1, -1):
        precedent = corrections[annee + 1].copy()
        for code in variations[str(annee)]["supprimer"]:
            precedent[code] = None
        for code, nom, _ in variations[str(annee)]["inscrire"]:
            precedent[code] = nom
        corrections[annee] = precedent
    return communes, corrections


def charger(url):
    for tentative in range(4):
        try:
            req = Request(
                url,
                headers={
                    "Accept": "application/json",
                    "User-Agent": "PanierPublic/1.0",
                },
            )
            with urlopen(req, timeout=60) as reponse:
                return json.load(reponse)
        except (HTTPError, URLError, TimeoutError) as e:
            if isinstance(e, HTTPError) and e.code not in (
                408,
                429,
                500,
                502,
                503,
                504,
            ):
                raise
            if tentative == 3:
                raise
            time.sleep(2**tentative)


def lot(param):
    angle, debut, fin = param
    where = (
        f"location_countrycode='FR' and firstdate_begin >= date'{debut}-01-01' "
        f"and firstdate_begin < date'{fin + 1}-01-01' and ({ANGLES[angle]})"
    )
    params = {"where": where, "select": CHAMPS, "order_by": "uid", "limit": 100}
    lignes = []
    total = None
    while total is None or len(lignes) < total:
        adresse = API + "?" + urlencode({**params, "offset": len(lignes)})
        reponse = charger(adresse)
        total_page = reponse["total_count"]
        if total is not None and total != total_page:
            raise RuntimeError(
                "Le flux a changé pendant la pagination. Relancer la collecte."
            )
        total = total_page
        if total > 10000:
            if debut == fin:
                raise RuntimeError(
                    f"Plus de 10 000 résultats pour {angle}, {debut}. Fractionner la période."
                )
            milieu = (debut + fin) // 2
            return lot((angle, debut, milieu)) + lot((angle, milieu + 1, fin))
        page = reponse["results"]
        if not page and len(lignes) < total:
            raise RuntimeError("Page de résultats incomplète.")
        lignes.extend(page)
    meta = {
        "angle": angle,
        "debut": debut,
        "fin": fin,
        "lignesLues": len(lignes),
        "url": API + "?" + urlencode(params),
    }
    return [(meta, lignes)]


PANIER = re.compile(r"\b(?:colis|paniers?|coffrets?)\b")
SENIOR = re.compile(
    r"\b(?:seniors?|aines?|anciens|retraites?|personnes agees|(?:de |des |plus de |a partir de )?(?:[6-9][0-9]) ans)\b"
)
FETES = re.compile(
    r"\b(?:noel|fetes|festifs?|fin d annee|gourmand\w*|gastronom\w*|garnis?|alimentair\w*)\b"
)
ALIMENTAIRE = re.compile(
    r"\b(?:gourmand\w*|gastronom\w*|garnis?|alimentair\w*|denrees|chocolats?|epicerie|produits (?:du terroir|locaux))\b"
)
ACTION = re.compile(
    r"\b(?:distribu\w*|offr\w*|offert\w*|offrir\w*|retrait\w*|retir\w*|remis\w*|remet\w*|rece\w*|recup\w*|inscri\w*|benefici\w*|reserv\w*|cherch\w*|destin\w*)\b"
)
INSTITUTION = re.compile(
    r"\b(?:ccas|cias|centre communal|centre intercommunal|maire|mairie|municip\w*|(?:la ville|ville de|ville d|commune de|departement de))\b"
)
# Ces catégories renvoient à des ventes, concours et collectes de dons.
EXCLUS = re.compile(
    r"\b(?:tombola|loto|tirage au sort|paniers? (?:a |de )gagner|concours pour gagner|ventes? de (?:colis|paniers)|paniers? suspendus|collecte (?:de |des |pour les )colis)\b"
)


DISTRIBUTION = re.compile(
    r"\b(?:distribution|remise|retrait|retraits) (?:\w+ ){0,3}(?:colis|paniers?|coffrets?)\b|\b(?:colis|paniers?|coffrets?) (?:\w+ ){0,6}(?:distribu\w*|remis|a retirer|seront offerts)\b"
)


def jour(valeur):
    return (
        dt.datetime.fromisoformat(valeur.replace("Z", "+00:00"))
        .astimezone(PARIS)
        .date()
        .isoformat()
    )


def qualifier(r, communes, corrections, limite):
    titre = nettoyer(r.get("title_fr"))
    editeur = nettoyer(r.get("originagenda_title"))
    textes = [
        normaliser(v)
        for v in (titre, r.get("description_fr"), r.get("longdescription_fr"))
    ]
    texte = " ".join(textes)
    if not any(
        FETES.search(t[max(0, m.start() - 85) : m.end() + 85])
        for t in textes
        for m in PANIER.finditer(t)
    ):
        return None
    if not SENIOR.search(texte) or not ACTION.search(texte) or EXCLUS.search(textes[0]):
        return None
    activite = [t for t in textes if PANIER.search(t)]
    contexte = [
        t[max(0, m.start() - 230) : m.end() + 230]
        for t in activite
        for m in PANIER.finditer(t)
    ]
    if not any(ACTION.search(c) and not EXCLUS.search(c) for c in contexte):
        return None
    if not PANIER.search(textes[0]) and not any(
        SENIOR.search(c) and DISTRIBUTION.search(c) for c in contexte
    ):
        return None
    if not INSTITUTION.search(texte + " " + normaliser(editeur)):
        return None
    statut = r.get("status")
    if isinstance(statut, str) and statut.startswith("{"):
        statut = json.loads(statut)
    if isinstance(statut, dict):
        statut = statut.get("id")
    if str(statut) in ("4", "6") or re.search(
        r"\b(?:annule|annulee|reporte|reportee)\b", textes[0]
    ):
        return None
    date_evenement = jour(r["firstdate_begin"])
    annee = int(date_evenement[:4])
    date_maj = jour(r["updatedat"]) if r.get("updatedat") else None
    if date_maj and date_maj > limite:
        return None
    code = str(r.get("location_insee") or "").upper()
    commune = corrections.get(annee, {}).get(code, communes.get(code))
    if not commune or normaliser(r.get("location_city")) != normaliser(commune):
        return None
    # Le code indique d’abord le lieu. Le territoire doit aussi figurer dans le
    # texte ou dans le nom de l’agenda afin d’éviter une attribution au seul lieu.
    nom = normaliser(commune)
    territoire = " " + texte + " " + normaliser(editeur) + " "
    gentiles = {"59350": ("lillois", "lilloises")}
    if not any(
        " " + mention + " " in territoire for mention in (nom, *gentiles.get(code, ()))
    ):
        return None
    lien = r.get("canonicalurl") or ""
    origine = urlsplit(lien)
    if origine.scheme not in ("http", "https") or origine.hostname not in (
        "openagenda.com",
        "www.openagenda.com",
    ):
        return None
    return {
        "id": str(r["uid"]),
        "code": code,
        "commune": commune,
        "annee": annee,
        "titre": titre,
        "url": lien,
        "editeur": editeur,
        "agendaUid": str(r.get("originagenda_uid") or ""),
        "dateEvenement": date_evenement,
        "dateFin": jour(r["lastdate_end"]) if r.get("lastdate_end") else None,
        "dateMaj": date_maj,
        "alimentaireExplicite": bool(any(ALIMENTAIRE.search(c) for c in contexte)),
        "statut": "annonce_a_verifier",
    }


def verifier_lien(piste):
    url_agenda = piste["url"]
    params = {"where": "uid='" + piste["id"] + "'", "select": CHAMPS, "limit": 1}
    piste["urlDonnee"] = API + "?" + urlencode(params)
    piste["urlAgenda"] = url_agenda
    try:
        req = Request(
            url_agenda,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; PanierPublic/1.0)",
                "Accept": "text/html",
            },
        )
        with urlopen(req, timeout=16) as reponse:
            reponse.read(256)
        piste["etatLienOrigine"] = "accessible"
    except (HTTPError, URLError, TimeoutError) as erreur:
        retire = isinstance(erreur, HTTPError) and erreur.code in (404, 410)
        piste["etatLienOrigine"] = "retire" if retire else "acces_non_confirme"
        piste["url"] = piste["urlDonnee"]
    return piste


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--annuaire", type=Path, default=Path("public/donnees/communes.json")
    )
    parser.add_argument("--sortie", type=Path, default=Path("data/openagenda.json"))
    parser.add_argument(
        "--date-arret",
        type=dt.date.fromisoformat,
        default=dt.datetime.now(PARIS).date(),
    )
    args = parser.parse_args()
    communes, corrections = annuaires(args.annuaire)
    debut, fin = min(corrections), min(max(corrections), args.date_arret.year)
    periodes = [
        (a, y, min(y + 3, fin)) for y in range(debut, fin + 1, 4) for a in ANGLES
    ]
    requetes, evenements = [], {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for blocs in pool.map(lot, periodes):
            for requete, lignes in blocs:
                requetes.append(requete)
                for ligne in lignes:
                    uid = str(ligne["uid"])
                    if uid not in evenements or (ligne.get("updatedat") or "") > (
                        evenements[uid].get("updatedat") or ""
                    ):
                        evenements[uid] = ligne
    limite = args.date_arret.isoformat()
    pistes = sorted(
        (
            p
            for r in evenements.values()
            if (p := qualifier(r, communes, corrections, limite))
        ),
        key=lambda r: (r["code"], r["annee"], r["dateEvenement"], r["id"]),
    )
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        pistes = list(pool.map(verifier_lien, pistes))
    bilan = {
        "liensAgendaAccessibles": sum(
            p["etatLienOrigine"] == "accessible" for p in pistes
        ),
        "liensAgendaRetires": sum(p["etatLienOrigine"] == "retire" for p in pistes),
        "lignesLues": sum(r["lignesLues"] for r in requetes),
        "evenementsUniquesExamines": len(evenements),
        "pistes": len(pistes),
        "communes": len({r["code"] for r in pistes}),
        "exercices": sorted({r["annee"] for r in pistes}),
    }
    extrait = {
        "source": {
            "nom": "Événements publics OpenAgenda",
            "url": SOURCE,
            "api": API,
            "licence": LICENCE,
            "dateCollecte": dt.datetime.now(PARIS).date().isoformat(),
            "dateArret": limite,
            "requetes": requetes,
            "limites": [
                "Les agendas publics présents dans cet agrégat couvrent une partie des publications municipales. Une commune peut publier sur son propre site.",
                "La recherche par périodes porte sur les titres et les textes. Les pistes associent une mention de colis, un public senior, un contexte festif ou alimentaire et un indice municipal. Les résultats ambigus demandent une vérification de la pièce.",
                "Le code Insee et le nom du lieu concordent avec le COG annuel. Le nom de la commune apparaît aussi dans le texte ou le nom de l’agenda, ou le gentilé lillois dans le texte. Les désignations de quartiers seules peuvent échapper au filtre.",
                "L’exercice reprend le début de l’événement. Il peut s’agir d’une inscription. Plusieurs événements peuvent correspondre à une seule campagne. Le dédoublonnage par UID évite de compter deux fois une même annonce trouvée par plusieurs requêtes.",
                "L’URL principale pointe sur la notice de l’agrégat si le lien de l’agenda est retiré ou momentanément inaccessible. Une annonce retirée reste une piste archivée dont la tenue est inconnue.",
                "Une annonce ne confirme aucune remise, quantité ni dépense. Le contenu alimentaire et l’organisme porteur restent à confirmer sur pièce.",
            ],
        },
        "bilan": bilan,
        "pistes": pistes,
    }
    args.sortie.parent.mkdir(parents=True, exist_ok=True)
    temporaire = args.sortie.with_suffix(".tmp")
    temporaire.write_text(
        json.dumps(extrait, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    temporaire.replace(args.sortie)
    print(json.dumps(bilan, ensure_ascii=False))


if __name__ == "__main__":
    main()
