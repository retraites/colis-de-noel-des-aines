"""Import national des comptes des CCAS et des délibérations sur les colis de Noël."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date as Jour
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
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
# Actes de toutes les années à lire. La liste ne fait que s'allonger.
RELEVE = RACINE / "data" / "actes-a-lire.json"
AN = 2025  # exercice des comptes et des paiements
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
REQUETES = [{"schema": "scdl/deliberations"}, {"q": "délibération CCAS"}, {"q": "délibérations conseil municipal"},
            {"q": "délibérations"}, {"q": "délibération"}, {"q": "actes CCAS"}, {"q": "actes réglementaires"}]
HOTES = {
    "data.ofgl.fr", "api-lannuaire.service-public.fr", "www.data.gouv.fr", "static.data.gouv.fr",
    "data.nantesmetropole.fr", "data.centrevaldeloire.fr", "download.data.grandlyon.com",
    "data.grandlyon.com", "data.capatlantique.fr", "data.coeurcotefleurie.org", "data.issy.com",
    "data.mulhouse-alsace.fr", "www.datasud.fr", "trouver.datasud.fr",
    "saint-louis-agglo.opendatasoft.com", "anglet-opendatapaysbasque.opendatasoft.com",
    "api-opendata.girondenumerique.fr", "data.paysdelaloire.fr", "data.grandpoitiers.fr",
    "data.haute-garonne.fr", "data.toulouse-metropole.fr", "opendata.lillemetropole.fr",
    "data.agglo-carene.fr", "data.saintnazaireagglo.fr", "datahub.bordeaux-metropole.fr",
    "data.agglo-montargoise.fr", "data.orleans-metropole.fr", "opendata.clermontmetropole.eu",
    "data.seineouest.fr", "data.tours-metropole.fr", "data.cannes.fr", "opendata.doubs.fr",
    "www.opendata56.fr", "data.evrycourcouronnes.fr", "grist.incubateur.anct.gouv.fr",
    "open-data-chelles.opendata.arcgis.com", "data.loire-atlantique.fr",
}
LIMITE = 58 * 1024**2
CODE = re.compile(r"(?:[0-9]{2}|2[AB])[0-9]{3}")
PIECE = re.compile(r"https://data\.megalis\.bretagne\.bzh/OpenData/([0-9]{9})/Deliberation/"
                   r"20[0-9]{2}/[0-9]{1,10}/[a-f0-9]{64}\.pdf")
RECIA = "6613f3093bc928f205e87a83"
PDF_RECIA = re.compile(r"https://publication-actes\.fr/OpenData/([0-9]{9})/Deliberation/"
                       r"20[0-9]{2}/[0-9]{1,10}/[a-f0-9]{64}\.pdf")
SCHEMA = "scdl-noel-v4"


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


def _permalien(url):
    # L'export technique Huwise conserve les noms de colonnes du schéma
    # au lieu de libellés locaux parfois variables d'une séance à la suivante.
    if re.fullmatch(r"https://[a-z0-9.-]+/api/explore/v2\.1/catalog/datasets/"
                    r"[a-zA-Z0-9_-]+/exports/csv\?use_labels=true", url):
        return url.split("?")[0]
    return url


def catalogue():
    fichiers, requetes = {}, []
    for params in REQUETES:
        ids = set()
        # Des jeux de même date peuvent se retrouver sur deux pages. Refaire
        # le parcours dans l'autre sens avec des frontières de page décalées.
        def pages():
            for ordre, taille in (("created", 100), ("-created", 93)):
                for page in range(1, 21):
                    url = scdl.API + "?" + urlencode(dict(params, sort=ordre, page_size=taille, page=page))
                    j = json.loads(lire(url))
                    yield j
                    if not j.get("next_page"):
                        break
                if len(ids) >= j["total"]:
                    break

        for j in pages():
            for jeu in j["data"]:
                if jeu["id"] in ids:
                    continue
                ids.add(jeu["id"])
                if jeu.get("archived") or not re.fullmatch("[a-f0-9]{24}", jeu["id"]):
                    continue
                for r in jeu["resources"]:
                    if (r.get("format") or "").lower() != "csv" or not re.fullmatch("[0-9a-f-]{36}", r["id"]):
                        continue
                    annees = [int(x) for x in re.findall(r"(?<!\d)20[0-9]{2}(?!\d)", r.get("title") or "")]
                    if not any(x >= AN for x in annees):
                        annees.extend(int(x) for x in re.findall(r"(?<!\d)20[0-9]{2}(?!\d)", jeu.get("title") or ""))
                    if annees and max(annees) < AN:
                        continue
                    fichiers.setdefault(r["id"], (jeu["id"], {**r, "url": _permalien(r["url"])}))
        verifier(len(ids) == j["total"] or ("q" in params and .95 * j["total"] <= len(ids) <= 1.05 * j["total"]))
        requetes.append(dict(url=scdl.API + "?" + urlencode(dict(params, sort="created", page_size=100)),
                             jeux=len(ids), totalAnnonce=j["total"]))
    verifier(any(jeu == scdl.MEGALIS for jeu, r in fichiers.values()))
    return fichiers, requetes


def noel_vise(titre, annee):
    """Noël d'un acte : l'année citée dans son objet, sinon celle de la séance."""
    cites = {int(a) for a in re.findall(r"\b20[0-9]{2}\b", scdl.normaliser(titre[:1600]))}
    if AN in cites and annee in (AN, AN + 1):
        return AN
    if annee in cites or not cites:
        return annee
    return max((a for a in cites if a < annee), default=None)


def indices(titre, noel):
    texte = scdl.normaliser(titre[:1600])
    if re.search(r"\b(?:paques|printemps|personnel|agents|enfants|scolaires?|11 novembre)\b", texte):
        return []
    fete = bool(re.search(r"\b(?:noel|fin d annee|fetes de fin)\b", texte))
    ages = bool(scdl.PUBLIC.search(texte))
    mixte = re.search(r"\b(?:repas|banquet|bons? d achat|cheques? cadeaux?|gouter)\b", texte)
    if not scdl.piste(titre) and not (mixte and scdl.SUPPORT.search(texte) and len(texte) <= 180):
        return []
    if not (fete or ages) or not noel:
        return []
    return [k for k, condition in (
        ("colis", scdl.SUPPORT.search(texte)), ("noel", fete), ("aines", ages),
        ("alimentaire", scdl.ALIMENT.search(texte) or "alimentaire" in texte),
        ("achat", re.search(r"\b(?:prix|prestataire|marche|cout|attribution|achat|commande|fourniture)\b", texte)),
        ("bilan", re.search(r"\b(?:bilan|execution|paiement|facture|depenses?)\b", texte)),
        ("perimetreMixte", mixte),
        ("anneeExplicite", re.search(rf"\b{noel}\b", texte)),
    ) if condition]


def extraire(data, jeu, rattachements, siren_jeu=None):
    lignes = scdl.lire_csv(data)
    champs = {scdl.normaliser(c).replace(" ", "_"): c for c in lignes.fieldnames or [] if c}

    def colonne(*noms):
        return next((champs[n] for n in noms if n in champs), None)
    objet = colonne("delib_objet", "objet_de_la_deliberation", "objet_deliberation", "objet_de_l_acte",
                    "acte_objet", "objet", "titre", "intitule_de_la_deliberation")
    date = colonne("delib_date", "date_de_la_deliberation", "date_du_conseil_municipal", "date_delib",
                   "date_deliberation", "date_d_adoption_de_la_deliberation", "date_d_adoption_de_l_acte",
                   "date_conseil_municipal", "date_de_seance", "acte_date", "date")
    org = colonne("coll_siret", "numero_de_siret", "siret", "siren", "siret_de_la_collectivite",
                  "code_siret_de_la_collectivite", "coll_siren")
    numero = colonne("delib_id", "numero_de_deliberation", "numero_deliberation", "num_delib",
                     "identifiant_de_la_deliberation", "identifiant_de_l_acte", "acte_id", "n_de_l_acte")
    doc = colonne("delib_url", "fichier_a_telecharger", "url_delib", "fichier_media", "acte_url",
                  "lien_vers_le_document_de_la_deliberation", "lien_vers_le_document_de_l_acte")
    if not objet or not date or (not org and not siren_jeu):
        return {"etat": "colonnesAbsentes"}, []
    stats, pistes = Counter(), []
    for ligne in lignes:
        stats["lignes"] += 1
        jour = scdl.date_iso(ligne.get(date))
        identifiant = (ligne.get(numero) or "").strip()
        if not jour and re.match(r"^2025[./_-][0-9]", identifiant):
            stats["anneeIdentifiant"] += 1
        elif not jour or not AN <= int(jour[:4]) <= Jour.today().year:
            # Les séances antérieures viennent du relevé historique.
            continue
        stats["periode"] += 1
        siren = re.sub(r"\s+", "", ligne.get(org) or "")
        if siren_jeu and (not siren or re.fullmatch(r"[0-9][,.][0-9]+[Ee]\+?13", siren)):
            # Ne jamais reconstruire les chiffres perdus d'un SIRET arrondi.
            # Le SIREN entier est explicitement donné par le portail producteur.
            if siren:
                arrondi = Decimal(siren.replace(",", "."))
                marge = Decimal(1).scaleb(arrondi.as_tuple().exponent) / 2
                if arrondi + marge < int(siren_jeu) * 100000 or arrondi - marge > int(siren_jeu) * 100000 + 99999:
                    continue
            siren = siren_jeu
        if siren_jeu and siren[:9] != siren_jeu:
            continue
        if not re.fullmatch(r"[0-9]{9}(?:[0-9]{5})?", siren) or siren[:9] not in rattachements:
            continue
        code, entite = rattachements[siren[:9]]
        stats["rattachees"] += 1
        titre = ligne.get(objet) or ""
        noel = noel_vise(titre, int(jour[:4]) if jour else AN)
        signaux = indices(titre, noel)
        if not signaux:
            continue
        if not jour:
            signaux.append("anneeIdentifiant")
        reference = scdl.normaliser(ligne.get(numero)) or scdl.normaliser(titre)
        ident = "scdl-" + sha(brut([code, entite, jour, reference]))[:24]
        source = "https://www.data.gouv.fr/datasets/" + jeu
        piece = ((ligne.get(doc) or "").split("|")[0]).strip()
        lien = PDF_RECIA.fullmatch(piece) if jeu == RECIA else PIECE.fullmatch(piece)
        url = piece if lien and lien[1] == siren[:9] else source
        pistes.append(dict(id=ident, code=code, annee=noel, date=jour, organisme=entite,
                           indices=signaux, url=url, source=source))
    return {"etat": "lu", **stats}, pistes


def importer(fichiers, rattachements, historique, force=False):
    # La clé de reprise dépend également des correspondances et des règles.
    base = sha(brut([SCHEMA, rattachements]))
    precedents = {s["id"]: s for s in historique.get("ressources", [])}
    # Un retrait du catalogue ou un changement d'identité du producteur
    # demande une vérification distincte d'une panne de téléchargement.
    for ident, precedent in precedents.items():
        if precedent.get("jeu") == scdl.MEGALIS:
            verifier(ident in fichiers and fichiers[ident][0] == scdl.MEGALIS)
    par_source = defaultdict(list)
    for piste in historique.get("pistes", []):
        par_source[piste["ressource"]].append(piste)

    def traiter(item):
        ident, (jeu, r) = item
        ancien = precedents.get(ident, {})
        cle = sha(brut([base, jeu, r["url"], r.get("last_modified"), r.get("checksum")]))
        info = dict(id=ident, revision=cle, jeu=jeu)
        if (not force and ancien.get("revision") == cle and ancien.get("etat") in ("lu", "colonnesAbsentes")
                and r.get("last_modified") and not ancien.get("doublons")):
            return ancien, par_source[ident]
        if urlsplit(r["url"]).netloc not in HOTES or not r["url"].startswith("https://"):
            return dict(info, etat="horsHotes"), []
        if (r.get("filesize") or 0) > LIMITE:
            return dict(info, etat="tropGrand"), []
        try:
            b = lire(r["url"])
            id_portail = re.fullmatch(r"https://(?:data\.(?:capatlantique|saintnazaireagglo|agglo-carene|"
                                       r"nantesmetropole)\.fr/api/explore/v2\.1/catalog/datasets/|"
                                       r"api-opendata\.girondenumerique\.fr/datasets/)"
                                       r"([0-9]{9})(?:[0-9]{5})?[_/-].*", r["url"])
            meta, pistes = extraire(b, jeu, rattachements, id_portail[1] if id_portail else None)
            for piste in pistes:
                piste["ressource"] = ident
            return dict(info, sha256=sha(b), **meta), pistes
        except (OSError, ValueError, UnicodeError, csv.Error, EOFError) as erreur:
            if jeu == scdl.MEGALIS:
                # Conserver uniquement un relevé antérieur contrôlé pour le
                # même UUID. Ne pas considérer une disparition ou un rejet
                # du fichier comme une révision du contenu.
                temporaire = isinstance(erreur, OSError) and (not isinstance(erreur, HTTPError)
                             or erreur.code in (408, 425, 429) or 500 <= erreur.code <= 599)
                if (temporaire and ancien.get("jeu") == jeu and ancien.get("etat") in ("lu", "aRetenter")
                        and ancien.get("rattachees", 0) > 10000 and not ancien.get("doublons")
                        and re.fullmatch("[a-f0-9]{64}", ancien.get("sha256", ""))
                        and re.fullmatch("[a-f0-9]{64}", ancien.get("revision", ""))):
                    return dict(ancien, etat="aRetenter", reemploi="indisponibiliteTemporaire"), par_source[ident]
                return dict(info, etat="indisponible"), []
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
    # L'export d'une année qui commence est court. Un export déjà relevé en
    # entier ne peut en revanche ni disparaître ni fondre.
    complets = {r["id"] for r in data if r["jeu"] == scdl.MEGALIS and r.get("rattachees", 0) > 10000
                and (r["etat"] == "lu" or r.get("reemploi") == "indisponibiliteTemporaire")}
    verifier(complets and complets >= {i for i, r in precedents.items() if r.get("jeu") == scdl.MEGALIS
                                       and r.get("rattachees", 0) > 10000})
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


def completer(releve, pistes, campagnes):
    """Ajouter à la liste de lecture les actes que le registre ne cite pas encore."""
    connus = {a["url"] for a in releve} | {s["url"].partition("#")[0] for c in campagnes for s in c["sources"]}
    suite = list(releve)
    for p in sorted(pistes, key=lambda p: (p["date"] or "", p["id"])):
        if p["date"] and PIECE.fullmatch(p["url"]) and p["url"] not in connus:
            connus.add(p["url"])
            # L'objet de l'acte peut nommer quelqu'un. Il n'est pas repris.
            suite.append(dict(code=p["code"], year=p["annee"], organisme=p["organisme"].upper(),
                              titre="Délibération sur les colis de Noël ou des aînés",
                              url=p["url"], date=p["date"], numero=""))
    return suite


def verifier_releve(avant, apres):
    """Seuls des ajouts à la fin sont admis, sous une forme qui ne reprend aucun texte libre."""
    verifier(apres[:len(avant)] == avant and len({a["url"] for a in apres}) == len(apres))
    for a in apres[len(avant):]:
        piste = dict(a, annee=a["year"], id="")
        verifier(CODE.fullmatch(a["code"]) and type(a["year"]) is int and scdl.date_iso(a["date"]) == a["date"]
                 and 0 <= int(a["date"][:4]) - a["year"] <= 20 and a["organisme"] in ("COMMUNE", "CCAS")
                 and completer([], [piste], []) == [a])


def run(ancien=None, complet=False, actes_seuls=False):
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
    actes = importer(fichiers, rattachements, historique, force=complet)
    for r in actes["ressources"]:
        if r.get("reemploi"):
            print("Réemploi temporaire du CSV Mégalis déjà contrôlé", r["id"], r["sha256"])
    archiver(actes, historique)
    actes["catalogues"] = requetes
    actes["referentiels"] = [dict(url=url, sha256=sha(b)) for url, b in ((BANATIC, banatic), (DILA, dila))]
    releve = json.loads(RELEVE.read_bytes())
    suite = completer(releve, actes["pistes"], json.loads((PUBLIC / "campagnes.json").read_bytes()))
    # L'index public ne sert qu'aux paiements. Il garde le seul exercice des comptes.
    actes["pistes"] = [p for p in actes["pistes"] if p["annee"] == AN]
    sorties = {ACTES: brut(actes), COMPTES: brut(contexte),
               RELEVE: json.dumps(suite, ensure_ascii=False, separators=(",", ":")).encode()}
    for fichier, contenu in sorties.items():
        if actes_seuls and fichier == COMPTES:
            continue
        contenu += b"\n"
        if not fichier.exists() or fichier.read_bytes() != contenu:
            copie = fichier.with_suffix(".json.tmp")
            copie.write_bytes(contenu)
            copie.replace(fichier)
    print(len(suite) - len(releve), "actes ajoutés à la lecture, états des CSV",
          dict(Counter(x["etat"] for x in actes["ressources"])))
    print(len(contexte["communes"]), "CCAS avec un agrégat annuel unique, hors dépenses de colis")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--controle-ofgl", type=Path, help="Comparer les montants 2025 au CSV historique local")
    cli.add_argument("--complet", action="store_true", help="Relire même les CSV inchangés")
    cli.add_argument("--actes-seuls", action="store_true", help="Ne mettre à jour que les pistes des actes")
    options = cli.parse_args()
    run(options.controle_ofgl, options.complet, options.actes_seuls)
