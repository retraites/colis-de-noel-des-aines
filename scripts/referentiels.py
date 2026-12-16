"""Révisions des données officielles, à géographie et millésime constants."""
import argparse
import hashlib
import json
import re
from collections import defaultdict
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen
from zipfile import ZipFile
from io import BytesIO

if __package__:
    from . import population_seniors as rp
else:
    import population_seniors as rp

DILA = ("https://api-lannuaire.service-public.gouv.fr/api/explore/v2.1/catalog/datasets/"
        "api-lannuaire-administration/exports/json?select=nom%2Cancien_code_pivot%2Ccode_insee_commune"
        "%2Cpivot%2Curl_service_public%2Csite_internet&where=startswith%28nom%2C%27Mairie+-+%27%29"
        "&timezone=Europe%2FParis")
PUBLIC = rp.PUBLIC
HOTE = re.compile(r"(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,20}")


def telecharger(url, maxi=45_000_000):
    with urlopen(url, timeout=110) as rep:
        rp.exiger(rep.geturl() == url and rep.status == 200, "Origine inattendue")
        contenu = rep.read(maxi + 1)
    rp.exiger(0 < len(contenu) <= maxi, "Taille du fichier inattendue")
    return contenu


def sites(liste, communes):
    resultat = defaultdict(set)
    for r in liste:
        code = r.get("code_insee_commune")
        if code not in communes or not str(r.get("ancien_code_pivot")).startswith("mairie-" + code + "-"):
            continue
        fiche = r.get("url_service_public") or ""
        if not re.fullmatch(r"https://lannuaire\.service-public\.gouv\.fr/[a-z0-9-]+/[a-z0-9-]+/[0-9a-f-]{36}", fiche):
            continue
        valeurs = r.get("site_internet") or []
        if isinstance(valeurs, str):
            valeurs = json.loads(valeurs)
        for v in valeurs:
            url = v.get("valeur", "")
            if not isinstance(url, str) or not re.fullmatch(r"https://[a-zA-Z0-9.-]{4,190}/?", url):
                continue
            h = urlsplit(url).hostname
            if (not h or not HOTE.fullmatch(h) or h.endswith((".local", ".example", ".invalid", ".test"))
                    or re.search(r"\d{9}|facebook|instagram|google\.|wordpress\.|wixsite\.|service-public\.|blogspot", h)):
                continue
            resultat[code].add(("https://" + h, fiche))
    return {code: next(iter(v)) for code, v in resultat.items() if len(v) == 1}


def dila(dossier):
    brut = (dossier / "mairies-dila.json").read_bytes() if dossier else telecharger(DILA)
    communes = {c[0]: c[2] for c in json.loads((PUBLIC / "communes.json").read_bytes())}
    liste = json.loads(brut)
    rp.exiger(33000 <= len(liste) <= 39000, "Annuaire incomplet")
    candidats = sites(liste, communes)
    rp.exiger(len(candidats) >= 12000, "Trop peu de domaines identifiables")
    fichiers = {p.stem: json.loads(p.read_bytes()) for p in (PUBLIC/"sites-mairies").glob("*.json")}
    existants = {c: v for d in fichiers.values() for c, v in d.items()}
    codes = defaultdict(set)
    for table in (existants, candidats):
        for c, v in table.items():
            if v[0]:
                codes[(urlsplit(v[0]).hostname or "").removeprefix("www.")].add(c)
    ajouts = []
    for c, (url, fiche) in sorted(candidats.items()):
        dep = communes[c]
        if (dep not in fichiers or existants.get(c, [""])[0] or
                len(codes[urlsplit(url).hostname.removeprefix("www.")]) != 1):
            continue
        fichiers[dep][c] = [url, fiche]
        ajouts.append(dep)
    rp.exiger(len(ajouts) < 1500, "Extension anormale de la liste de confiance")
    for dep in sorted(set(ajouts)):
        (PUBLIC/"sites-mairies"/(dep+".json")).write_text(json.dumps(fichiers[dep],ensure_ascii=False,
            separators=(",",":"))+"\n", encoding="utf-8", newline="\n")
    if ajouts:
        meta = PUBLIC / "source-sites-mairies.json"
        info = json.loads(meta.read_bytes())
        info.update(communes=sum(map(len,fichiers.values())), sites=sum(bool(v[0]) for d in fichiers.values()
                    for v in d.values()), dateConsultation=date.today().isoformat(),
                    empreinteComplement=hashlib.sha256(brut).hexdigest(),
                    traitement="Compléments HTTPS de la DILA sans remplacement des domaines historiques.")
        meta.write_text(json.dumps(info,ensure_ascii=False,indent=2)+"\n", encoding="utf-8", newline="\n")
    print("Nouveaux sites communaux DILA",len(ajouts))


def insee(dossier):
    with TemporaryDirectory() as temporaire:
        for s in rp.SOURCES.values():
            nom = s["archive"].rsplit("/",1)[1]
            donnees = (dossier / nom).read_bytes() if dossier else telecharger(s["archive"])
            with ZipFile(BytesIO(donnees)) as z:
                rp.exiger(sum(i.file_size for i in z.infolist()) < 700_000_000, "Archive inhabituelle")
            s["sha256"] = hashlib.sha256(donnees).hexdigest()
            (Path(temporaire)/nom).write_bytes(donnees)
        # Recalcul de toutes les tranches, des identités et des totaux nationaux.
        diffusion = rp.preparer(Path(temporaire))
    avant = json.loads((PUBLIC/"population-65-plus.json").read_bytes())
    apres = json.loads(diffusion["population-65-plus.json"])
    rp.exiger(avant.keys() == apres.keys() and all(abs(avant[k]-v) <= max(5,avant[k]*0.03)
              for k,v in apres.items()), "Rupture de série à examiner")
    for nom, contenu in diffusion.items():
        (PUBLIC/nom).write_bytes(contenu)
    print("Effectifs communaux contrôlés",len(apres))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("source",choices=["dila","insee"])
    p.add_argument("--archives",type=Path)
    a = p.parse_args()
    (dila if a.source == "dila" else insee)(a.archives)
