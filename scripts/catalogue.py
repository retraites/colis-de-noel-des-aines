"""Build the public catalogue from reviewed source records. An entry represents one campaign or one procurement lot."""
import csv
import gzip
import hashlib
import json
import re
import subprocess
import unicodedata
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path
from couverture import build_coverage
from depenses_validees import integrer as integrer_depenses
from marches_valides import appliquer as appliquer_marches
import paiements_valides
import rectifications_valides
import territoires_valides
from collecte.lexique import mention_senior
from collecte.perimetre_marches import marche_senior

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PUBLIC = ROOT / "public" / "donnees"
DIRECTORY = {row[0]:row for row in json.loads((PUBLIC / "communes.json").read_text())}
DEPTS = json.loads((DATA / "departements.json").read_text())

def slug(text):
    text = unicodedata.normalize("NFKD", str(text)).encode("ascii","ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+","-",text).strip("-")

def dump(path, values):
    path.write_text(json.dumps(values, ensure_ascii=False, separators=(",",":"))+"\n", encoding="utf-8", newline="\n")

def campagne_senior(record):
    # Même règle que panierSenior dans lib/seniors.mts. Ne pas chercher dans
    # les notes, qui citent parfois une autre remise ou un dispositif voisin.
    def normalise(value):
        texte=unicodedata.normalize("NFD", value.lower()).replace("œ","oe").replace("æ","ae")
        return re.sub(r"[^a-z0-9]+", " ", re.sub(r"[\u0300-\u036f]", "", texte)).strip()
    return any(mention_senior(normalise(record.get(k) or "")) for k in ("title", "eligibility"))

def publier_manifeste(marches):
    chemin = PUBLIC / "marches-manifeste.json"
    original = json.loads(chemin.read_text(encoding="utf-8"))
    empreinte = hashlib.sha256((PUBLIC / "marches.json").read_bytes()).hexdigest()
    original.update(
        fichier="marches.json", empreinte_sha256=empreinte,
        perimetre="Paniers de Noël et de fin d’année destinés aux aînés ou retraités. Le titre, la description ou les pièces publiques rapprochées doivent permettre de rattacher le marché aux fêtes.",
        marches_reintegres_sur_pieces=len(list((DATA/"marches-valides").glob("*.json"))),
        notices_ou_lots=len(marches),
        attributions=sum(m["stage"]=="attribution" for m in marches),
        consultations=sum(m["stage"]=="consultation" for m in marches),
        communes=len({m["code"] for m in marches if m.get("code")}),
        autres_territoires_ou_organismes=len({m["org"] for m in marches if not m.get("code")}),
        exercices=[min(m["year"] for m in marches), max(m["year"] for m in marches)],
        montants_qualifies=sum(m.get("amount") is not None for m in marches),
        notices_avec_lien_ministeriel=sum(any(s["url"].startswith("https://data.economie.gouv.fr") for s in m["sources"]) for m in marches),
    )
    chemin.write_text(json.dumps(original, ensure_ascii=False, indent=2)+"\n", encoding="utf-8", newline="\n")

def csv_table(path, records, fields):
    with path.open("w",encoding="utf-8-sig",newline="") as out:
        writer=csv.writer(out,delimiter=";")
        writer.writerow(fields)
        for record in records:
            values=[]
            for key in fields:
                v=record.get(key)
                if isinstance(v,(list,dict)):
                    v=json.dumps(v,ensure_ascii=False,separators=(",",":"))
                if isinstance(v,bool):
                    v="oui" if v else "non"
                values.append(v)
            writer.writerow(values)

def rattacher_au_millesime(campagnes):
    variations=json.loads((PUBLIC/"variations-communes.json").read_text())
    par_an={}
    for fiche in campagnes:
        par_an.setdefault(fiche["year"],[]).append(fiche)
    courantes=DIRECTORY.copy()
    recente=max(int(n) for n in variations)+1
    for an in range(recente,min(int(n) for n in variations)-1,-1):
        if an<recente:
            delta=variations[str(an)]
            for code in delta["supprimer"]:
                courantes.pop(code)
            for ligne in delta["inscrire"]:
                courantes[ligne[0]]=ligne
        for fiche in par_an.get(an,[]):
            commune=courantes.get(fiche["code"])
            if commune:
                fiche["city"],fiche["dept"]=commune[1:]
                fiche["region"]=DEPTS.get(commune[2],["",fiche.get("region")])[1]

def appliquer_remplacements(sources,remplacements):
    for source in sources:
        ancienne, _, ancre=source["url"].partition("#")
        regle=remplacements.get(source["url"]) or remplacements.get(ancienne)
        if regle:
            cible=regle["nouveau"]
            source["url"]=cible if "#" in cible or "?page=" in cible or "&page=" in cible or not ancre else cible+"#"+ancre
            for champ, cle in [("titre","title"),("repere","locator"),("editeur","publisher"),("date","date")]:
                if regle.get(champ):
                    source[cle]=regle[champ]

def publier_controle_2026(campagnes, marches):
    cibles=json.loads((DATA/"cibles-marches-2026.json").read_text())
    journal=json.loads((PUBLIC/"journal-verifications.json").read_text())
    lignes=[]
    for code in cibles:
        fiches=[r for r in campagnes if r["code"]==code and r["year"]==2026]
        lots=[r for r in marches if r.get("code")==code and r["year"]==2026]
        if not lots:
            continue
        constats=[r for r in journal if r["code"]==code and r["year"]==2026]
        statut="Remise documentée" if any(r["stage"]=="distribue" for r in fiches) else "Campagne repérée" if fiches else "Marché seul"
        pieces=list(dict.fromkeys([s["url"] for r in fiches for s in r["sources"]]+[r["source"]["url"] for r in constats]))
        lignes.append(dict(code_insee=code,commune=DIRECTORY[code][1],exercice=2026,avant="Marché seul",apres=statut,campagnes=len(fiches),notices_et_lots=len(lots),constats=[r["conclusion"] for r in constats],pieces_publiques=pieces,dossier="/commune/"+code+"?annee=2026#enquete"))
    csv_table(PUBLIC/"controle-marches-2026.csv",lignes,["code_insee","commune","exercice","avant","apres","campagnes","notices_et_lots","constats","pieces_publiques","dossier"])

def build():
    campaigns=[]
    tarifs=json.loads((DATA/"tarifs-campagnes.json").read_text())
    remplacements={r["ancien"]:r for r in json.loads((DATA/"corrections-liens.json").read_text())}
    revisions=json.loads((DATA/"revisions-accessibles.json").read_text())
    pistes={(p["code"],p["annee"],p["source"]) for p in json.loads((PUBLIC/"pistes-a-recouper.json").read_text())}
    for f in sorted((DATA/"campagnes").glob("*.json")):
        for record in json.loads(f.read_text()):
            code=str(record.get("code") or "")
            record["code"]=code
            record["family"]=record.get("family") or ("solidarite" if f.stem=="solidarite" else "festif")
            record["id"]=record.get("id") or "-".join([slug(code or record["city"]),str(record["year"]),slug(record["title"])])
            if record["id"] in revisions:
                corr=revisions[record["id"]]
                assert corr["code"]==code and corr["year"]==record["year"],record["id"]
                record={**corr,"family":corr.get("family") or record["family"]}
            if not campagne_senior(record):
                continue
            if record["sources"] and all((code,record["year"],piece["url"]) in pistes for piece in record["sources"]):
                continue
            appliquer_remplacements(record["sources"],remplacements)
            if record["id"] in tarifs:
                assert "tarifs" not in record, record["id"]
                record["tarifs"]=tarifs.pop(record["id"])
            for tarif in record.get("tarifs",[]):
                assert tarif["format"] and tarif["nature"] in ("prix","budget","devis","plafond","estime","valeur","participation"), record["id"]
                assert 0 < tarif["montant"] <= tarif.get("maximum",tarif["montant"]), record["id"]
                assert tarif["tax"] in ("HT","TTC",None) and 0 <= tarif["sourceIndex"] < len(record["sources"]), record["id"]
            assert record["sources"] and all(s["url"].startswith(("https://","http://")) for s in record["sources"]), record["id"]
            assert record.get("q") is None or record["q"]>=0, record["id"]
            campaigns.append(record)
    assert not tarifs, ("Tarifs sans fiche", list(tarifs))
    assert len({r["id"] for r in campaigns})==len(campaigns),"Duplicate campaign identifier"
    rattacher_au_millesime(campaigns)
    # Conserver les pièces sources dans data/. Publier exclusivement le périmètre
    # de Noël, avant tout calcul de couverture, de tarif ou de position sur la carte.
    fonds = appliquer_marches(json.loads((DATA/"contrats.json").read_bytes()),
                              pistes=json.loads((DATA/"marches-a-relire.json").read_bytes()))
    eligibles=[m for m in fonds if marche_senior(m)]
    selection=json.loads(subprocess.run(
        ["node", str(ROOT/"scripts/selection-noel.mjs")],
        input=json.dumps({"campagnes":campaigns, "marches":eligibles},ensure_ascii=False).encode("utf-8"),
        stdout=subprocess.PIPE, check=True, cwd=ROOT,
    ).stdout)
    campaigns=selection["campagnes"]
    markets=selection["marches"]
    validations = {f.stem for f in (DATA/"marches-valides").glob("*.json")}
    if not validations <= {m["id"] for m in markets}:
        raise ValueError("Marché relu hors du périmètre de Noël.")
    assert campaigns and markets, "Sélection de Noël vide"
    territoires = territoires_valides.appliquer(campaigns)
    dump(PUBLIC/"territoires.json", territoires)
    csv_table(PUBLIC/"territoires.csv", territoires, territoires_valides.CHAMPS)
    integrer_depenses(campaigns, DATA / "depenses-validees", PUBLIC)
    paiements = paiements_valides.appliquer(campaigns, markets)
    rectifications_valides.appliquer(campaigns, paiements)
    dump(PUBLIC/"paiements.json", paiements)
    csv_table(PUBLIC/"paiements.csv", paiements, paiements_valides.CHAMPS)
    campaigns.sort(key=lambda r:(-r["year"],r["city"],r["title"]))
    dump(PUBLIC/"campagnes.json",campaigns)
    with gzip.open(DATA/"centres-communes.json.gz", "rt") as flux:
        centres = json.load(flux)
    codes = sorted({campagne["code"] for campagne in campaigns})
    dump(DATA/"centres-campagnes.json", {code: centres[code] for code in codes if code in centres})
    assert len({m["id"] for m in markets})==len(markets),"Duplicate contract identifier"
    dump(PUBLIC/"marches.json",markets)
    publier_manifeste(markets)
    index={}
    for m in markets:
        if m.get("code"):
            index.setdefault(str(m["code"]),0)
            index[str(m["code"])]+=1
    dump(DATA/"index-marches.json",index)
    dump(DATA/"edition.json",{"markets":len(markets),"communes":len(DIRECTORY),"date":datetime.now(ZoneInfo("Europe/Paris")).date().isoformat()})
    csv_table(PUBLIC/"campagnes.csv",campaigns,["id","city","code","dept","region","year","org","title","family","q","stage","approx","amount","amountKind","tax","unit","unitKind","unitTax","eligibility","note","observations","sources","tarifs"])
    csv_table(PUBLIC/"tarifs.csv",[
        dict(id=r["id"],code=r["code"],city=r["city"],year=r["year"],**t,source=r["sources"][t["sourceIndex"]]["url"])
        for r in campaigns for t in r.get("tarifs",[])
    ],["id","code","city","year","format","nature","montant","maximum","tax","source"])
    csv_table(PUBLIC/"marches.csv",markets,["id","city","code","dept","region","year","org","title","stage","date","amount","amountKind","tax","q","qMin","qMax","unit","unitPrice","unitPriceMin","unitPriceMax","unitTax","period","supplier","scope","note","sources"])
    build_coverage(DATA, PUBLIC, campaigns, markets)
    publier_controle_2026(campaigns,markets)
    print(f"{len(campaigns)} campagnes, {len(markets)} marchés, {len(DIRECTORY)} communes")
if __name__=="__main__":
    build()
