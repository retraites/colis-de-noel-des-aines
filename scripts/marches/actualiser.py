"""Relever des pistes nationales sans modifier le catalogue des marchés publiés."""
import argparse
from collections import defaultdict
from datetime import date, datetime, timezone
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unicodedata
from urllib.parse import unquote, unquote_plus, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

if __package__:
    from . import decp
    from .. import marches_valides as mv
    from ..collecte import boamp
else:
    import decp
    import marches_valides as mv
    from collecte import boamp


PRIORITE = 2025
MAX_OCTETS = 48 * 1024**2
FICHIER_DECP = "decp-2022-marches-valides.json"
HOTES = {"data.economie.gouv.fr", "boamp-datadila.opendatasoft.com", "www.data.gouv.fr",
         "data.gouv.fr", "static.data.gouv.fr", "object.files.data.gouv.fr"}
CHAMPS = {"id", "code", "city", "dept", "region", "org", "title", "year", "date", "stage",
          "amount", "amountKind", "tax", "period", "supplier", "q", "unit", "note", "sources"}


def _autoriser(url):
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc not in HOTES or p.fragment:
        raise ValueError("Origine du relevé national inattendue.")


class _Redirections(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _autoriser(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def lire(cache, nom, url):
    """Seules les adresses construites par les scripts sont consultées."""
    _autoriser(url)
    if cache:
        flux = (cache / nom).open("rb")
    else:
        requete = Request(url, headers={"User-Agent": "Collectif-colis/1", "Accept-Encoding": "identity"})
        flux = build_opener(_Redirections()).open(requete, timeout=100)
    with flux:
        if not cache and flux.status != 200:
            raise ValueError("Réponse nationale incomplète.")
        contenu = flux.read(MAX_OCTETS + 1)
    if not 0 < len(contenu) <= MAX_OCTETS:
        raise ValueError("Volume du relevé national inattendu.")
    if nom.endswith(".csv"):
        return contenu
    objets = json.loads(contenu)
    if not isinstance(objets, list) or not all(isinstance(x, dict) for x in objets):
        raise ValueError("Format du relevé national inattendu.")
    return objets


def titre_sur(titre):
    if not isinstance(titre, str):
        return None
    titre = " ".join(titre.split())
    if (not 1 <= len(titre) <= 1100 or any(unicodedata.category(c).startswith("C") for c in titre)
            or re.search(r"^[=+@-]|[<>@]|https?://|www\.|\b(?:madame|monsieur|mme|mlle|téléphone|courriel)\b"
                         r"|(?:^|\D)(?:0|33[ ._-]?(?:\(0\) ?)?)"
                         r"[1-9](?:[ ._-]?\d){8}(?!\d)", titre, re.I)):
        return None
    return titre


def interessant(titre, descriptions=()):
    if not titre:
        return False
    texte = boamp.norme(titre)
    if (not boamp.SUPPORT.search(texte) or boamp.HORS.search(texte) or boamp.NON_ALIMENT.search(texte)
            or re.search(r"\b(?:paques|printemps|enfants|agents|personnel|salaries|annulation|sans suite"
                         r"|location d espaces|location de salles?|prestations? de transport)\b", texte)):
        return False
    return bool(boamp.signal(titre, descriptions) or re.search(r"\b(?:noel|fin d annee|fetes de decembre)\b", texte))


def _date(valeur):
    try:
        return date.fromisoformat(valeur) if re.fullmatch(r"\d{4}-\d\d-\d\d", valeur or "") else None
    except (ValueError, TypeError):
        return None


def _fiche(ident, code, titre, jour, org, source, ref, regions, note, *, attribution=False):
    ville, dep = ref[1][code]
    return dict(id=ident, city=ville, code=code, dept=dep, region=regions[dep][1], org=org, title=titre,
                year=jour.year, date=jour.isoformat(), stage="attribution" if attribution else "consultation",
                amount=None, amountKind=None, tax=None, q=None, unit=None, period=None, supplier=None,
                note=note, sources=[source])


def _acheteurs(fonds):
    rattachements = defaultdict(set)
    for m in fonds:
        cle = re.match(r"decp-([0-9]{14})", m["id"])
        nom = boamp.norme(m.get("org"))
        if cle and m.get("code") and boamp.MUNICIPAL.match(nom) and not boamp.SUPRA.search(nom):
            rattachements[cle[1]].add((m["code"], bool(re.match(r"ccas|c c a s|c(?:entre|tre) ", nom))))
    return rattachements


def declaration(r, fin, ref, regions, acheteurs):
    titre = titre_sur(r.get("objet"))
    jour, publie = _date(r.get("datenotification")), _date(r.get("datepublicationdonnees"))
    siret, numero, cpv = (r.get(k) for k in ("acheteur_id", "id", "codecpv"))
    if (not jour or not publie or jour.year < PRIORITE or not jour <= publie <= fin
            or not interessant(titre) or not all(isinstance(k, str) for k in (siret, numero, cpv))
            or not re.fullmatch(r"\d{14}", siret) or not re.fullmatch(r"[a-zA-Z0-9_./ -]{1,100}", numero)
            or not re.fullmatch(r"\d{8}(?:-\d)?", cpv) or r.get("idmodification") not in (None, "", "CDL")):
        return None
    identites = set(acheteurs.get(siret, ()))
    if siret[:9] in ref[0]:
        identites.add((ref[0][siret[:9]], False))
    if len(identites) != 1:
        return None
    code, ccas = identites.pop()
    if code not in ref[1]:
        return None
    ident = "decp-" + siret + re.sub(r"[^a-zA-Z0-9_-]", "_", numero) + "_" + cpv[:8]
    org = ("CCAS de " if ccas else "Commune de ") + ref[1][code][0]
    lien = decp.requete(siret, numero, jour.isoformat())
    fiche = _fiche(ident, code, titre, jour, org, decp.source(r, lien), ref, regions,
                   "Date de notification du contrat. La déclaration ne justifie ni remise ni paiement.",
                   attribution=True)
    montant = r.get("montant")
    if type(montant) in (float, int) and 0 < montant <= 10**10 and math.isfinite(montant):
        nature = "Montant déclaré de l’accord-cadre" if r.get("techniques") == "Accord-cadre" else "Montant notifié"
        fiche.update(amount=montant, amountKind=nature, tax="HT")
    mois = r.get("dureemois")
    if type(mois) is int and 1 <= mois <= 600:
        fiche["period"] = f"{mois} mois"
    titulaire = r.get("titulaire_id_1")
    if (r.get("titulaire_typeidentifiant_1") == "SIRET" and isinstance(titulaire, str)
            and re.fullmatch(r"\d{14}", titulaire) and r.get("titulaire_id_2") in (None, "", "CDL")):
        fiche["supplier"] = "SIRET " + titulaire
    return fiche


def attribution(donnees):
    # Un avis de résultat peut aussi annoncer qu'aucune offre n'a été choisie.
    texte = json.dumps(donnees, ensure_ascii=False)
    if re.search(r"clos-nw|sans suite|infructueu|non attribu|annulati", texte, re.I):
        return False
    return bool(re.search(r'"#text": "selec-w"|"attribue": \{"titulaire":|"attributionMarche": '
                          r'"[^"]{0,800}(?:attribution\s*:|date d.attribution|titulaire)', texte, re.I))


def avis(r, fin, ref, regions, assoc, connus):
    numero, nature = r.get("idweb"), r.get("nature_libelle")
    jour = _date(r.get("dateparution"))
    titre = titre_sur(r.get("objet"))
    if (not jour or jour.year < PRIORITE or jour > fin or not titre or not isinstance(numero, str)
            or not re.fullmatch(f"{jour.year % 100:02d}-[0-9]{{1,7}}", numero) or numero in connus
            or nature not in {"Avis de marché", "Résultat de marché"}):
        return None
    try:
        brut = r.get("donnees") or {}
        donnees = json.loads(brut) if isinstance(brut, str) else brut
        nom, ville, siret, postal, groupe, descriptions = boamp.contexte(donnees)
    except (TypeError, ValueError, AttributeError):
        return None
    resultat = nature == "Résultat de marché"
    if not interessant(titre, descriptions) or (resultat and not attribution(donnees)):
        return None
    acheteur = nom or r.get("nomacheteur") or ""
    code, _ = boamp.identite(acheteur, ville, siret, postal, r.get("code_departement"), groupe, ref, assoc)
    if not code or not boamp.MUNICIPAL.match(boamp.norme(acheteur)):
        return None
    ccas = re.match(r"ccas|c c a s|c(?:entre|tre) ", boamp.norme(acheteur))
    org = ("CCAS de " if ccas else "Commune de ") + ref[1][code][0]
    source = dict(url="https://www.boamp.fr/pages/avis/?q=idweb:" + numero, title="Avis BOAMP n° " + numero,
                  publisher="DILA · BOAMP", date=jour.isoformat(), locator=nature)
    return _fiche("boamp-" + numero, code, titre, jour, org, source, ref, regions,
                  "Date de parution au BOAMP. Cet avis ne justifie ni remise ni paiement.", attribution=resultat)


def cle(m):
    return m["year"] != PRIORITE, -m["year"], m["code"], m["id"]


def _rapprochements(m):
    titre = boamp.norme(m["title"])
    yield m["code"], m["stage"], m["year"], titre
    for source in m["sources"]:
        if source["url"].startswith(decp.ACTUEL + "/records?"):
            yield "decp", unquote_plus(source["url"])
    # Une notification reprise avec deux numéros, voire avec un montant
    # annualisé, ne suffit pas à établir l'existence de deux lots distincts.
    if m["id"].startswith("decp-") and m.get("date"):
        lot = re.search(r"\blot (?:n )?(\d+)\b", titre)
        if lot:
            yield m["id"][:19], m["date"], "lot", lot[1]


def ajouts(fonds, candidats):
    # Des déclarations déjà rapprochées peuvent porter plusieurs identifiants
    # Colibre. Ne jamais ressusciter une variante ni choisir entre deux versions.
    connus = {m["id"] for m in fonds}
    rapprochements = {k for m in fonds for k in _rapprochements(m)}
    for m in fonds:
        for s in m["sources"]:
            lien = unquote(s["url"])
            if autre := re.match(r"https://colibre\.fr/marches/([A-Za-z0-9_-]+)", lien):
                connus.add("decp-" + autre[1])
    groupes = defaultdict(dict)
    for m in candidats:
        if m and m["id"] not in connus:
            groupes[m["id"]][mv.empreinte(m)] = m
    nouveaux = []
    uniques = [next(iter(v.values())) for v in groupes.values() if len(v) == 1]
    for m in sorted(uniques, key=lambda x: (not x["id"].startswith("decp-"), x["date"], x["id"])):
        cles = set(_rapprochements(m))
        if rapprochements.isdisjoint(cles):
            nouveaux.append(m)
            rapprochements.update(cles)
    return sorted(nouveaux, key=cle)


def relever(source, fin, cache, fonds):
    banatic = lire(cache, "actualisation-boamp/cache/banatic.csv", boamp.BANATIC)
    ref = boamp.referentiel(banatic, mv.PUBLIC / "communes.json")
    regions = mv.charger(mv.ROOT / "data/departements.json")
    candidats = []
    if source in ("decp", "toutes"):
        declarations = lire(cache, "actualisation-decp/" + FICHIER_DECP, decp.adresses({})[FICHIER_DECP])
        if not declarations or not all({"id", "objet", "datenotification", "acheteur_id"} <= r.keys() for r in declarations):
            raise ValueError("Schéma DECP inattendu.")
        acheteurs = _acheteurs(mv.charger(mv.FONDS))
        candidats.extend(declaration(r, fin, ref, regions, acheteurs) for r in declarations)
    if source in ("boamp", "toutes"):
        connus, assoc, _ = boamp.registre_connu(mv.FONDS, ref[1])
        # Les fenêtres triennales correspondent aux lots du collecteur existant.
        for debut, dernier, url in boamp.requetes(date(2023, 1, 1), fin):
            lignes = lire(cache, f"actualisation-boamp/cache/boamp-{debut}-{dernier}.json", url)
            if (not lignes and debut.year < fin.year) or not all(
                    {"idweb", "objet", "dateparution", "nature_libelle"} <= r.keys() for r in lignes):
                raise ValueError("Schéma BOAMP inattendu.")
            candidats.extend(avis(r, fin, ref, regions, assoc, connus) for r in lignes)
    return ajouts(fonds, candidats)


def verifier(avant, apres, fonds):
    if not isinstance(apres, list) or mv.empreinte(apres[:len(avant)]) != mv.empreinte(avant):
        raise ValueError("Les pistes déjà consignées sont immuables.")
    mv.appliquer(fonds, pistes=apres)
    for m in apres[len(avant):]:
        if (set(m) != CHAMPS or not mv.IDENTIFIANT.fullmatch(m["id"]) or not titre_sur(m["title"])
                or titre_sur(m["title"]) != m["title"] or not _date(m["date"]) or _date(m["date"]).year != m["year"]
                or m["stage"] not in ("consultation", "attribution") or m["amountKind"] == "depense"
                or m["q"] is not None or m["unit"] is not None or len(m["sources"]) != 1
                or not m["sources"][0]["url"].startswith((decp.ACTUEL + "/records?",
                                                         "https://www.boamp.fr/pages/avis/?q=idweb:"))):
            raise ValueError("Piste nationale non conforme.")
    if sorted(apres[len(avant):], key=cle) != ajouts([*fonds, *avant], apres[len(avant):]):
        raise ValueError("Piste nationale en double.")


def actualiser(source, fin, cache=None, *, simuler=False):
    if mv.PISTES.is_symlink():
        raise ValueError("Emplacement non conforme.")
    fonds, avant = mv.charger(mv.FONDS), mv.charger(mv.PISTES)
    nouvelles = relever(source, fin, cache, mv.reunir(fonds, avant))
    apres = avant + nouvelles
    verifier(avant, apres, fonds)
    if nouvelles and not simuler:
        # Écrire directement dans le répertoire du fonds pour hériter aussi
        # des droits de lecture du dépôt sur Windows.
        with tempfile.NamedTemporaryFile(dir=mv.PISTES.parent, delete=False) as sortie:
            chemin = Path(sortie.name)
            sortie.write((json.dumps(apres, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode())
        try:
            if mv.charger(mv.PISTES) != avant:
                raise ValueError("Le fonds a évolué pendant la lecture.")
            chemin.replace(mv.PISTES)
        finally:
            chemin.unlink(missing_ok=True)
    return nouvelles


def main():
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--telecharger", action="store_true")
    mode.add_argument("--cache", type=Path, help="Dossier contenant actualisation-decp et actualisation-boamp")
    mode.add_argument("--verifier", action="store_true")
    p.add_argument("--jusquau", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    p.add_argument("--source", choices=("decp", "boamp", "toutes"), default="toutes")
    p.add_argument("--simuler", action="store_true")
    args = p.parse_args()
    if args.verifier:
        avant = json.loads(subprocess.check_output(["git", "show", "HEAD:data/marches-a-relire.json"], cwd=mv.ROOT))
        verifier(avant, mv.charger(mv.PISTES), mv.charger(mv.FONDS))
        return
    nouveaux = actualiser(args.source, args.jusquau, args.cache, simuler=args.simuler)
    print("Pistes inédites", len(nouveaux), "dont 2025", sum(m["year"] == PRIORITE for m in nouveaux))


if __name__ == "__main__":
    main()
