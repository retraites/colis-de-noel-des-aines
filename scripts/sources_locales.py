"""Import national pour la seule recherche documentaire de Noël 2025."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.error import URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

if __package__:
    from .collecte import scdl
    from . import depenses_validees as depenses
else:
    from collecte import scdl
    import depenses_validees as depenses

RACINE = Path(__file__).resolve().parents[1]
PUBLIC = RACINE / "public" / "donnees"
ACTES = PUBLIC / "pistes-scdl-2025.json"
COMPTES = PUBLIC / "contexte-ccas-2025.json"
AN = 2025
BANATIC = ("https://static.data.gouv.fr/resources/base-nationale-sur-les-intercommunalites/"
           "20250312-083024/correspondance-code-commune-siren.csv")
AGREGAT = "Achats et charges externes"
OFGL = "https://data.ofgl.fr/api/explore/v2.1/catalog/datasets/ofgl-base-ccas-cias/exports/csv?" + urlencode({
    "select": "siren,ident,exer,agregat,montant,type,code_dep",
    "where": "exer=date'2025' AND type_de_budget='Budget principal' AND agregat='Achats et charges externes'",
    "delimiter": ";",
})
DILA = ("https://api-lannuaire.service-public.fr/api/explore/v2.1/catalog/datasets/"
        "api-lannuaire-administration/exports/csv?select=siret,code_insee_commune&where=nom%20like%20%27CCAS%27&delimiter=%3B")
REQUETES = [{"schema": "scdl/deliberations"}, {"q": "délibération CCAS"}, {"q": "délibérations conseil municipal"}]
HOTES = {
    "data.ofgl.fr", "api-lannuaire.service-public.fr", "www.data.gouv.fr", "static.data.gouv.fr",
    "data.nantesmetropole.fr", "data.centrevaldeloire.fr", "download.data.grandlyon.com",
    "data.grandlyon.com", "data.capatlantique.fr", "data.coeurcotefleurie.org", "data.issy.com",
    "data.mulhouse-alsace.fr", "www.datasud.fr", "trouver.datasud.fr",
    "saint-louis-agglo.opendatasoft.com", "anglet-opendatapaysbasque.opendatasoft.com",
}
LIMITE = 58 * 1024**2
CODE = re.compile(r"(?:[0-9]{2}|2[AB])[0-9]{3}")
PIECE = re.compile(r"https://data\.megalis\.bretagne\.bzh/OpenData/([0-9]{9})/Deliberation/"
                   r"(?:2025|2026)/[0-9]{1,10}/[a-f0-9]{64}\.pdf")
SCHEMA = "scdl-noel-2025-v2"


def brut(d):
    return json.dumps(d, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def sha(b):
    return hashlib.sha256(b).hexdigest()


def verifier(v):
    if not v:
        raise ValueError("Source incomplète ou hors périmètre")


def lire(url):
    class Refus(HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    for tentative in range(2):
        try:
            u = urlsplit(url)
            verifier(u.scheme == "https" and u.netloc in HOTES and not u.fragment
                     and not re.search(r"token|password|signature|secret|api[_-]?key", url, re.I))
            demande = Request(url, headers={"User-Agent": "Collectif-Colis/1.0 (donnees ouvertes)",
                                            "Accept-Encoding": "identity"})
            with build_opener(Refus).open(demande, timeout=32) as rep:
                taille = rep.headers.get("Content-Length")
                if taille:
                    verifier(0 < int(taille) <= LIMITE)
                data = rep.read(LIMITE + 1)
                verifier(rep.status == 200 and 0 < len(data) <= LIMITE and (not taille or len(data) == int(taille)))
                return data
        except (URLError, TimeoutError, ConnectionError):
            if tentative:
                raise
            time.sleep(1)


def communes():
    def fichier(nom):
        return json.loads((PUBLIC / (nom + ".json")).read_bytes())
    villes = {c[0] for c in fichier("communes")}
    effectifs, deltas = fichier("millesimes-communes"), fichier("variations-communes")
    for an in range(max(map(int, effectifs)) - 1, AN - 1, -1):
        villes.difference_update(deltas[str(an)]["supprimer"])
        villes.update(ligne[0] for ligne in deltas[str(an)]["inscrire"])
    verifier(len(villes) == effectifs[str(AN)]["total"] and all(CODE.fullmatch(c) for c in villes))
    return villes


def centres(data, codes):
    rattachements = defaultdict(set)
    for r in scdl.lire_csv(data):
        siret, code = r["siret"].strip(), r["code_insee_commune"].strip()
        if re.fullmatch(r"[0-9]{14}", siret):
            rattachements[siret[:9]].add(code)
    return {s: next(iter(c)) for s, c in rattachements.items() if len(c) == 1 and c <= codes}


def centimes(montant):
    valeur = Decimal(montant.replace(",", ".")) * 100
    # L'export OFGL comporte quelques résidus de conversion binaire.
    verifier(valeur.is_finite() and abs(valeur - valeur.to_integral_value()) < Decimal("0.00001"))
    return int(valeur.to_integral_value())


def comptes(data, annuaire, ancien=None):
    rows = list(scdl.lire_csv(data))
    verifier(all(r["exer"] == "2025" and r["agregat"] == AGREGAT for r in rows))
    if ancien is not None:
        def empreinte(lignes):
            return Counter((r["siren"], r["ident"], centimes(r["montant"]))
                           for r in lignes if r["exer"] == "2025" and r["agregat"] == AGREGAT)
        verifier(empreinte(rows) == empreinte(scdl.lire_csv(ancien)))
    uniques = Counter(r["siren"] for r in rows)
    stats, candidats = Counter(), []
    for r in rows:
        siren = r["siren"]
        code = annuaire.get(siren)
        if r["type"] != "CCAS":
            stats["horsCCAS"] += 1
        elif not code:
            stats["sansCorrespondanceUnique"] += 1
        elif uniques[siren] != 1 or not re.fullmatch(siren + r"[0-9]{5}", r["ident"]):
            stats["budgetAmbigu"] += 1
        elif not r["code_dep"] or not code.startswith(r["code_dep"]):
            stats["departementDiscordant"] += 1
        else:
            candidats.append(dict(code=code, siren=siren, achatsChargesExternesCentimes=centimes(r["montant"])))
    nombres = Counter(c["code"] for c in candidats)
    retenus = [c for c in candidats if nombres[c["code"]] == 1]
    stats["plusieursCentres"] = len(candidats) - len(retenus)
    return dict(version=1, annee=AN, agregat=AGREGAT, budget="principal", lignesOFGL=len(rows),
                usage="Agrégat annuel du CCAS. Aucune dépense de colis ne peut en être déduite.",
                exclus=dict(stats), communes=sorted(retenus, key=lambda x: x["code"]))


def catalogue():
    fichiers, requetes = {}, []
    for params in REQUETES:
        ids = set()
        for page in range(1, 21):
            url = scdl.API + "?" + urlencode(dict(params, sort="created", page_size=100, page=page))
            j = json.loads(lire(url))
            for jeu in j["data"]:
                ids.add(jeu["id"])
                if jeu.get("archived") or not re.fullmatch("[a-f0-9]{24}", jeu["id"]):
                    continue
                for r in jeu["resources"]:
                    if (r.get("format") or "").lower() != "csv" or not re.fullmatch("[0-9a-f-]{36}", r["id"]):
                        continue
                    annees = [int(x) for x in re.findall(r"(?<!\d)20[0-9]{2}(?!\d)", r.get("title") or "")]
                    if annees and max(annees) < AN:
                        continue
                    fichiers.setdefault(r["id"], (jeu["id"], r))
            if not j.get("next_page"):
                break
        verifier(len(ids) == j["total"] or ("q" in params and len(ids) >= .95 * j["total"]))
        requetes.append(dict(url=scdl.API + "?" + urlencode(dict(params, sort="created", page_size=100)),
                             jeux=len(ids), totalAnnonce=j["total"]))
    verifier(any(jeu == scdl.MEGALIS for jeu, r in fichiers.values()))
    return fichiers, requetes


def indices(titre, annee):
    texte = scdl.normaliser(titre[:1600])
    if re.search(r"\b(?:paques|printemps|personnel|agents|enfants|scolaires?|11 novembre)\b", texte):
        return []
    fete = bool(re.search(r"\b(?:noel|fin d annee|fetes de fin)\b", texte))
    ages = bool(scdl.PUBLIC.search(texte))
    mixte = re.search(r"\b(?:repas|banquet|bons? d achat|cheques? cadeaux?|gouter)\b", texte)
    if not scdl.piste(titre) and not (mixte and scdl.SUPPORT.search(texte) and len(texte) <= 180):
        return []
    if not (fete or ages) or annee not in (2025, 2026):
        return []
    annees = set(re.findall(r"\b20[0-9]{2}\b", texte))
    if (annee != AN or annees) and "2025" not in annees:
        return []
    return [k for k, condition in (
        ("colis", scdl.SUPPORT.search(texte)), ("noel", fete), ("aines", ages),
        ("alimentaire", scdl.ALIMENT.search(texte) or "alimentaire" in texte),
        ("achat", re.search(r"\b(?:prix|prestataire|marche|cout|attribution|achat|commande|fourniture)\b", texte)),
        ("bilan", re.search(r"\b(?:bilan|execution|paiement|facture|depenses?)\b", texte)),
        ("perimetreMixte", mixte),
        ("anneeExplicite", "2025" in annees),
    ) if condition]


def extraire(data, jeu, rattachements):
    lignes = scdl.lire_csv(data)
    champs = {scdl.normaliser(c).replace(" ", "_"): c for c in lignes.fieldnames or [] if c}

    def colonne(*noms):
        return next((champs[n] for n in noms if n in champs), None)
    objet = colonne("delib_objet", "objet_de_la_deliberation", "objet_deliberation", "objet", "titre")
    date = colonne("delib_date", "date_de_la_deliberation", "date_du_conseil_municipal", "date_delib", "date")
    org = colonne("coll_siret", "numero_de_siret", "siret", "siren")
    numero = colonne("delib_id", "numero_de_deliberation", "numero_deliberation", "num_delib")
    doc = colonne("delib_url", "fichier_a_telecharger", "url_delib", "fichier_media")
    if not objet or not date or not org:
        return {"etat": "colonnesAbsentes"}, []
    stats, pistes = Counter(), []
    for ligne in lignes:
        stats["lignes"] += 1
        jour = scdl.date_iso(ligne.get(date))
        if not jour or jour[:4] not in ("2025", "2026"):
            continue
        stats["periode"] += 1
        siren = re.sub(r"\s+", "", ligne.get(org) or "")
        if not re.fullmatch(r"[0-9]{9}(?:[0-9]{5})?", siren) or siren[:9] not in rattachements:
            continue
        code, entite = rattachements[siren[:9]]
        stats["rattachees"] += 1
        titre = ligne.get(objet) or ""
        signaux = indices(titre, int(jour[:4]))
        if not signaux:
            continue
        reference = scdl.normaliser(ligne.get(numero)) or scdl.normaliser(titre)
        ident = "scdl-" + sha(brut([code, entite, jour, reference]))[:24]
        source = "https://www.data.gouv.fr/datasets/" + jeu
        piece = ((ligne.get(doc) or "").split("|")[0]).strip()
        lien = PIECE.fullmatch(piece)
        url = piece if lien and lien[1] == siren[:9] else source
        pistes.append(dict(id=ident, code=code, annee=AN, date=jour, organisme=entite,
                           indices=signaux, url=url, source=source))
    return {"etat": "lu", **stats}, pistes


def importer(fichiers, rattachements, historique):
    # La clé de reprise dépend également des correspondances et des règles.
    base = sha(brut([SCHEMA, rattachements]))
    precedents = {s["id"]: s for s in historique.get("ressources", [])}
    par_source = defaultdict(list)
    for piste in historique.get("pistes", []):
        par_source[piste["ressource"]].append(piste)

    def traiter(item):
        ident, (jeu, r) = item
        ancien = precedents.get(ident, {})
        cle = sha(brut([base, jeu, r["url"], r.get("last_modified"), r.get("checksum")]))
        info = dict(id=ident, revision=cle, jeu=jeu)
        if (ancien.get("revision") == cle and ancien.get("etat") in ("lu", "colonnesAbsentes")
                and r.get("last_modified") and not ancien.get("doublons")):
            return ancien, par_source[ident]
        if urlsplit(r["url"]).netloc not in HOTES or not r["url"].startswith("https://"):
            return dict(info, etat="horsHotes"), []
        if (r.get("filesize") or 0) > LIMITE:
            return dict(info, etat="tropGrand"), []
        try:
            b = lire(r["url"])
            meta, pistes = extraire(b, jeu, rattachements)
            for piste in pistes:
                piste["ressource"] = ident
            return dict(info, sha256=sha(b), **meta), pistes
        except (OSError, ValueError, UnicodeError, csv.Error, EOFError):
            if ancien.get("sha256") and ancien.get("jeu") == jeu:
                return dict(ancien, etat="aRetenter"), par_source[ident]
            return dict(info, etat="indisponible"), []

    data, vus = [], {}
    with ThreadPoolExecutor(max_workers=5) as pool:
        for info, pistes in pool.map(traiter, sorted(fichiers.items())):
            for p in pistes:
                if p["id"] in vus:
                    info["doublons"] = info.get("doublons", 0) + 1
                else:
                    vus[p["id"]] = p
            data.append(info)
    verifier(any(r["jeu"] == scdl.MEGALIS and r["etat"] == "lu" and r.get("rattachees", 0) > 10000 for r in data))
    verifier(not any(r["jeu"] == scdl.MEGALIS and r["etat"] != "lu" for r in data))
    return dict(version=1, annee=AN, ressources=data, pistes=sorted(vus.values(), key=lambda p: (p["code"], p["id"])),
                usage="Pistes lexicales sans valeur de preuve. Vérifier la campagne, les bénéficiaires et le document.")


def archiver(actes, precedent, dossier=RACINE / "data", public=PUBLIC):
    """Conserver les rattachements des seules décisions déjà intégrées.

    L'ancien index et son contexte sont encore sur disque lors du contrôle.
    Une piste non retenue ne devient donc pas une autorisation permanente.
    """
    demandes = set()
    for famille in ("territoires-valides", "paiements-valides", "depenses-validees"):
        for chemin in (dossier / famille).glob("*.json"):
            verifier(not chemin.is_symlink())
            ligne = json.loads(chemin.read_bytes(), object_pairs_hook=depenses._objet)
            source = ligne["source"]
            if ligne["annee"] == AN and depenses.MEGALIS.fullmatch(source):
                demandes.add((source, ligne["code"], ligne.get("organisme", ligne.get("payeur"))))
    if not demandes:
        return
    archive = {}
    for piste in precedent.get("pistes", []) + precedent.get("archivesValidees", []):
        source, code, org = piste["url"], piste["code"], piste["organisme"]
        if (source, code, org) not in demandes and (source, code, None) not in demandes:
            continue
        verifier(depenses.megalis(source, code, AN, org, public))
        archive[source] = dict(piste, siren=depenses.MEGALIS.fullmatch(source)[1])
    verifier(all(url in archive and archive[url]["code"] == code for url, code, _ in demandes))
    actes["archivesValidees"] = [archive[url] for url in sorted(archive)]


def run(ancien=None, complet=False):
    csv.field_size_limit(8 * 1024**2)
    codes = communes()
    with ThreadPoolExecutor(max_workers=4) as pool:
        ofgl, dila, banatic, (fichiers, requetes) = [f.result() for f in (
            pool.submit(lire, OFGL), pool.submit(lire, DILA), pool.submit(lire, BANATIC), pool.submit(catalogue))]
    ccas = centres(dila, codes)
    municipal, _ = scdl.issuers(banatic)
    # Certaines fiches de l'annuaire emploient l'identifiant de la mairie.
    # Ce n'est pas une preuve d'existence d'un budget de CCAS autonome.
    ccas = {s: c for s, c in ccas.items() if s not in municipal}
    verifier(len(ccas) > 9000)
    contexte = comptes(ofgl, ccas, ancien.read_bytes() if ancien else None)
    verifier(len(contexte["communes"]) > 7000)
    contexte["sources"] = [dict(url=url, sha256=sha(b)) for url, b in ((OFGL, ofgl), (DILA, dila))]
    rattachements = {s: (c, "commune") for s, c in municipal.items() if c in codes}
    rattachements.update({s: (c, "ccas") for s, c in ccas.items()})
    historique = json.loads(ACTES.read_bytes()) if ACTES.exists() else {}
    actes = importer(fichiers, rattachements, {} if complet else historique)
    archiver(actes, historique)
    actes["catalogues"] = requetes
    actes["referentiels"] = [dict(url=url, sha256=sha(b)) for url, b in ((BANATIC, banatic), (DILA, dila))]
    for fichier, rapport in ((ACTES, actes), (COMPTES, contexte)):
        contenu = brut(rapport) + b"\n"
        if not fichier.exists() or fichier.read_bytes() != contenu:
            copie = fichier.with_suffix(".json.tmp")
            copie.write_bytes(contenu)
            copie.replace(fichier)
    print(len(actes["pistes"]), "pistes, états des CSV", dict(Counter(x["etat"] for x in actes["ressources"])))
    print(len(contexte["communes"]), "CCAS avec un agrégat annuel unique, hors dépenses de colis")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--controle-ofgl", type=Path, help="Comparer les montants 2025 au CSV historique local")
    cli.add_argument("--complet", action="store_true", help="Relire même les CSV inchangés")
    options = cli.parse_args()
    run(options.controle_ofgl, options.complet)
