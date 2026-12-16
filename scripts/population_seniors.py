"""Reproduire les dénominateurs communaux du RP 2023, géographie 2026.

python3 -B scripts/population_seniors.py
python3 -B scripts/population_seniors.py --archives /chemin/aux/deux/zip --verifier

Sans --archives, lire les deux archives publiques de l'Insee en mémoire.
Les empreintes figent la diffusion. Une révision doit être examinée avant usage.
"""
import argparse
import csv
import hashlib
import io
import json
import re
from collections import Counter
from decimal import Decimal
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile


PUBLIC = Path(__file__).resolve().parents[1] / "public" / "donnees"
SOURCES = {
    "rp2023": {
        "champ": "France hors Mayotte",
        "publication": "https://www.insee.fr/fr/statistiques/9005956",
        "date_publication": "2026-10-13",
        "archive": "https://www.insee.fr/fr/statistiques/fichier/9005956/DS_RP_POPULATION_PRINC_2023_CSV_FR.zip",
        "sha256": "553ab6016f4693e820efefd683740ec571d54226aaf7b7ad52fbd27b2d4c01bf",
        "table": "DS_RP_POPULATION_PRINC_2023_data.csv",
    },
    "rp2023_com": {
        "champ": "Saint-Pierre-et-Miquelon, Saint-Barthélemy et Saint-Martin",
        "publication": "https://www.insee.fr/fr/statistiques/9006084?sommaire=9006414",
        "date_publication": "2026-06-25",
        "archive": "https://www.insee.fr/fr/statistiques/fichier/9006084/base_cc_evol_struct_pop_com_2023_csv.zip",
        "sha256": "7215c0b6319b79e9e4184ccb07416de043f5a1c9c0cd8e94022149021bb95bf1",
        "sous_archive": "DS_RP_POPULATION_PRINC_COM.zip",
        "table": "DS_RP_POPULATION_PRINC_COM.csv",
    },
}
# Le registre fige chaque révision contrôlée. Les URL, le millésime et les
# noms des tables restent dans le code, jamais dans une entrée distante.
def empreintes_publiees():
    meta = PUBLIC / "population-65-plus-source.json"
    if not meta.exists():
        return
    version = json.loads(meta.read_bytes())["sources"]
    for cle, s in SOURCES.items():
        empreinte = version[cle]["sha256"]
        if not re.fullmatch("[0-9a-f]{64}", empreinte) or version[cle] != {**s, "sha256": empreinte}:
            raise ValueError("Origine Insee incompatible.")
        s["sha256"] = empreinte


empreintes_publiees()
FILTRES = dict(TIME_PERIOD="2023", FREQ="A", GEO_OBJECT="COM", SEX="_T", RP_MEASURE="POP", OBS_STATUS="A")
AGES = {"Y_GE65", "_T", "Y65T79", "Y_GE80"}
HORS_CHAMP = {"976": 17, "987": 48, "988": 33}
CHAMPS = ("code_insee", "commune", "departement", "annee", "population_65_plus", "population_totale", "source")


def exiger(condition, message):
    if not condition:
        raise ValueError(message)


def archive(source, dossier):
    url = source["archive"]
    if dossier:
        contenu = (dossier / url.rsplit("/", 1)[-1]).read_bytes()
    else:
        with urlopen(url, timeout=120) as reponse:
            contenu = reponse.read(45_000_000)
    exiger(hashlib.sha256(contenu).hexdigest() == source["sha256"],
           "Vérifier la diffusion et son empreinte avant de changer de version.")
    if "sous_archive" in source:
        with ZipFile(io.BytesIO(contenu)) as z:
            contenu = z.read(source["sous_archive"])
    return ZipFile(io.BytesIO(contenu))


def lire_table(flux):
    """Les deux CSV ont les mêmes champs, dans deux ordres différents."""
    lecteur = csv.reader(flux, delimiter=";")
    entete = next(lecteur)
    exiger(len(entete) == len(set(entete)) and set(entete) == set(FILTRES) | {"GEO", "AGE", "OBS_VALUE"},
           "Structure de la table Insee inattendue.")
    geo, niveau, sexe, age, mesure, freq, statut, annee, valeur = map(
        entete.index, ("GEO", "GEO_OBJECT", "SEX", "AGE", "RP_MEASURE", "FREQ", "OBS_STATUS", "TIME_PERIOD", "OBS_VALUE"))
    communes, france, arrondissements = {}, {}, set()
    for r in lecteur:
        if not r or r[annee] != FILTRES["TIME_PERIOD"] or r[sexe] != FILTRES["SEX"] or r[age] not in AGES:
            continue
        if r[mesure] != FILTRES["RP_MEASURE"] or r[freq] != FILTRES["FREQ"]:
            continue
        code = r[geo]
        if r[niveau] == "ARM":
            arrondissements.add(code)
            continue
        if r[niveau] == FILTRES["GEO_OBJECT"]:
            exiger(re.fullmatch(r"(?:[0-9]{2}|2[AB])[0-9]{3}", code), f"Code communal invalide {code}")
            ligne = communes.setdefault(code, {})
        elif r[niveau] == "FRANCE" and code == "F":
            ligne = france
        else:
            continue
        exiger(r[statut] == FILTRES["OBS_STATUS"] and r[age] not in ligne,
               f"Observation non standard ou en double pour {code}")
        effectif = Decimal(r[valeur])
        exiger(effectif.is_finite() and effectif >= 0, f"Effectif invalide pour {code}")
        ligne[r[age]] = effectif
    return communes, france, arrondissements


def verifier_effectifs(lignes):
    for code, valeurs in lignes.items():
        exiger(valeurs.keys() == AGES, f"Tranche manquante pour {code}")
        exiger(valeurs["Y_GE65"] <= valeurs["_T"], f"Population incohérente pour {code}")
        # L'Insee arrondit les pondérations à cinq décimales dans la diffusion.
        ecart = valeurs["Y_GE65"] - valeurs["Y65T79"] - valeurs["Y_GE80"]
        exiger(abs(ecart) <= Decimal("0.00001"), f"Écart entre tranches pour {code}")


def nombre(valeur):
    """Nombre JSON sans arrondi communal. Refuser toute perte de précision."""
    n = int(valeur) if valeur == int(valeur) else float(valeur)
    exiger(Decimal(str(n)) == valeur, "Perte de précision à la conversion.")
    return n


def preparer(dossier):
    annuaire = json.loads((PUBLIC / "communes.json").read_text(encoding="utf-8"))
    reference = {code: (nom, dept) for code, nom, dept in annuaire}
    exiger(len(annuaire) == len(reference), "Doublon dans l'annuaire communal.")
    with archive(SOURCES["rp2023"], dossier) as z:
        with z.open("DS_RP_POPULATION_PRINC_2023_metadata.csv") as f:
            noms = {r[2]: r[3] for r in csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig"), delimiter=";")
                    if r and r[0] == "GEO" and r[-1] == "COM"}
        with z.open(SOURCES["rp2023"]["table"]) as f:
            metropole_dom, france, arm = lire_table(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
    exiger(set(metropole_dom) == set(noms) and all(reference.get(c, (None,))[0] == n for c, n in noms.items()),
           "Le code ou le nom d'une commune ne correspond pas au millésime géographique.")
    exiger(len(arm) == 45 and arm.isdisjoint(reference) and {"75056", "69123", "13055"} <= metropole_dom.keys(),
           "Contrôler le traitement de Paris, Lyon et Marseille.")
    with archive(SOURCES["rp2023_com"], dossier) as z:
        with z.open(SOURCES["rp2023_com"]["table"]) as f:
            outre_mer, _, _ = lire_table(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
    # 97701 et 97801 sont deux collectivités hors de l'annuaire des communes.
    exiger(outre_mer.keys() == {"97501", "97502", "97701", "97801"} and
           outre_mer.keys() & reference.keys() == {"97501", "97502"}, "Périmètre ultramarin inattendu.")
    exiger(metropole_dom.keys().isdisjoint(outre_mer), "Commune présente dans les deux tables.")
    lignes = {**metropole_dom, **{c: v for c, v in outre_mer.items() if c in reference}}
    manquants = Counter(reference[c][1] for c in reference.keys() - lignes.keys())
    exiger(manquants == HORS_CHAMP and len(lignes) == 34860, "Couverture communale à contrôler.")
    verifier_effectifs(lignes)
    total = sum(v["Y_GE65"] for v in metropole_dom.values())
    exiger(abs(total - france["Y_GE65"]) <= Decimal("0.01") and
           sum(v["_T"] for v in metropole_dom.values()) == france["_T"], "Total national non concordant.")
    carte = {}
    tableau = io.StringIO(newline="")
    csv_out = csv.writer(tableau, delimiter=";")
    csv_out.writerow(CHAMPS)
    for code, v in sorted(lignes.items()):
        nom, dept = reference[code]
        carte[code] = nombre(v["Y_GE65"])
        csv_out.writerow((code, nom, dept, 2023, format(v["Y_GE65"], "f"), format(v["_T"], "f"),
                          "rp2023" if code in metropole_dom else "rp2023_com"))
    meta = {
        "titre": "Population âgée de 65 ans ou plus par commune",
        "producteur": "Insee",
        "jeu": "Recensement de la population, exploitation principale",
        "annee": 2023,
        "geographie": "2026-01-01",
        "sources": SOURCES,
        "selection": {**FILTRES, "AGE": "Y_GE65"},
        "mesure": "Effectif OBS_VALUE des 65 ans ou plus, tous sexes, sans arrondi supplémentaire. "
                  "Le CSV inclut aussi le total tous âges (AGE=_T).",
        "lecture": "Les effectifs pondérés du recensement peuvent être fractionnaires. Ce sont des habitants. "
                   "Le nombre de bénéficiaires et les conditions locales d’attribution restent distincts.",
        "perimetre": "Codes communaux du 1er janvier 2026. Pour les communes nouvelles, seul le périmètre "
                     "communal de cette géographie est retenu. Paris, Lyon et Marseille figurent chacune une fois. "
                     "Aucune ventilation des anciennes communes ni extrapolation aux collectivités hors champ.",
        "absence": "Une clé absente indique une donnée indisponible. Un effectif nul interdit aussi le calcul d’un ratio.",
        "controle": {
            "communes_annuaire": len(reference),
            "communes_renseignees": len(lignes),
            "communes_france_hors_mayotte": len(metropole_dom),
            "communes_saint_pierre_et_miquelon": len(lignes) - len(metropole_dom),
            "communes_absentes_par_territoire": dict(sorted(manquants.items())),
            "collectivites_hors_annuaire": sorted(outre_mer.keys() - reference.keys()),
            "arrondissements_municipaux_ecartes": len(arm),
            "communes_avec_effectif_nul": sum(n == 0 for n in carte.values()),
            "france_hors_mayotte_65_plus_insee": nombre(france["Y_GE65"]),
            "france_hors_mayotte_65_plus_somme_communale": nombre(total),
            "ecart": "La somme des effectifs communaux peut différer légèrement du total national publié "
                     "en raison de la précision décimale du fichier Insee.",
        },
    }
    return {
        "population-65-plus.json": (json.dumps(carte, separators=(",", ":")) + "\n").encode(),
        "population-65-plus.csv": tableau.getvalue().encode("utf-8-sig"),
        "population-65-plus-source.json": (json.dumps(meta, ensure_ascii=False, indent=2) + "\n").encode(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, help="Dossier contenant les deux ZIP Insee non décompressés.")
    parser.add_argument("--verifier", action="store_true", help="Comparer aux fichiers publiés sans les modifier.")
    args = parser.parse_args()
    for fichier, contenu in preparer(args.archives).items():
        chemin = PUBLIC / fichier
        if args.verifier:
            exiger(chemin.read_bytes() == contenu, f"{fichier} diffère de la diffusion vérifiée.")
        else:
            chemin.write_bytes(contenu)
        print(fichier, len(contenu))


if __name__ == "__main__":
    main()
