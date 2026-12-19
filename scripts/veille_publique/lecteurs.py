"""Sérialiser les appels par domaine, ne conserver que des repères de lecture.

Chaque site est visité une fois par tour. Ses bulletins et ses comptes rendus
sont lus aussitôt. Seules sortent l'adresse d'une page dédiée aux colis et la
page d'un PDF où un même passage réunit le colis, Noël et les aînés.
"""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
import re
import tempfile
import time
from urllib.parse import urlsplit

if __package__:
    from . import lecture_actes, lecture_pdfs
else:
    import lecture_actes
    import lecture_pdfs


TAILLE = 1792
LECTEURS = 32
BUDGET = 90 * 60  # secondes, attente de fin des lecteurs comprise
PAR_SITE = 4 * 60  # lecture des PDF d'un même site
LIENS = lecture_actes.COLIS_MAX + lecture_actes.PDF_MAX
ETATS = ("lu", "robots", "indisponible")
URL = re.compile(r"https://[a-z0-9.-]+/[-a-zA-Z0-9._~/%]*")
CODE = re.compile(r"(?:[0-9]{2}|2[AB])[0-9]{3}")


def verifier_entree(sites, pdf):
    if (type(sites) is not dict or len(sites) > TAILLE
            or not all(CODE.fullmatch(c) and lecture_actes.autorise(u, u) for c, u in sites.items())
            or type(pdf) is not list or len(pdf) > lecture_pdfs.MAX_DOCUMENTS
            or len(lecture_pdfs.borner_lot(pdf)) != len(pdf)):
        raise ValueError()
    for doc in pdf:
        if (type(doc) is not dict or set(doc) not in ({"code", "url"}, {"code", "url", "pages"})
                or not CODE.fullmatch(doc["code"]) or not lecture_pdfs._adresse(doc["url"])):
            raise ValueError()
        lecture_pdfs._citations(doc)


def valide(code, ligne, bases):
    if (code not in bases or not isinstance(ligne, list) or not 1 <= len(ligne) <= 1 + LIENS
            or not isinstance(ligne[0], str) or ligne[0] not in ETATS
            or (ligne[0] != "lu" and len(ligne) != 1)):
        return False
    for lien in ligne[1:]:
        if (not isinstance(lien, list) or not 2 <= len(lien) <= 3 or not isinstance(lien[1], str)
                or len(lien[1]) > 330 or not URL.fullmatch(lien[1])
                or not lecture_actes.autorise(bases[code], lien[1])):
            return False
        pdf = lien[1].lower().endswith(".pdf")
        if not (lien[0] == "colis" and len(lien) == 2 and not pdf or lien[0] == "page" and len(lien) == 3
                and pdf and type(lien[2]) is int and 1 <= lien[2] <= lecture_pdfs.MAX_PAGES):
            return False
    return True


def verifier(releves, prevus):
    if not isinstance(releves, dict) or set(releves) != set(prevus) or len(releves) > TAILLE:
        raise ValueError("Le lot de sites a changé")
    for code, ligne in releves.items():
        if ligne != ["differe"] and not valide(code, ligne, prevus):
            raise ValueError("Résultat de veille non conforme")


def _lire_documents(liens, delai):
    """Pages des PDF d'un site qui parlent du colis. Une absence ne prouve rien."""
    ligne, echecs, fin = ["lu"], 0, time.monotonic() + PAR_SITE
    for nature, url in liens:
        if nature == "colis":
            ligne.append(["colis", url])
        elif echecs < 3 and time.monotonic() < fin:
            time.sleep(delai)
            page = lecture_pdfs.reperer(url)
            echecs = echecs + 1 if page is None else 0
            if page:
                ligne.append(["page", url, page])
    return ligne


def consulter(bases):
    depart_limite = time.monotonic() + BUDGET - lecture_actes.DELAI - PAR_SITE - lecture_pdfs.DELAI
    resultats = {code: ["differe"] for code in bases}

    def famille(codes):
        for code in codes:
            if time.monotonic() >= depart_limite:
                return
            try:
                r = lecture_actes.lire(bases[code], verrous=verrous)
                if r["etat"] == "differe":
                    continue
                ligne = _lire_documents(r["liens"], r["delai"]) if r["etat"] == "lu" else [r["etat"]]
                ligne[1:] = [lien for lien in ligne[1:] if valide(code, ["lu", lien], bases)]
                resultats[code] = ligne if valide(code, ligne, bases) else ["indisponible"]
            except (OSError, ValueError, KeyError, TypeError):
                resultats[code] = ["indisponible"]

    with tempfile.TemporaryDirectory() as verrous, ThreadPoolExecutor(max_workers=LECTEURS) as pool:
        # Sérialiser les sous-domaines apparentés. Le lecteur isolé vérifie en
        # plus l'IP effective pour les hébergements mutualisés entre domaines.
        # Chaque tour libère au moins un site par hébergement.
        restants = len(bases) + 1
        while time.monotonic() < depart_limite:
            groupes = defaultdict(list)
            for code, url in bases.items():
                if resultats[code] == ["differe"]:
                    groupes[tuple(urlsplit(url).hostname.split(".")[-2:])].append(code)
            if not 0 < sum(map(len, groupes.values())) < restants:
                break
            restants = sum(map(len, groupes.values()))
            list(pool.map(famille, sorted(groupes.values(), key=len, reverse=True)))
    # Le relais refuse un envoi trop lourd. Garder alors les premières pages de chaque site.
    for garde in (16, 8, 4):
        if len(json.dumps(resultats)) < 3_500_000:
            break
        resultats = {code: ligne[:1 + garde] for code, ligne in resultats.items()}
    verifier(resultats, bases)
    return resultats


def verifier_sortie(sortie, sites, pdf):
    if type(sortie) is not dict or set(sortie) != {"releves", "resultats"}:
        raise ValueError()
    verifier(sortie["releves"], sites)
    resultats = sortie["resultats"]
    if type(resultats) is not list or len(resultats) > len(pdf):
        raise ValueError()
    # La limite de temps peut différer des lectures. Une adresse unique reste
    # rattachée à sa première entrée, dans l'ordre des demandes.
    prevues = {}
    for d in pdf:
        prevues.setdefault(d["url"], d["code"])
    ordre = iter(prevues)
    for ligne in resultats:
        if type(ligne) is not dict or set(ligne) != {"code", "url", "statut", "page", "indices"}:
            raise ValueError()
        url, indices, page, etat = (ligne[k] for k in ("url", "indices", "page", "statut"))
        if (url not in ordre or prevues[url] != ligne["code"] or etat not in lecture_pdfs.STATUTS
                or type(indices) is not list or indices != [mot for mot in lecture_pdfs.MOTS if mot in indices]
                or not ((page is None and not indices and etat != "indice")
                        or (type(page) is int and 1 <= page <= lecture_pdfs.MAX_PAGES and indices
                            and etat in ("indice", "texte", "ocr")))):
            raise ValueError()


def examiner(demandes):
    if type(demandes) is not dict or set(demandes) != {"sites", "pdf"}:
        raise ValueError()
    sites, pdf = demandes["sites"], demandes["pdf"]
    verifier_entree(sites, pdf)
    sortie = {"releves": consulter(sites), "resultats": lecture_pdfs.lire_lot(pdf)}
    verifier_sortie(sortie, sites, pdf)
    return sortie
