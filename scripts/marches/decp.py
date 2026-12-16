"""Relevé documentaire DECP, édition du 16 décembre 2026.

python3 -B scripts/marches/decp.py --travail ../actualisation-decp --telecharger
Sans --telecharger, rejoue les contrôles sur les fichiers déjà téléchargés.
Le script n'écrit jamais dans le registre. Les fiches reprises sont explicitement
identifiées dans decp_lecture.json, avec l'empreinte de la déclaration relue.
"""
import argparse
import csv
import datetime as dt
import gzip
import hashlib
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from collecte.perimetre_marches import marche_senior

DEBUT = "2026-12-06"
FIN = "2026-12-16"
COLMO = "https://www.data.gouv.fr/api/1/datasets/608c055b35eb4e6ee20eb325/"
STATIC = ("https://static.data.gouv.fr/resources/donnees-essentielles-de-la-commande-publique-"
          "consolidees-format-tabulaire/22847056-61df-452d-837d-8b8ceadbfc52/")
GZIP = STATIC + "20261216-030919/decp.csv.gz"
SHA_GZIP = "ed2ab4da0304c3b6bba3a4cc2f056a904c39794a840b8c4a201b4d43dea0ea85"
AWS = ("https://static.data.gouv.fr/resources/declaration-des-donnees-essentielles-avenue-web-systemes/"
       "20261023-223016/2026-export-donnees-essentielles-2026-10-24-00-30-15.json")
API = "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/"
SCHEMAS = {"decp-2022-marches-valides": "objet", "decp-v3-marches-valides": "objet",
           "decp_augmente": "objetmarche"}
ACTUEL = API + "decp-2022-marches-valides"
MOTS = "colis coffrets coffret paniers panier corbeilles corbeille".split()
FILTRE = re.compile(r"\b(?:colis|coffrets?|paniers?|corbeilles?|gourmandises?)\b", re.I)
THIONVILLE = "decp-215706722000182026CCAS26030_15897300"
ANNEXES = {
    1: ("26-47354", "2026-05-13", "Consultation de la Ville de Drancy et du CCAS."),
    8: ("26-108699", "2026-11-09", "Avis du CCAS, acheteur différent de la déclaration ministérielle."),
    12: ("26-48351", "2026-05-13", "Consultation pour les colis de Noël des seniors de Chelles."),
    13: ("26-39278", "2026-04-17", "Consultation 2026-01, lot 2, colis gourmands."),
    111: ("26-39278", "2026-04-17", "Consultation 2026-01, lot 1, colis classiques."),
    122: ("26-90258", "2026-09-17", "Consultation pour les colis festifs des seniors."),
}
COMMENTAIRES = {
    0: "Le CCAS de Drancy déclare une prestation pour les retraités. Le contrat municipal couvre un public mixte. Les deux déclarations ne sont pas cumulées.",
    1: "Public mixte de retraités et de personnel communal. La part des retraités n’est pas ventilée. La déclaration du CCAS est distincte.",
    2: "L’objet précise les aînés et l’exercice, sans indiquer la fête concernée.",
    3: "L’objet vise les colis de Noël pour les personnes âgées de 64 ans.",
    4: "Il s’agit de l’opération de fin d’année 2026, distincte de celle de 2025.",
    6: "L’objet vise les seniors mouginois de plus de 70 ans.",
    8: "La durée de 36 mois inclut deux reconductions possibles. La DECP désigne la commune, l’avis 26-108699 désigne son CCAS. Le rapprochement repose sur l’objet, la date et le titulaire. Le plafond de 1 400 colis par an ne prouve aucune remise.",
    12: "La consultation indiquait 12 mois. La durée déclarée pour l’attribution est de 24 mois.",
    13: "Le lot 2 de la consultation 2026-01 concerne les colis gourmands. Les 32 000 € estimés pour les deux lots ne s’ajoutent pas aux attributions.",
    111: "Le lot 1 de la consultation 2026-01 concerne les colis classiques. Les 32 000 € estimés pour les deux lots ne s’ajoutent pas aux attributions.",
    122: "La modification n° 1 du 26 novembre 2026 ne renseigne aucun nouveau montant.",
}


def lire(p):
    return json.loads(p.read_bytes())


def sauver(p, obj):
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def empreinte(p, algo="sha256"):
    with p.open("rb") as f:
        return hashlib.file_digest(f, algo).hexdigest()


def exiger(condition, message):
    if not condition:
        raise ValueError(message)


def requete(acheteur, numero, date):
    filtre = ('acheteur_id=' + json.dumps(acheteur) + ' and id=' + json.dumps(numero)
              + " and datenotification=date'" + date + "'")
    return ACTUEL + "/records?" + urllib.parse.urlencode({"where": filtre, "limit": 10})


def adresses(regles):
    urls = {"colmo-meta.json": COLMO, "decp.csv.gz": GZIP, "aws-declaration.json": AWS,
            "canteleu.json": "https://recherche-entreprises.api.gouv.fr/search?q=21760157400163&per_page=1",
            "preuve-119.json": requete("21570672200018", "2026CCAS26030", "2026-10-19"),
            "preuve-120.json": ACTUEL + "/exports/json?" + urllib.parse.urlencode({
                "where": "codecpv='15897300-5' and datepublicationdonnees>=date'2026-11-20'", "limit": -1})}
    for ds, champ in SCHEMAS.items():
        urls[ds.replace("2022-marches-valides", "2022") + "-meta.json"] = API + ds
        expr = " or ".join(f'search({champ},"{mot}")' for mot in MOTS)
        urls[ds + ".json"] = API + ds + "/exports/json?" + urllib.parse.urlencode({"where": expr, "limit": -1})
    for indice, v in regles.items():
        urls[f"preuve-{indice}.json"] = requete(v["acheteur"], v["numero"], v["notification"])
    return urls


def recevoir(w, urls):
    for nom, url in urls.items():
        if nom == "decp.csv.gz" and (w / nom).exists() and empreinte(w / nom) == SHA_GZIP:
            continue
        temp = w / (nom + ".part")
        with urllib.request.urlopen(url, timeout=300) as r, temp.open("wb") as sortie:
            shutil.copyfileobj(r, sortie, length=1024 * 1024)
        if nom.endswith(".json"):
            lire(temp)
        temp.replace(w / nom)


def extraire(w):
    fichier = w / "decp.csv.gz"
    exiger(empreinte(fichier) == SHA_GZIP, "Instantané Colibre inattendu")
    chemin = w / "colibre-extrait.json"
    cache = w / "colibre-controle.json"
    if cache.exists() and chemin.exists():
        meta = lire(cache)
        if meta["source"] == SHA_GZIP and meta["sha256"] == empreinte(chemin):
            return lire(chemin), meta["lignes"]
    selection = []
    with gzip.open(fichier, "rt", encoding="utf-8-sig", newline="") as f:
        lignes = csv.reader(f)
        champs = next(lignes)
        objet = champs.index("objet")
        for n, ligne in enumerate(lignes, 1):
            if FILTRE.search(ligne[objet]):
                selection.append(dict(zip(champs, ligne, strict=True)))
    chemin.write_text(json.dumps(selection, ensure_ascii=False), encoding="utf-8")
    sauver(cache, dict(source=SHA_GZIP, sha256=empreinte(chemin), lignes=n))
    return selection, n


def rejouer(w):
    """Reprendre les règles Colibre du kit local, sans réimporter les BOAMP."""
    kit = ROOT / "public/donnees/reproduction-marches.zip"
    scripts = {"construire.py": "3190bb3abb2faddef58d48ad3bebe40d2518c7f75cfec6779e78c5e7fa2ad6f4",
               "rapprocher.py": "cf5a2c266ca628ba779eb7bdf08fc1a28fc13a52f3e16a5c41e2f6fba29c723f",
               "qualifier.py": "10ac73e05a9a105b58ac71ea46b25a0d8ac5590265903f4cfcfb73f5f60c73a4"}
    with tempfile.TemporaryDirectory(dir=w) as temp, zipfile.ZipFile(kit) as z:
        dossier = Path(temp)
        for nom in [*scripts, "communes-france.json", "departements-regions.json"]:
            contenu = z.read("reproduire-marches/" + nom)
            if nom in scripts:
                exiger(hashlib.sha256(contenu).hexdigest() == scripts[nom], "Kit de lecture modifié")
            (dossier / nom).write_bytes(contenu)
        for ds in [*SCHEMAS, "colibre"]:
            source = "colibre-extrait.json" if ds == "colibre" else ds + ".json"
            shutil.copyfile(w / source, dossier / f"recherche-api-raw-{ds}.json")
        for nom in ("marche-boamp-sources.tmp.json", "recherche-api-raw-boamp.json"):
            sauver(dossier / nom, [])
        # A contient les données avant la sélection figée des seuls avis de Noël.
        cmd = "import runpy,json; a=runpy.run_path('qualifier.py')['A']; json.dump([t['id'] for t in a],open('ids.json','w'))"
        subprocess.run([sys.executable, "-B", "-X", "utf8", "-c", cmd], cwd=dossier,
                       env={**os.environ, "PANIER_DATE_ARRET": FIN}, check=True, stdout=subprocess.DEVNULL)
        return set(lire(dossier / "ids.json"))


def verifier(v, donnees, preuve):
    identite = (v["acheteur"], v["numero"], v["notification"])
    lignes = [r for r in donnees if (r["acheteur_id"], r["id"], r["datenotification"]) == identite]
    exiger(len(lignes) == 1 and preuve.get("total_count") == 1 and preuve.get("results") == lignes,
           "Notification non unique ou divergente " + v["numero"])
    t = lignes[0]
    brut = json.dumps(t, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    exiger(hashlib.sha256(brut).hexdigest() == v["sha256"], "Nouvelle déclaration à revoir " + v["numero"])
    exiger(t["datepublicationdonnees"] == v["publication"] <= FIN and v["notification"] <= FIN,
           "Période incohérente")
    return t


def source(t, url):
    return dict(url=url, title="Enregistrement ministériel · DECP", publisher="Ministères économiques et financiers",
                date=t["datepublicationdonnees"], locator=f"{t['id']} · SIRET {t['acheteur_id']}")


def ajouter(i, t, code, piece, villes, departements, extrait):
    ville, dep = villes[code]
    if i != 2:
        exiger({x["acheteur_commune_code"] for x in extrait if x["acheteur_id"] == t["acheteur_id"]} == {code},
               "Siège à vérifier")
    titulaire = t["titulaire_id_1"]
    noms = {x["titulaire_nom"] for x in extrait if x["titulaire_id"] == titulaire and x["titulaire_nom"]}
    fournisseur = next(iter(noms)) if len(noms) == 1 else "SIRET " + titulaire
    acheteur = ("CCAS de " if i in (0, 6) else "Commune de ") + ville
    acheteur = acheteur.replace("de Arnouville", "d’Arnouville").replace("de Évry", "d’Évry").replace("de Le Perreux", "du Perreux")
    identifiant = re.sub(r"[^a-zA-Z0-9_-]", "_", t["id"])
    identifiant = "decp-" + t["acheteur_id"] + identifiant + "_" + t["codecpv"].split("-")[0]
    titre = t["objet"].strip().replace("\x92", "’")
    pieces = [piece]
    if i in ANNEXES:
        avis, date, repere = ANNEXES[i]
        pieces.append(dict(url="https://www.boamp.fr/pages/avis/?q=idweb:" + avis, title="Avis BOAMP n° " + avis,
                           publisher="DILA · BOAMP", date=date, locator=repere))
    if i in (13, 111):
        titre = "Fournitures de colis de Noël pour les seniors · " + titre
    note = "Notification initiale. " + COMMENTAIRES[i] + " Le montant déclaré porte sur le contrat ou le lot. Son exécution reste à documenter."
    return dict(id=identifiant, city=ville, code=code, dept=dep, region=departements[dep][1], org=acheteur,
                title=titre, year=int(t["datenotification"][:4]), date=t["datenotification"], stage="attribution",
                amount=t["montant"], amountKind="Montant déclaré de l’accord-cadre" if t["techniques"] == "Accord-cadre" else "Montant notifié",
                tax="HT", q=None, unit=None, period=f"{t['dureemois']} mois", supplier=fournisseur, note=note, sources=pieces)


def corriger(i, t, fiche, piece, extrait):
    exiger(fiche["date"] == t["datenotification"], "Notification différente")
    if i == 14:
        exiger(fiche["amount"] == 80000 and fiche["period"] == "12 mois", "Année 1 à revoir")
        note = ("Le CCAS déclare 80 000 € HT pour la première année. La commune déclare 320 000 € HT sur 48 mois "
                "avec la même date de notification et le même titulaire. Les deux périmètres ne sont pas cumulés.")
    else:
        exiger(fiche["id"].startswith("decp-" + t["acheteur_id"]), "Autre acheteur")
        exiger(fiche["amount"] == t["montant"] or (i == 109 and fiche["amount"] is None),
               "Montants à départager")
        note = ""
    if i in (5, 7, 110, 121, 14):
        exiger(any("decp-" + x["uid"] == fiche["id"] and x["titulaire_id"] == t["titulaire_id_1"]
                   for x in extrait), "Titulaire à contrôler")
        if i != 14:
            note = ("Le profil d’acheteur indique deux mois et la déclaration ministérielle un mois. "
                    "Même lot, même montant et même titulaire, sous deux références distinctes.")
    elif i == 102:
        note = "La modification n° 3 du 4 décembre 2026 ne renseigne aucun nouveau montant."
    sources = fiche["sources"].copy()
    if not any(s["url"] == piece["url"] for s in sources):
        sources.insert(1, piece)
    if note and note not in fiche["note"]:
        return dict(fiche, sources=sources, note=fiche["note"] + " " + note)
    return dict(fiche, sources=sources)


def thionville(w, fiche, extrait):
    actes = [t for t in lire(w / "aws-declaration.json")["marches"]["marche"]
             if t["acheteur"]["id"] == "21570672200018" and t["id"] == "2026CCAS26030"]
    exiger(len(actes) == 1 and actes[0]["montant"] == fiche["amount"] == 210000
           and actes[0]["dateNotification"] == fiche["date"] == "2026-10-19", "Acte initial à revoir")
    avenant = actes[0]["modifications"][0]["modification"]
    exiger(avenant["montant"] == 11544 and avenant["id"] == 1 and avenant["dateNotificationModification"] == fiche["date"]
           and any("decp-" + r["uid"] == THIONVILLE and float(r["montant"]) == 11544 for r in extrait), "Avenant à revoir")
    note = ("La déclaration d’origine indique 210 000 € HT pour l’accord-cadre initial et 11 544 € HT dans la modification "
            "n° 1 notifiée le même jour. Le consolidé reprend cette seconde valeur. Ces montants ne s’additionnent pas "
            "et ne permettent pas d’établir la dépense exécutée.")
    piece = dict(url=AWS, title="Déclaration d’origine et modification n° 1", publisher="Avenue Web Systèmes · data.gouv.fr",
                 date=actes[0]["datePublicationDonnees"], locator="Marché 2026CCAS26030 · montant initial et rubrique modifications")
    return dict(fiche, note=note, sources=[s for s in fiche["sources"] if s["url"] != AWS] + [piece])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--travail", required=True, type=Path)
    p.add_argument("--base", type=Path, default=ROOT / "data/contrats.json",
                   help="Fonds de départ avant la mise à jour, extrait de Git")
    p.add_argument("--telecharger", action="store_true")
    args = p.parse_args()
    w = args.travail.resolve()
    exiger(w != ROOT and ROOT not in w.parents, "Choisir un dossier de travail hors du dépôt")
    w.mkdir(exist_ok=True, parents=True)
    regles = lire(Path(__file__).with_name("decp_lecture.json"))
    urls = adresses(regles)
    if args.telecharger:
        recevoir(w, urls)
    if not (w / "avant.json").exists():
        sauver(w / "avant.json", [c for c in lire(args.base) if c["id"].startswith("decp-")])
    avant = {c["id"]: c for c in lire(w / "avant.json")}
    villes = {c: (nom, d) for c, nom, d in lire(ROOT / "public/donnees/communes.json")}
    departements = lire(ROOT / "data/departements.json")
    extrait, total = extraire(w)
    rejoue = rejouer(w)
    exiger(lire(w / "canteleu.json")["results"][0]["siege"]["commune"] == "76157", "Siège de Canteleu")
    courant = lire(w / "decp-2022-marches-valides.json")
    cpv = lire(w / "preuve-120.json")
    ajouts, corrections, controles = [], [], []
    for numero, v in regles.items():
        i = int(numero)
        nom = "preuve-" + numero + ".json"
        t = verifier(v, cpv if i == 121 else courant, lire(w / nom))
        lien = source(t, urls[nom])
        if v["rapprocher"]:
            origine = avant[v["rapprocher"]]
            exiger(origine["code"] == v["code"], "Identité de commune")
            fiche = corriger(i, t, origine, lien, extrait)
            if fiche != origine:
                corrections.append(fiche)
        else:
            fiche = ajouter(i, t, v["code"], lien, villes, departements, extrait)
            if fiche["id"] not in avant:
                ajouts.append(fiche)
        controles.append(dict(id=fiche["id"], notification=v["notification"], publication=v["publication"],
                              nature="rapprochement" if v["rapprocher"] else "notification", url=urls[nom],
                              sha256_reponse=empreinte(w / nom)))
    mise_a_jour = thionville(w, avant[THIONVILLE], extrait)
    if mise_a_jour != avant[THIONVILLE]:
        corrections.append(mise_a_jour)
    modifies = ajouts + corrections
    exiger(len({m["id"] for m in modifies}) == len(modifies), "Identifiant en double")
    eligibles = [m for m in modifies if marche_senior(m)]
    sortie = subprocess.run(["node", str(ROOT / "scripts/selection-noel.mjs")], check=True,
                            input=json.dumps({"marches": eligibles, "campagnes": []}).encode(), stdout=subprocess.PIPE)
    publies = {m["id"] for m in json.loads(sortie.stdout)["marches"]}
    sources = {}
    for nom, url in urls.items():
        if nom.startswith("preuve-") and nom not in ("preuve-119.json", "preuve-120.json"):
            continue
        f = w / nom
        sources[nom] = dict(url=url, sha256=empreinte(f), octets=f.stat().st_size,
                            recupere_utc=dt.datetime.fromtimestamp(f.stat().st_mtime, dt.timezone.utc).isoformat())
    schemas = {}
    for ds in SCHEMAS:
        lignes = lire(w / (ds + ".json"))
        meta = lire(w / (ds.replace("2022-marches-valides", "2022") + "-meta.json"))["metas"]["default"]
        schemas[ds] = dict(lignes=len(lignes), mise_a_jour=meta["data_processed"],
                           sha256_extrait_kit=hashlib.sha256(json.dumps(lignes, ensure_ascii=False).encode()).hexdigest())
    def compte(lignes):
        return {"fonds": len(lignes), "registre_noel": sum(x["id"] in publies for x in lignes),
                "hors_perimetre": [x["id"] for x in lignes if x["id"] not in publies]}
    bilan = dict(
        releve_utc=dt.datetime.now(dt.timezone.utc).isoformat(), apres=DEBUT, date_arret=FIN,
        sources=sources, schemas=schemas, licence="Licence Ouverte 2.0 · Colmo, DAJ et data.gouv.fr",
        colibre=dict(lignes=total, lignes_filtrees=len(extrait), sha256_extrait_kit=empreinte(w / "colibre-extrait.json"),
                     ids_rejoues=len(rejoue), ids_initiaux=len(avant), alias_a_ne_pas_ajouter=sorted(rejoue - avant.keys()),
                     ids_absents_conserves=sorted(avant.keys() - rejoue)),
        ajouts=compte(ajouts), corrections=compte(corrections),
        ajouts_publies_apres_releve=[x["id"] for x in ajouts if x["sources"][0]["date"] > DEBUT],
        controles_ministeriels=controles, controle_cpv=len(cpv), modification_thionville=THIONVILLE,
        limites=[
            "L’ancien lien gzip du 6 décembre a renvoyé HTTP 404. Comparaison avec le fonds par identifiant et déclaration, sans suppression.",
            "Les requêtes ministérielles et le consolidé n’ont pas la même couverture. Les liens vérifiés individuellement portent sur les déclarations relues.",
            "Dates de notification et de publication distinctes. Les ajouts publiés avant le 7 décembre sont des rattrapages.",
            "Les montants des accords-cadres et les lots ne sont pas des dépenses exécutées. Les consultations liées restent distinctes.",
        ])
    for nom, valeurs in (("ajouts", ajouts), ("corrections", corrections), ("bilan", bilan)):
        sauver(w / (nom + ".json"), valeurs)
    print("Notifications ajoutées", bilan["ajouts"], "Fiches rapprochées", bilan["corrections"])


if __name__ == "__main__":
    main()
