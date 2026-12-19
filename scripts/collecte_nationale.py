"""Actualiser indépendamment chaque famille de sources nationales."""
from pathlib import Path
from collections import defaultdict
from urllib.parse import urlsplit
import json
import os
import re
import subprocess
import sys
import time

if __package__:
    from . import referentiels, sources_locales
else:
    import referentiels
    import sources_locales

COMMANDES = {
    "decp": ["marches/actualiser.py","--telecharger","--source","decp"],
    "boamp": ["marches/actualiser.py","--telecharger","--source","boamp"],
    "actes": ["sources_locales.py"],
    "dila": ["referentiels.py","dila"],
    "insee": ["referentiels.py","insee"],
}
AUTORISE = re.compile(r"(?:data/(?:marches-a-relire|actes-a-lire)\.json|public/donnees/(?:pistes-scdl-2025\.json|"
                      r"contexte-ccas-2025\.json|population-65-plus(?:-source\.json|\.csv|\.json)|"
                      r"source-sites-mairies\.json|sites-mairies/[0-9AB]{2,3}\.json))")


def git(*args):
    return subprocess.check_output(["git",*args])


def fichiers(*args):
    return {f for f in git(*args,"-z").decode().split("\0") if f}


def verifier_sites(avant, apres, dep, communes, domaines):
    if not avant.keys() <= apres.keys():
        raise ValueError("Commune supprimée")
    for code, valeurs in apres.items():
        if code in avant and avant[code] == valeurs:
            continue
        if (avant.get(code, [""])[0] or communes.get(code) != dep
                or not isinstance(valeurs, list) or len(valeurs) != 2
                or not all(isinstance(v, str) for v in valeurs)):
            raise ValueError("Domaine historique modifié ou commune incorrecte")
        url, fiche = valeurs
        candidat = {"code_insee_commune": code, "ancien_code_pivot": "mairie-" + code + "-01",
                    "url_service_public": fiche, "site_internet": [{"valeur": url}]}
        hote = (urlsplit(url).hostname or "").removeprefix("www.")
        if (referentiels.sites([candidat], communes).get(code) != (url, fiche)
                or domaines.get(hote) != {code}
                or hote.endswith((".localhost", ".internal", ".lan", ".home", ".onion", ".arpa"))):
            raise ValueError("Domaine communal non admissible ou mutualisé")


def sauvegarde():
    # Conserver aussi les résultats des familles précédentes depuis HEAD.
    # BOAMP et DECP alimentent notamment le même fichier.
    noms = fichiers("ls-files", "--cached") | fichiers("ls-files", "--others", "--exclude-standard")
    return {f: Path(f).read_bytes() for f in noms if AUTORISE.fullmatch(f)
            and Path(f).is_file() and not Path(f).is_symlink()}


def restaurer(avant):
    apres = sauvegarde()
    if apres.keys() - avant.keys():
        raise ValueError("Nouvelle sortie inattendue après un échec. Lot suspendu.")
    for nom, contenu in avant.items():
        if apres.get(nom) != contenu:
            if not AUTORISE.fullmatch(nom) or Path(nom).is_symlink():
                raise ValueError("Restauration impossible")
            Path(nom).write_bytes(contenu)


def controler():
    noms = fichiers("diff","--name-only","--cached")
    if (fichiers("diff","--name-only") or fichiers("ls-files","--others","--exclude-standard")
            or any(not AUTORISE.fullmatch(f) or Path(f).is_symlink() or not Path(f).is_file()
                   or Path(f).stat().st_size > 40_000_000 for f in noms)
            or fichiers("diff","--name-only","--cached","--diff-filter=DT")):
        raise ValueError("Changements hors du périmètre des sources")
    sites = [f for f in noms if f.startswith("public/donnees/sites-mairies/")]
    if sites:
        public = Path("public/donnees")
        communes = {c[0]: c[2] for c in json.loads((public / "communes.json").read_bytes())}
        domaines = defaultdict(set)
        for chemin in (public / "sites-mairies").glob("*.json"):
            for code, valeurs in json.loads(chemin.read_bytes()).items():
                if valeurs[0]:
                    domaines[(urlsplit(valeurs[0]).hostname or "").removeprefix("www.")].add(code)
        for f in sites:
            verifier_sites(json.loads(git("show", "HEAD:"+f)), json.loads(Path(f).read_bytes()),
                           Path(f).stem, communes, domaines)
    releve = "data/actes-a-lire.json"
    if releve in noms:
        sources_locales.verifier_releve(json.loads(git("show", "HEAD:"+releve)), json.loads(Path(releve).read_bytes()))
    subprocess.run([sys.executable,"-B","scripts/marches/actualiser.py","--verifier"],check=True)
    return noms


def motif(erreur):
    """Ne laisser sortir ni trace brute, ni chemin local, ni réponse distante."""
    erreurs = re.findall(rb"^(?:[a-zA-Z_][\w.]*\.)?(HTTPError|URLError|TimeoutError|"
                         rb"ConnectionResetError|JSONDecodeError|UnicodeDecodeError|SSLError|"
                         rb"ValueError|KeyError|TypeError|OSError|AssertionError|SystemExit)"
                         rb"(?:: HTTP Error ([1-5][0-9]{2})\b|:|$)", erreur, re.M)
    if not erreurs:
        return "erreur non classée"
    nom, code = erreurs[-1]
    return "HTTP "+code.decode("ascii") if code else nom.decode("ascii")


def relever(nom):
    # Chaque tentative repart des sorties déjà contrôlées, y compris si
    # deux familles complètent le même fichier entre les deux passages.
    cmd = COMMANDES[nom]
    avant = sauvegarde()
    try:
        r = subprocess.run([sys.executable,"-B","scripts/"+cmd[0],*cmd[1:]],timeout=600,
                           capture_output=True,env={k:os.environ[k] for k in ("PATH","LANG","HOME") if k in os.environ})
        if r.returncode == 0:
            print(nom, "contrôle réussi", flush=True)
            return True
        print(nom, "échec de lecture", motif(r.stderr), flush=True)
    except subprocess.TimeoutExpired:
        print(nom, "délai dépassé", flush=True)
    restaurer(avant)
    return False


def deux_passages():
    # Laisser avancer les autres familles avant de reprendre une indisponibilité.
    # Toujours deux essais au maximum, sans nouvelle exécution Actions.
    attente = {}
    for nom in COMMANDES:
        if not relever(nom):
            attente[nom] = time.monotonic() + 60
    echecs = []
    for nom, debut in attente.items():
        delai = debut - time.monotonic()
        if delai > 0:
            time.sleep(delai)
        if not relever(nom):
            echecs.append(nom)
    return echecs


def collecter():
    if fichiers("diff","--name-only","HEAD") or fichiers("ls-files","--others","--exclude-standard"):
        raise ValueError("Révision de départ modifiée")
    echecs = deux_passages()
    changements = fichiers("diff","--name-only") | fichiers("ls-files","--others","--exclude-standard")
    if changements:
        if not all(AUTORISE.fullmatch(n) for n in changements):
            raise ValueError("Fichier inattendu")
        git("add","--",*sorted(changements))
    modifications = controler()
    with open(os.environ["GITHUB_OUTPUT"],"a",encoding="utf-8") as flux:
        print("ajouts="+str(len(modifications)),file=flux)
        print("echecs="+",".join(echecs),file=flux)
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a",encoding="utf-8") as flux:
        for nom in COMMANDES:
            print("-",nom,"·", "à relancer" if nom in echecs else "contrôlé",file=flux)
        print("\nFichiers mis à jour",len(modifications),file=flux)


if __name__ == "__main__":
    if sys.argv[1:] == ["--collecter"]:
        collecter()
    elif sys.argv[1:] == ["--verifier"]:
        controler()
    else:
        raise SystemExit(2)
