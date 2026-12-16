#!/usr/bin/env python3
"""Balaye les objets de délibérations SCDL, par commune et année, sans clé API.

python collecter_scdl.py --sortie resultat.json --annee-min 2008 --annee-max 2026
--cache est facultatif. --cache-heures 0 force un nouvel appel aux producteurs.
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
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path


API = "https://www.data.gouv.fr/api/1/datasets/"
BANATIC = API + "r/5d3cfdd0-00de-43fe-a5db-dffeacec6fc7"
POITIERS = "https://data.grandpoitiers.fr/data-fair/api/v1/datasets/deliberations-communes/lines"
MEGALIS = "60645c94e2bfd21cdc16c0be"
AGENT = "Panier-public/1.0 (recherche sur les deliberations publiques)"
EOF_ERROR = (OSError, ValueError, UnicodeError, csv.Error, EOFError)


def normaliser(texte):
    n = unicodedata.normalize("NFKD", str(texte or "").casefold().replace("œ", "oe"))
    n = "".join(c for c in n if not unicodedata.combining(c))
    return " ".join(re.findall(r"[a-z0-9]+", n))


def decoder(data):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16").lstrip("\ufeff")
    try:
        return data.decode("utf-8-sig").lstrip("\ufeff")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace").lstrip("\ufeff")


def lire_csv(data):
    contenu = decoder(data).lstrip("\r\n")
    premiere = contenu.split("\n", 1)[0]
    sep = max((",", ";", "\t"), key=premiere.count)
    lecteur = csv.DictReader(io.StringIO(contenu, newline=""), delimiter=sep)
    return lecteur


def obtenir(url, cle, p):
    if not url.startswith(("https://", "http://")):
        raise ValueError("URL HTTP(S) absente")
    en_cache = p.cache / cle if p.cache else None
    if (
        en_cache
        and en_cache.exists()
        and p.cache_heures > 0
        and time.time() - en_cache.stat().st_mtime < 3600 * p.cache_heures
    ):
        return en_cache.read_bytes()
    limite = p.mio_par_fichier * 1024 * 1024
    dernier = None
    for _ in range(2):
        temps = p.fin - time.monotonic()
        if temps <= 0:
            raise TimeoutError("budget du passage épuisé")
        request = urllib.request.Request(
            url, headers={"User-Agent": AGENT, "Accept-Encoding": "gzip"}
        )
        try:
            with urllib.request.urlopen(request, timeout=min(24, temps)) as res:
                b = res.read(limite + 1)
            if len(b) > limite:
                raise ValueError("taille supérieure à la borne de lecture")
            if b.startswith(b"\x1f\x8b"):
                b = gzip.GzipFile(fileobj=io.BytesIO(b)).read(limite + 1)
            if len(b) > limite:
                raise ValueError("taille décompressée supérieure à la borne de lecture")
            if en_cache:
                tmp = en_cache.with_suffix(en_cache.suffix + ".tmp")
                tmp.write_bytes(b)
                tmp.replace(en_cache)
            return b
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            dernier = e
            if (
                isinstance(e, urllib.error.HTTPError)
                and e.code < 500
                and e.code not in (408, 429)
            ):
                raise
    raise dernier


def date_iso(val):
    v = str(val or "").strip()
    if not v:
        return None
    for pattern in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d.%m.%Y"):
        try:
            return datetime.strptime(v[:10], pattern).date().isoformat()
        except ValueError:
            pass
    return None


SUPPORT = re.compile(
    r"\b(?:colis|paniers?|coffrets?|corbeilles?|ballotins?|pochettes?|cabas|sachets?)\b"
)
PUBLIC = re.compile(
    r"\b(?:aines?|ainees?|seniors?|personnes agees?|anciens|retraites?|retraitees?|ehpad)\b"
)
FETE = re.compile(
    r"\b(?:noel|fetes|fin d annee|fin d annees|nouvel an|reveillon|festif[s]?|festive[s]?|paques)\b"
)
ALIMENT = re.compile(
    r"\b(?:gourmand[es]*|gourmet[s]?|chocolats?|gastronomiqu[es]*|produits du terroir)\b"
)
EXCLUS = re.compile(
    r"\b(?:arbre de noel du personnel|personnel communal|agents municipaux|agents de la ville|ecoliers|enfants des agents|cheques? cadeaux?|bons? d achat|coffret electrique|panier repas scolaire)\b"
)


def piste(texte):
    # Certains producteurs placent le texte entier dans le champ objet. Examiner les
    # termes voisins évite de rapprocher deux interventions sans rapport.
    t = normaliser(texte[:1600])
    resultat = None
    for m in SUPPORT.finditer(t):
        voisin = t[max(0, m.start() - 110) : m.end() + 110]
        if EXCLUS.search(voisin):
            continue
        age, fete, aliment = (
            bool(PUBLIC.search(voisin)),
            bool(FETE.search(voisin)),
            bool(ALIMENT.search(voisin)),
        )
        if age and (fete or aliment):
            return "Colis ou coffret destiné aux aînés"
        if age or fete or aliment:
            resultat = "Public, occasion ou contenu à vérifier"
    if resultat:
        return resultat
    if (
        re.search(r"\bcadeau(?:x)?\b", t)
        and PUBLIC.search(t)
        and FETE.search(t)
        and not EXCLUS.search(t)
    ):
        return "Cadeau de fêtes aux aînés, contenu à vérifier"
    return None


def issuers(data):
    siren = {}
    noms = defaultdict(set)
    for r in lire_csv(data):
        code = r["Code INSEE de la commune"]
        ident = r["Siren"].strip()
        if re.fullmatch(r"(?:\d{5}|2[AB]\d{3})", code) and re.fullmatch(
            r"\d{9}", ident
        ):
            siren[ident] = code
            noms[normaliser(r["Nom de la commune"])].add(code)
    if len(siren) < 30000:
        raise ValueError("correspondance BANATIC incomplète")
    return siren, noms


def rattacher(collectivite, siret, titre_jeu, siren, noms, editeur=""):
    siret = re.sub(r"\s+", "", siret)
    if re.fullmatch(r"\d{9}(?:\d{5})?", siret):
        code = siren.get(siret[:9])
        if code:
            return code, "SIREN municipal BANATIC"
    entite = normaliser(collectivite)
    # Les EPCI et les conseils départementaux ou régionaux siègent dans une ville
    # sans être l'émetteur municipal. Aucune attribution au siège ou au code postal.
    motif = r"^(?:ccas|centre communal d action sociale|mairie|ville|commune)(?: de la commune| de la ville)?(?: de | d | du | des | )(.+)$"
    m = re.match(motif, entite)
    if m:
        poss = noms.get(m.group(1), set())
        if len(poss) == 1:
            return next(iter(poss)), "Nom institutionnel explicite et unique BANATIC"
    # Le jeu écrit parfois simplement le nom de la commune ou CCAS. Exiger une
    # attribution explicite et univoque dans le titre officiel du même jeu.
    titre = normaliser(titre_jeu)
    for etiquette in (
        "ccas de la commune de ",
        "ccas de la ville de ",
        "ccas de ",
        "commune de ",
        "ville de ",
    ):
        if etiquette not in titre:
            continue
        suffixe = titre.split(etiquette, 1)[1]
        suffixe = re.split(
            r" (?:en (?:19|20)\d\d|de (?:19|20)\d\d|sur la periode|pour la periode)\b",
            suffixe,
            1,
        )[0]
        poss = noms.get(suffixe, set())
        if len(poss) == 1 and (
            entite == suffixe or entite in ("ccas", "mairie", "commune", "ville")
        ):
            return next(iter(poss)), "Nom communal concordant avec l’intitulé du jeu"
    # Lorsque le producteur publie pour sa propre commune, le nom officiel doit
    # être exact, unique et présent soit dans l'intitulé de la ressource, soit
    # comme émetteur de la ligne. Les jeux des EPCI restent exclus de ce repli.
    emetteur = re.sub(r"^(?:commune|ville|mairie)(?: de | d )", "", normaliser(editeur))
    poss = noms.get(emetteur, set())
    if len(poss) == 1 and "conseil municipal" in titre:
        nom_dans_titre = f" {emetteur} " in f" {titre} "
        if entite == emetteur or not entite and nom_dans_titre:
            return next(
                iter(poss)
            ), "Nom officiel du producteur et du conseil municipal concordants"
    return None, None


def fiche_source(d, r, origine):
    ident = r["id"]
    page = d.get("page") or "https://www.data.gouv.fr/datasets/" + d["id"]
    return {
        "id": "scdl-" + ident,
        "identifiant": ident,
        "jeu_id": d["id"],
        "titre": d["title"],
        "fichier": r.get("title"),
        "editeur": (d.get("organization") or {}).get("name") or d["title"],
        "url_jeu": page,
        "url_fichier": r["url"],
        "origine": origine,
        "format": r.get("format"),
        "maj_producteur": r.get("last_modified"),
        "octets_declares": r.get("filesize"),
    }


def catalogues(p):
    requetes = [
        ("catalogue.json", {"schema": "scdl/deliberations"}, "Catalogue au schéma SCDL")
    ]
    if p.complements:
        requetes += [
            ("cat-ccas-alt.json", {"q": "délibération CCAS"}, "Catalogue des CCAS"),
            (
                "cat-municipal.json",
                {"q": "délibérations conseil municipal"},
                "Catalogue des conseils municipaux",
            ),
        ]
    sources = {}
    journal = []
    erreurs = []
    for cle, params, nom in requetes:
        url = API + "?" + urllib.parse.urlencode({**params, "page_size": 100})
        page = 1
        while url and page <= p.pages_max:
            if urllib.parse.urlsplit(url).hostname != "www.data.gouv.fr":
                erreurs.append(
                    {"origine": nom, "message": "Hôte de pagination inattendu"}
                )
                break
            cle_page = cle if page == 1 else cle.replace(".json", f".p{page}.json")
            try:
                j = json.loads(obtenir(url, cle_page, p))
                lots = j["data"]
                journal.append(
                    {
                        "origine": nom,
                        "url": url,
                        "page": page,
                        "jeux_disponibles": j.get("total"),
                        "jeux_parcourus": len(lots),
                        "suite": j.get("next_page"),
                    }
                )
                for d in lots:
                    editeur = (d.get("organization") or {}).get("name")
                    if (
                        d.get("archived")
                        or d["id"] == MEGALIS
                        or "megalis" in normaliser(editeur)
                    ):
                        continue
                    for r in d["resources"]:
                        if (
                            str(r.get("format") or "").lower() == "csv"
                            and r["id"] not in sources
                        ):
                            sources[r["id"]] = fiche_source(d, r, nom)
                url = j.get("next_page")
                page += 1
            except EOF_ERROR as e:
                erreurs.append({"origine": nom, "url": url, "message": str(e)[:250]})
                break
    if p.complements:
        r = {
            "id": "grand-poitiers",
            "title": "Actes municipaux des communes partenaires",
            "url": POITIERS + "?size=500",
            "format": "json",
        }
        d = {
            "id": "grand-poitiers-deliberations-communes",
            "title": "Délibérations des communes partenaires de Grand Poitiers",
            "organization": {"name": "Grand Poitiers"},
            "page": "https://data.grandpoitiers.fr/datasets/deliberations-communes",
        }
        sources[r["id"]] = fiche_source(d, r, "Portail Grand Poitiers")
    return list(sources.values()), journal, erreurs


def recuperer(s, p):
    if (s["octets_declares"] or 0) > p.mio_par_fichier * 1024**2:
        return s, None, "fichier supérieur à la borne de lecture"
    cle = "poitiers.json" if s["format"] == "json" else s["identifiant"] + ".csv"
    try:
        return s, obtenir(s["url_fichier"], cle, p), None
    except EOF_ERROR as e:
        return s, None, str(e)[:220]


def traiter(s, data, p, annuaire, vus, balayages, pistes):
    if s["format"] == "json":
        j = json.loads(decoder(data))
        rows = j["results"]
        header = rows[0].keys() if rows else []
        s["total_producteur"] = j.get("total")
        s["extrait_partiel"] = j.get("total", 0) > len(rows)
    else:
        rows = lire_csv(data)
        header = rows.fieldnames or []
    # Les ressources d'un jeu ou les étiquettes du catalogue ne suffisent pas à
    # identifier le contenu : seuls des champs SCDL présents sont comptabilisés.
    champs = {normaliser(c).replace(" ", "_"): c for c in header if c}
    alias = {
        "delib_objet": (
            "objet_de_la_deliberation",
            "objet_deliberation",
            "objet",
            "titre",
        ),
        "delib_date": (
            "date_de_la_deliberation",
            "date_du_conseil_municipal",
            "date_conseil_municipal",
            "date_delib",
            "date",
        ),
        "delib_id": (
            "identifiant_de_la_deliberation",
            "n_de_la_deliberation",
            "numero_de_deliberation",
            "numero_deliberation",
            "num_delib",
            "n_d_acte",
        ),
        "delib_url": ("fichier_a_telecharger", "url_delib", "fichier_media"),
        "coll_siret": ("numero_de_siret", "siret"),
        "coll_nom": ("nom_de_la_collectivite", "collectivite", "commune"),
        "pref_date": (
            "date_de_transmission_a_la_prefecture",
            "date_transmission_a_la_prefecture",
            "date_recep_pref",
        ),
    }
    for canonique, variantes in alias.items():
        if canonique not in champs:
            for variante in variantes:
                if variante in champs:
                    champs[canonique] = champs[variante]
                    break
    if not {"delib_objet", "delib_date"} <= champs.keys():
        return "Sans colonnes SCDL requises", {}
    if not {"coll_siret", "coll_nom"} & champs.keys():
        if rattacher("", "", s["titre"], *annuaire, s["editeur"])[0] is None:
            return "Émetteur municipal non identifié", {}
    stats = Counter()
    ma_rattache = {}
    for r in rows:
        stats["lignes"] += 1

        def champ(k):
            return str(r.get(champs.get(k)) or "").strip()

        titre = champ("delib_objet")
        collect = champ("coll_nom")
        siret = champ("coll_siret")
        ident = champ("delib_id")
        date_acte = date_iso(champ("delib_date"))
        if not titre:
            stats["sans_objet"] += 1
            continue
        cache_key = (collect, siret)
        if cache_key not in ma_rattache:
            ma_rattache[cache_key] = rattacher(
                collect, siret, s["titre"], *annuaire, s["editeur"]
            )
        code, methode = ma_rattache[cache_key]
        if not code:
            stats["emetteur_non_rattache"] += 1
            continue
        annee = int(date_acte[:4]) if date_acte else None
        origine_date = "date de l’acte"
        if not date_acte:
            date_transmission = date_iso(champ("pref_date"))
            if date_transmission:
                annee = int(date_transmission[:4])
                origine_date = "année de transmission"
            elif m := re.match(r"^(19\d{2}|20\d{2})[./_-]\d", ident):
                annee = int(m.group(1))
                origine_date = "millésime de l’identifiant"
            else:
                stats["sans_annee"] += 1
                continue
        if date_acte and date_acte > p.aujourdhui:
            stats["actes_dates_dans_le_futur"] += 1
            continue
        if not p.annee_min <= annee <= p.annee_max:
            stats["hors_periode"] += 1
            continue
        ent = (
            "ccas"
            if (
                "ccas" in normaliser(collect + " " + s["titre"])
                or "centre communal" in normaliser(collect)
            )
            else "commune"
        )
        cle = (
            code,
            ent,
            date_acte or str(annee),
            normaliser(ident) if ident else normaliser(titre),
        )
        if cle in vus:
            stats["doublons"] += 1
            continue
        vus.add(cle)
        stats["examines"] += 1
        if not date_acte:
            stats[origine_date] += 1
        cle_groupe = (code, annee, s["id"])
        groupe = balayages.setdefault(
            cle_groupe,
            {
                "code": code,
                "annee": annee,
                "source": s["id"],
                "examines": 0,
                "candidats": 0,
            },
        )
        groupe["examines"] += 1
        signal = piste(titre)
        if signal:
            document = champ("delib_url").split("|")[0].strip()
            doc = urllib.parse.urlparse(document)
            if doc.scheme not in ("http", "https") or not doc.hostname:
                document = None
            repere = ident or (date_acte or "") + " · " + titre[:95]
            url = document or s["url_fichier"]
            pistes.append(
                {
                    "code": code,
                    "annee": annee,
                    "source": s["id"],
                    "titre": " ".join(titre.split())[:1300],
                    "url": url,
                    "date": date_acte,
                    "identifiant": repere,
                    "url_piece": document,
                    "type_lien": "pièce" if document else "table du producteur",
                    "origine_annee": origine_date,
                    "organisme": collect,
                    "rattachement": methode,
                    "classement": signal,
                }
            )
            groupe["candidats"] += 1
            stats["candidats"] += 1
    return "Parcouru", dict(stats)


def run(p):
    p.fin = time.monotonic() + p.budget_secondes
    p.aujourdhui = date.today().isoformat()
    if p.cache:
        p.cache.mkdir(exist_ok=True, parents=True)
    csv.field_size_limit(8 * 1024**2)
    annuaire = issuers(obtenir(BANATIC, "siren.csv", p))
    sources, journal, erreurs = catalogues(p)
    vus = set()
    balayages = {}
    pistes = []
    limitees = sources[p.ressources_max :]
    selection = sources[: p.ressources_max]
    # Traitement dans l'ordre stable des catalogues, malgré les téléchargements simultanés.
    with concurrent.futures.ThreadPoolExecutor(p.travailleurs) as pool:
        for start in range(0, len(selection), p.travailleurs):
            lot = selection[start : start + p.travailleurs]
            for s, data, err in pool.map(lambda s: recuperer(s, p), lot):
                if err:
                    s["etat"] = "Échec de lecture"
                    erreurs.append(
                        {"source": s["id"], "url": s["url_fichier"], "message": err}
                    )
                    continue
                s["sha256"] = hashlib.sha256(data).hexdigest()
                s["octets_lus"] = len(data)
                try:
                    s["etat"], s["comptes"] = traiter(
                        s, data, p, annuaire, vus, balayages, pistes
                    )
                except EOF_ERROR as e:
                    s["etat"] = "Lecture interrompue"
                    erreurs.append(
                        {
                            "source": s["id"],
                            "url": s["url_fichier"],
                            "message": str(e)[:240],
                        }
                    )
    for s in limitees:
        s["etat"] = "Limite de ressources du passage"
    bilans = sorted(
        balayages.values(), key=lambda z: (z["code"], z["annee"], z["source"])
    )
    pistes.sort(key=lambda z: (z["code"], z["annee"], z["identifiant"]))
    sortie = {
        "version": 1,
        "releve": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "periode": [p.annee_min, p.annee_max],
        "methode": "Recherche lexicale dans le champ objet des actes SCDL. L’année est celle de l’acte, ou, à défaut, provient de la transmission en préfecture ou du millésime de l’identifiant. Le texte intégral des pièces et les bénéficiaires restent à vérifier. Les actes sans commune identifiée sont écartés. Un résultat nul vaut pour les seuls intitulés parcourus.",
        "referentiel": BANATIC,
        "parametres": {
            "ressources_max": p.ressources_max,
            "mio_par_fichier": p.mio_par_fichier,
            "travailleurs": p.travailleurs,
            "budget_secondes": p.budget_secondes,
        },
        "catalogues": journal,
        "sources": sources,
        "balayages": bilans,
        "pistes": pistes,
        "erreurs": erreurs,
    }
    dest = Path(p.sortie)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_text(
        json.dumps(sortie, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    tmp.replace(dest)
    print(
        f"{len(sources)} ressources, {len(vus)} intitulés distincts, {len(bilans)} groupes, {len(pistes)} pistes, {len(erreurs)} erreurs. {dest}"
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sortie", type=Path, default=Path("resultat.json"))
    ap.add_argument("--cache", type=Path)
    ap.add_argument("--cache-heures", type=float, default=12)
    ap.add_argument("--annee-min", type=int, default=2008)
    ap.add_argument("--annee-max", type=int, default=date.today().year)
    ap.add_argument("--travailleurs", type=int, default=5, choices=range(1, 11))
    ap.add_argument("--mio-par-fichier", type=int, default=16)
    ap.add_argument("--ressources-max", type=int, default=220)
    ap.add_argument("--budget-secondes", type=int, default=420)
    ap.add_argument("--pages-max", type=int, default=5)
    ap.add_argument(
        "--complements", action=argparse.BooleanOptionalAction, default=True
    )
    args = ap.parse_args()
    if (
        args.annee_min > args.annee_max
        or min(
            args.pages_max,
            args.ressources_max,
            args.budget_secondes,
            args.mio_par_fichier,
        )
        < 1
    ):
        ap.error("Bornes invalides")
    run(args)
