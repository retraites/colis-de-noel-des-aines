#!/usr/bin/env python3
"""Recense les avis collectifs de colis pour les aînés en gardant chaque numéro BOAMP.

python collecter_boamp.py --registre marches.json --sortie resultat.json
La sélection territoriale s’appuie sur BANATIC et sur les acheteurs explicitement communaux.
"""

import argparse
import concurrent.futures
import csv
import gzip
import hashlib
import io
import json
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path


API = "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp"
BANATIC = (
    "https://www.data.gouv.fr/api/1/datasets/r/5d3cfdd0-00de-43fe-a5db-dffeacec6fc7"
)
SUPPORTS = (
    "colis",
    "paniers",
    "panier",
    "coffret",
    "coffrets",
    "corbeille",
    "corbeilles",
    "ballotin",
    "ballotins",
    "cabas",
)
CHAMPS = "idweb,objet,nomacheteur,dateparution,code_departement,nature_libelle,url_avis,donnees"


def norme(v):
    n = unicodedata.normalize("NFKD", str(v or "").lower().replace("œ", "oe"))
    return " ".join(
        re.findall(r"[a-z0-9]+", "".join(c for c in n if not unicodedata.combining(c)))
    )


def obtenir(url, cle, p):
    path = p.cache / cle if p.cache else None
    if (
        path
        and path.is_file()
        and time.time() - path.stat().st_mtime < p.cache_heures * 3600
    ):
        return path.read_bytes()
    limite = p.mio_par_lot * 1024**2
    for n in range(2):
        try:
            request = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Panier-public/1.0 (recensement BOAMP)",
                    "Accept-Encoding": "gzip",
                },
            )
            restant = p.fin - time.monotonic()
            if restant <= 0:
                raise TimeoutError("durée du passage atteinte")
            with urllib.request.urlopen(request, timeout=min(52, restant)) as response:
                data = response.read(limite + 1)
            if len(data) > limite:
                raise ValueError("limite de taille du lot atteinte")
            if data.startswith(b"\x1f\x8b"):
                data = gzip.GzipFile(fileobj=io.BytesIO(data)).read(limite + 1)
            if len(data) > limite:
                raise ValueError("limite de taille décompressée du lot atteinte")
            if path:
                tmp = path.with_suffix(path.suffix + ".tmp")
                tmp.write_bytes(data)
                tmp.replace(path)
            return data
        except (OSError, EOFError) as e:
            if n or getattr(e, "code", 500) < 500 and getattr(e, "code", None) != 429:
                raise


def requetes(debut, fin):
    termes = "(" + " OR ".join(f'search(objet,"{k}")' for k in SUPPORTS) + ")"
    for an in range(debut.year, fin.year + 1, 3):
        a, b = max(debut, date(an, 1, 1)), min(fin, date(an + 2, 12, 31))
        where = f"{termes} AND dateparution >= date'{a}' AND dateparution <= date'{b}'"
        url = (
            API
            + "/exports/json?"
            + urllib.parse.urlencode({"where": where, "select": CHAMPS, "limit": -1})
        )
        yield a, b, url


def charger_lot(q, p):
    a, b, url = q
    details = {"debut": str(a), "fin": str(b), "url": url}
    try:
        raw = obtenir(url, f"boamp-{a}-{b}.json", p)
        rows = json.loads(raw)
        if not isinstance(rows, list):
            raise ValueError("format inattendu")
        details.update(
            etat="parcouru", avis=len(rows), sha256=hashlib.sha256(raw).hexdigest()
        )
        return rows, details
    except (OSError, ValueError, EOFError) as e:
        return [], {**details, "etat": "échec", "erreur": str(e)[:230]}


def liste(v):
    return v if isinstance(v, list) else [v] if v is not None else []


def valeur(v):
    if isinstance(v, str):
        return v.strip()
    if isinstance(v, dict):
        return valeur(v.get("#text"))
    return ""


def champ(obj, *cles):
    for key in cles:
        if isinstance(obj, list):
            obj = next(iter(obj), {})
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj


def textes(v, bornes=30000):
    result = []

    def visiter(noeud):
        if isinstance(noeud, str):
            result.append(noeud)
        elif isinstance(noeud, list):
            for k in noeud:
                visiter(k)
        elif isinstance(noeud, dict):
            for k, x in noeud.items():
                if not k.startswith("@"):
                    visiter(x)

    visiter(v)
    return " ".join(result)[:bornes]


def contexte(d):
    nom = ville = siret = postal = ""
    sujets = []
    groupe = False
    if "FNSimple" in d:
        racine = d["FNSimple"]
        org = racine.get("organisme", {})
        nom, val_v, val_s = (
            org.get("nomOfficiel"),
            org.get("ville"),
            org.get("codeIdentificationNational"),
        )
        ville, siret = valeur(val_v), valeur(val_s)
        postal = champ(org, "cp")
        groupe = "oui" in (org.get("grpCommandes") or {})
        for section in racine.values():
            marche = champ(section, "natureMarche")
            if isinstance(marche, dict):
                sujets.extend([marche.get("intitule"), marche.get("description")])
    elif "MAPA" in d:
        racine = d["MAPA"]
        org = racine.get("organisme", {})
        nom = champ(org, "acheteurPublic")
        ville = champ(org, "adr", "ville")
        siret = champ(org, "siret")
        postal = champ(org, "adr", "cp")
        for section in racine.values():
            sujets.extend(
                [
                    champ(section, "description", "objet"),
                    champ(section, "caracteristiques", "principales"),
                    champ(section, "caracteristiques", "quantites"),
                ]
            )
    elif "IDENTITE" in d:
        org = d["IDENTITE"]
        nom = champ(org, "DENOMINATION")
        ville = champ(org, "VILLE")
        siret = champ(org, "SIRET")
        postal = champ(org, "CP")
        marche = d.get("OBJET")
        groupe = "AGIT_POUR_AUTRE_COMPTE_OUI" in (org or {})
        if isinstance(marche, dict):
            sujets.extend(
                [
                    marche.get("OBJET_COMPLET"),
                    marche.get("TITRE_MARCHE"),
                    marche.get("CARACTERISTIQUES"),
                    marche.get("LOTS"),
                ]
            )
    elif "EFORMS" in d:
        body = next(iter(d["EFORMS"].values()), {})
        parties = liste(body.get("cac:ContractingParty"))
        groupe = len(parties) > 1
        id_acheteur = valeur(
            champ(parties, "cac:Party", "cac:PartyIdentification", "cbc:ID")
        )
        for ext in liste(champ(body, "ext:UBLExtensions", "ext:UBLExtension")):
            orgas = champ(
                ext,
                "ext:ExtensionContent",
                "efext:EformsExtension",
                "efac:Organizations",
                "efac:Organization",
            )
            for ent in liste(orgas):
                soc = champ(ent, "efac:Company")
                ident = valeur(champ(soc, "cac:PartyIdentification", "cbc:ID"))
                if id_acheteur and ident == id_acheteur:
                    nom = champ(soc, "cac:PartyName", "cbc:Name")
                    ville = champ(soc, "cac:PostalAddress", "cbc:CityName")
                    siret = champ(soc, "cac:PartyLegalEntity", "cbc:CompanyID")
                    postal = champ(soc, "cac:PostalAddress", "cbc:PostalZone")
        for niveau in [body] + liste(body.get("cac:ProcurementProjectLot")):
            marche = champ(niveau, "cac:ProcurementProject")
            if isinstance(marche, dict):
                sujets.extend([marche.get("cbc:Name"), marche.get("cbc:Description")])
    return (
        valeur(nom),
        valeur(ville),
        valeur(siret),
        valeur(postal),
        groupe,
        [textes(k) for k in sujets if k],
    )


SUPPORT = re.compile(r"\b(?:colis|paniers?|corbeilles?|coffrets?|ballotins?|cabas)\b")
PUBLIC = re.compile(
    r"\b(?:aines?|ainees?|seniors?|personnes agees?|personnes retraitees?|retraites|retraitees|troisieme age|3e(?:me)? age|(?:plus de|au moins) (?:6[0-9]|[7-9][0-9]) ans|(?:6[0-9]|[7-9][0-9]) ans et plus)\b"
)
FETE = re.compile(
    r"\b(?:noel|fetes|fin d annee|festifs?|nouvel an|paques|chocolats?|gourmand[es]*|gourmets?|gastronomiques?)\b"
)
HORS = re.compile(
    r"\b(?:courriers?|postaux|postales?|affranchissement|coffrets? electriques?|basket ball|panier repas scolaire|cuisson|coffrets? de branchement)\b"
)
NON_ALIMENT = re.compile(
    r"\b(?:beaute|cosmetiques?|hygiene|savons?|parfums?|produits de bain|colis bien etre|colis de jeux)\b"
)
ALIMENT = re.compile(
    r"\b(?:alimentaires?|alimentation|gastronomiques?|gourmets?|gourmands?|gourmandises?|sale[s]? sucre[s]?|chocolats?|confiseries?|denrees|repas|produits du terroir|salaisons?|biscuits?|boissons?)\b"
)
ORDINAIRE = re.compile(
    r"\b(?:hebdomadaires?|repas a domicile|banque alimentaire|aide alimentaire|panier repas|paniers repas|portage de repas|urgences? alimentaires?)\b"
)


def signal(titre, descriptions):
    t = norme(titre)
    if not SUPPORT.search(t):
        return None
    if HORS.search(t) and not FETE.search(t):
        return None
    if NON_ALIMENT.search(t) and not ALIMENT.search(t):
        return None
    descr = norme(" ".join(descriptions))
    if NON_ALIMENT.search(descr) and not ALIMENT.search(t + " " + descr):
        return None
    for pos, s in enumerate([titre] + [titre + " " + v for v in descriptions]):
        chaine = norme(s)
        for m in SUPPORT.finditer(chaine):
            volet = chaine[max(0, m.start() - 235) : m.end() + 235]
            if not PUBLIC.search(volet):
                continue
            if (ORDINAIRE.search(volet) or HORS.search(volet)) and not FETE.search(
                volet
            ):
                continue
            return "Objet de l’avis" if pos == 0 else "Objet et description de l’achat"
    return None


MUNICIPAL = re.compile(
    r"^(?:(?:commune|ville|mairie)(?: nouvelle)?|ccas|c c a s|centre communal d action sociale|centre communal action sociale|ctre communal action sociale|ctre com action sociale|centre d action sociale de la ville)(?: |$)"
)
SUPRA = re.compile(
    r"\b(?:communaute|intercommunal\w*|agglomeration|metropole|groupement|syndicat|departement|region|comite social|comite des oeuvres|hospitalier)\b"
)


def nom_ville(n):
    n = re.sub(r"\bcedex(?: \d+)?$", "", norme(n)).strip()
    return re.sub(r"(?:^\d{5}\s+|\s+\d{5}$)", "", n).strip()


def departement(code):
    return code[:3] if code.startswith(("97", "98")) else code[:2]


def referentiel(raw, communes):
    texte = (
        raw.decode("cp1252")
        if not raw.startswith(b"\xef\xbb\xbf")
        else raw.decode("utf-8-sig")
    )
    etabs = {}
    liste_communes = {}
    for r in csv.DictReader(io.StringIO(texte), delimiter=";"):
        code = r["Code INSEE de la commune"]
        etabs[r["Siren"]] = code
        liste_communes[code] = (r["Nom de la commune"], departement(code))
    if len(etabs) < 30000:
        raise ValueError("Correspondance BANATIC incomplète")
    if communes and communes.is_file():
        reference = json.loads(communes.read_bytes())
        liste_communes = {code: (nom, dep) for code, nom, dep, *_ in reference}
        etabs = {s: c for s, c in etabs.items() if c in liste_communes}
    noms = defaultdict(set)
    for code, (nom, dep) in liste_communes.items():
        noms[(dep, nom_ville(nom))].add(code)
    return etabs, liste_communes, noms


def retirer_prefixe(n):
    fin = MUNICIPAL.sub("", n, count=1).strip()
    fin = re.sub(r"^(?:ccas |c c a s )", "", fin)
    fin = re.sub(r"^(?:de la ville|de la commune|ville|commune)\s+", "", fin)
    if fin.startswith("des "):
        fin = "les " + fin[4:]
    elif fin.startswith("du "):
        fin = "le " + fin[3:]
    else:
        fin = re.sub(r"^(?:de|d) ", "", fin)
    return nom_ville(fin)


def identite(nom, ville, siret, postal, departements, groupe, ref, assoc):
    sr, communes, noms = ref
    acheteur = norme(nom)
    if groupe or SUPRA.search(acheteur):
        return None, "opérateur ou groupement supracommunal"
    no = re.sub(r"\s+", "", siret)
    code = sr.get(no[:9]) if re.fullmatch(r"\d{9}(?:\d{5})?", no) else None
    departements = {str(d).upper().zfill(2) for d in liste(departements) if d}
    departements = {
        dict(zip(("20A", "20B"), ("2A", "2B"))).get(d, d) for d in departements
    }
    cp = re.fullmatch(r"\s*(\d{5})\s*", postal or "")
    dep_cp = departement(cp.group(1)) if cp else None
    if dep_cp and dep_cp in departements and len(departements) > 1:
        departements = {dep_cp}
    if code:
        if departements and communes[code][1] not in departements:
            return None, "département discordant"
        return code, "SIREN municipal BANATIC"
    if no in assoc and len(assoc[no]) == 1 and MUNICIPAL.match(acheteur):
        code = next(iter(assoc[no]))
        if not departements or communes[code][1] in departements:
            return code, "SIRET d’acheteur communal déjà rattaché dans le registre"
    if not MUNICIPAL.match(acheteur) or len(departements) != 1:
        return None, "acheteur ou département insuffisamment identifié"
    dp = next(iter(departements))
    cible = retirer_prefixe(acheteur)
    direct = noms.get((dp, cible), set())
    ville_explicite = nom_ville(ville)
    adresse = noms.get((dp, ville_explicite), set())
    if len(direct) == 1 and (not adresse or adresse == direct):
        return next(iter(direct)), "Nom communal exact et unique dans le département"
    if (
        len(adresse) == 1
        and cible
        and re.sub(r"^(?:le|la|les|l) ", "", cible)
        == re.sub(r"^(?:le|la|les|l) ", "", ville_explicite)
    ):
        return next(
            iter(adresse)
        ), "Nom et adresse municipale concordants dans le département"
    if not cible and len(adresse) == 1:
        return next(
            iter(adresse)
        ), "Entité communale explicite et ville exacte dans le département"
    return None, "nom d’acheteur non univoque"


def registre_connu(path, communes):
    ids = set()
    siret = defaultdict(set)
    couples = set()
    if path:
        for row in json.loads(path.read_bytes()):
            idr = str(row.get("id") or "")
            if idr.startswith("boamp-"):
                ids.add(idr.removeprefix("boamp-"))
            for s in row.get("sources", []):
                url = urllib.parse.unquote(str(s.get("url") or ""))
                if not re.search(
                    r"(?:^|\.)boamp\.fr$", urllib.parse.urlsplit(url).hostname or ""
                ):
                    continue
                if m := re.search(
                    r"(?:idweb[ =:\"]+|/)(\d{2}-\d{1,8})(?!\d)", url, re.I
                ):
                    ids.add(m.group(1))
            code = row.get("code")
            org = norme(row.get("org"))
            if code not in communes:
                continue
            if row.get("year"):
                couples.add((code, int(row["year"])))
            if m := re.match(r"decp-(\d{14})", idr):
                if MUNICIPAL.match(org) and not SUPRA.search(org):
                    siret[m.group(1)].add(code)
    return ids, siret, couples


def run(p):
    if p.cache:
        p.cache.mkdir(parents=True, exist_ok=True)
    p.fin = time.monotonic() + p.budget_secondes
    ref = referentiel(obtenir(BANATIC, "banatic.csv", p), p.communes)
    connus, assoc, couples = registre_connu(p.registre, ref[1])
    compte = Counter()
    rejets = Counter()
    vus = set()
    lots = []
    pistes = []
    with concurrent.futures.ThreadPoolExecutor(p.travailleurs) as pool:
        for rows, bilan in pool.map(
            lambda q: charger_lot(q, p), requetes(p.debut, p.jusquau)
        ):
            lots.append(bilan)
            for row in rows:
                ident = row.get("idweb") or ""
                titre = row.get("objet") or ""
                jour = (row.get("dateparution") or "")[:10]
                if not re.fullmatch(r"\d{2}-\d+", ident) or not re.fullmatch(
                    r"\d{4}-\d{2}-\d{2}", jour
                ):
                    compte["avis_sans_identifiant_ou_date"] += 1
                    continue
                if ident in vus:
                    compte["doublons_numero"] += 1
                    continue
                vus.add(ident)
                if ident in connus:
                    compte["avis_du_registre_retrouves"] += 1
                    continue
                try:
                    d = (
                        json.loads(row["donnees"])
                        if isinstance(row.get("donnees"), str)
                        else (row.get("donnees") or {})
                    )
                    org, ville, siret, postal, groupe, descriptions = contexte(d)
                except (ValueError, TypeError, AttributeError):
                    compte["erreurs_de_structure"] += 1
                    org, ville, siret, postal, groupe, descriptions = (
                        "",
                        "",
                        "",
                        "",
                        False,
                        [],
                    )
                raison = signal(titre, descriptions)
                if not raison:
                    compte["sans_indice_senior_pertinent"] += 1
                    continue
                acheteur = org or row.get("nomacheteur") or ""
                code, methode = identite(
                    acheteur,
                    ville,
                    siret,
                    postal,
                    row.get("code_departement"),
                    groupe,
                    ref,
                    assoc,
                )
                if not code:
                    rejets[methode] += 1
                    continue
                an = int(jour[:4])
                commune = ref[1][code][0]
                pistes.append(
                    {
                        "id": ident,
                        "code": code,
                        "annee": an,
                        "titre": " ".join(titre.split())[:1100],
                        "url": "https://www.boamp.fr/pages/avis/?q=idweb:" + ident,
                        "editeur": "DILA · BOAMP",
                        "acheteur": " ".join(acheteur.split())[:210],
                        "commune": commune,
                        "date": jour,
                        "nature": row.get("nature_libelle"),
                        "rattachement": methode,
                        "fondement": raison,
                        "exercice_deja_au_registre": (code, an) in couples,
                    }
                )
    pistes.sort(key=lambda r: (r["code"], r["annee"], r["date"], r["id"]))
    aggregat = Counter((r["code"], r["annee"]) for r in pistes)
    result = {
        "version": 1,
        "releve": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "periode": [str(p.debut), str(p.jusquau)],
        "source": {
            "id": "boamp",
            "nom": "Bulletin officiel des annonces des marchés publics",
            "editeur": "Direction de l’information légale et administrative",
            "url": "https://www.boamp.fr/explore/dataset/boamp/",
            "api": API,
        },
        "parametres": {
            "champs": CHAMPS,
            "mots_objet": SUPPORTS,
            "reference_geographique": BANATIC,
            "fichier_registre": p.registre.name if p.registre else None,
            "mio_par_lot": p.mio_par_lot,
            "budget_secondes": p.budget_secondes,
        },
        "methode": "Recherche sur l’objet des avis puis vérification du voisinage entre le colis et le public senior dans l’objet ou la description. Le numéro BOAMP identifie une pièce. L’année est celle de la publication, une procédure peut donner lieu à plusieurs avis et un avis ne démontre ni distribution ni montant payé. Les organismes et noms de communes ambigus et les groupements détectés sont écartés.",
        "requetes": lots,
        "bilan": {
            **compte,
            "avis_bruts": sum(v.get("avis", 0) for v in lots),
            "numeros_uniques": len(vus),
            "references_boamp_du_registre": len(connus),
            "lots_en_echec": sum(b["etat"] != "parcouru" for b in lots),
            "rattachements_ecartes": dict(rejets),
            "pistes_nouvelles": len(pistes),
            "communes": len({r["code"] for r in pistes}),
            "communes_annees": len(aggregat),
            "pistes_sur_exercice_deja_connu": sum(
                r["exercice_deja_au_registre"] for r in pistes
            ),
            "couples_avec_plusieurs_nouveaux_avis": sum(
                v > 1 for v in aggregat.values()
            ),
        },
        "pistes": pistes,
    }
    temp = p.sortie.with_suffix(p.sortie.suffix + ".tmp")
    temp.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    temp.replace(p.sortie)
    print(json.dumps(result["bilan"], ensure_ascii=False))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--registre", type=Path)
    ap.add_argument("--communes", type=Path)
    ap.add_argument("--sortie", type=Path, default=Path("resultat.json"))
    ap.add_argument("--debut", type=date.fromisoformat, default=date(2008, 1, 1))
    ap.add_argument("--jusquau", type=date.fromisoformat, default=date.today())
    ap.add_argument("--cache", type=Path)
    ap.add_argument("--cache-heures", type=float, default=12)
    ap.add_argument("--mio-par-lot", type=int, default=32)
    ap.add_argument("--budget-secondes", type=int, default=300)
    ap.add_argument("--travailleurs", type=int, default=4, choices=range(1, 7))
    args = ap.parse_args()
    if args.debut > args.jusquau or min(args.mio_par_lot, args.budget_secondes) < 1:
        ap.error("bornes invalides")
    if args.communes is None and args.registre:
        args.communes = args.registre.parent / "communes.json"
    run(args)
