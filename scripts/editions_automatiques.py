"""Préparer, reconfirmer les ajouts et acquitter les publications précédentes.

Le dépôt doit être à jour sur main. Aucun identifiant de traitement ne quitte
la mémoire, hormis les accusés adressés au service d'édition lui-même.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
from decimal import Decimal
from http.client import HTTPSConnection
from pathlib import Path
from tempfile import TemporaryDirectory

if __package__:
    from . import depenses_validees as depenses
    from . import verifier_pages as pages
else:
    import depenses_validees as depenses
    import verifier_pages as pages


SERVICE = "colis-contributions.collectif-colis-aines.workers.dev"
ROUTE = "/api/edition"
SITE = pages.SITE
CATALOGUES = {hote: racine + "donnees/campagnes.json" for hote, racine in pages.RACINES.items()}
CATALOGUE = CATALOGUES[SITE]
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")


def _objet(paires):
    objet = dict(paires)
    if len(objet) != len(paires):
        raise ValueError
    return objet


def _requete(hote, chemin, *, cle=None, donnees=None):
    # Connexion TLS directe aux seuls hôtes fixes. http.client ne suit
    # pas les redirections. Le catalogue public ne reçoit jamais la clé.
    if cle is None:
        if hote not in CATALOGUES or chemin != CATALOGUES[hote] or donnees is not None:
            raise ValueError
        limite = 32 * 1024 * 1024
    else:
        attendu = ROUTE if donnees is not None else ROUTE + "?limite=20"
        if (hote, chemin) != (SERVICE, attendu) or not re.fullmatch(r"[a-fA-F0-9]{64}", cle):
            raise ValueError
        limite = 128 * 1024
    entetes = {"Accept": "application/json", "Cache-Control": "no-cache"}
    if cle is not None:
        entetes["Authorization"] = "Bearer " + cle
    corps = None
    if donnees is not None:
        entetes["Content-Type"] = "application/json"
        corps = json.dumps(donnees, separators=(",", ":")).encode("ascii")
    connexion = HTTPSConnection(hote, timeout=30)
    try:
        connexion.request("POST" if corps else "GET", chemin, body=corps, headers=entetes)
        with connexion.getresponse() as reponse:
            if cle is None and hote == pages.ANCIEN_SITE and pages.bascule(reponse, CATALOGUE[1:]):
                return _requete(SITE, CATALOGUE)
            if reponse.status != 200:
                raise ValueError
            brut = reponse.read(limite + 1)
            if len(brut) > limite:
                raise ValueError
            return json.loads(brut.decode("utf-8"), object_pairs_hook=_objet, parse_float=Decimal)
    finally:
        connexion.close()


def _lot(reponse):
    if (not isinstance(reponse, dict) or set(reponse) != {"editions"}
            or not isinstance(reponse["editions"], list) or len(reponse["editions"]) > 20):
        raise ValueError
    vus = set()
    for ligne in reponse["editions"]:
        if (not isinstance(ligne, dict) or not isinstance(ligne.get("ref"), str)
                or not UUID.fullmatch(ligne["ref"]) or ligne["ref"] in vus):
            # Sans référence univoque, aucun accusé n'est sûr.
            raise ValueError
        vus.add(ligne["ref"])
    return reponse["editions"]


def _identique(d, campagnes):
    correspondances = [c for c in campagnes if c.get("id") == d["fiche"]]
    if len(correspondances) != 1:
        return False
    fiche = correspondances[0]
    montant = fiche.get("amount")
    return (fiche.get("code") == d["code"] and type(fiche.get("year")) is int
            and fiche["year"] == d["annee"] and fiche.get("amountKind") == "depense"
            and "tax" in fiche and fiche["tax"] == d["taxe"]
            and type(montant) in (int, float, Decimal)
            and Decimal(str(montant)) == Decimal(d["centimes"]).scaleb(-2)
            and any(s["url"] == d["source"] + "#page=" + str(d["page"]) for s in fiche["sources"]))


def _classer(ligne, campagnes, dossier, public):
    d = ligne.get("depense")
    if (set(ligne) != {"ref", "depense"} or not isinstance(d, dict)
            or set(d) != set(depenses.CHAMPS) or type(d["centimes"]) is not int
            or not 100 <= d["centimes"] <= 50_000_000 or type(d["page"]) is not int
            or not 1 <= d["page"] <= 150 or type(d["annee"]) is not int
            or d["taxe"] not in ("HT", "TTC", None) or not isinstance(d["fiche"], str)
            or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", d["fiche"])):
        raise depenses.Refus
    fiches = [c for c in campagnes if c.get("id") == d["fiche"] and c.get("code") == d["code"]
              and c.get("year") == d["annee"]]
    org = depenses.organisme(fiches[0]) if len(fiches) == 1 else None
    if depenses.valider_source(d["source"], d["code"], campagnes, public, d["page"],
                               annee=d["annee"], organisme=org) != d["source"]:
        raise depenses.Refus
    chemin = dossier / (d["fiche"] + ".json")
    if chemin.is_symlink():
        raise ValueError
    if chemin.exists():
        with chemin.open("rb") as flux:
            if depenses.lire_json(flux) != d:
                raise depenses.Refus
    if _identique(d, campagnes):
        return "verifier"
    registre = public / "paiements.json"
    if registre.exists() and any((p["code"], p["annee"]) == (d["code"], d["annee"])
                                  for p in json.loads(registre.read_bytes())):
        # Le total communal couvre déjà les éventuelles remises de ce Noël.
        raise depenses.Refus
    if chemin.exists():
        # Une dépense enregistrée avec un export incohérent doit être examinée.
        raise depenses.Refus
    depenses.valider(d, campagnes, public)
    return "ajouter"


def _ecrire(ajouts, campagnes, dossier, public):
    # Tout le lot est validé, puis préparé à part. Les liens physiques assurent
    # une création exclusive même si un autre processus a créé une fiche.
    dossier.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=dossier) as travail:
        for d in ajouts:
            depenses.enregistrer(d, campagnes, public, travail, appliquer=True)
        crees = []
        try:
            for fichier in Path(travail).glob("*.json"):
                destination = dossier / fichier.name
                os.link(fichier, destination)
                crees.append((fichier, destination))
        except OSError:
            for origine, destination in crees:
                if destination.exists() and destination.samefile(origine):
                    destination.unlink()
            raise


def _canonique(objet):
    # L'égalité Python assimile True à 1 et 11.0 à 11. Refuser ces substitutions.
    return json.dumps(objet, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")


def _empreinte(lignes):
    # Plusieurs références peuvent justifier une même dépense. Aucune ne peut
    # disparaître au profit d'une autre, même si les montants sont identiques.
    return hashlib.sha256(_canonique(sorted(lignes, key=lambda ligne: ligne["ref"]))).hexdigest()


def _ajouts_git(base, arbre):
    # L'index change après le commit. Relire le même arbre testé avant l'envoi
    # de la branche et après les contrôles de la demande d'intégration.
    if not all(re.fullmatch("[a-f0-9]{40}", sha) for sha in (base, arbre)):
        raise ValueError
    def git(*args):
        return subprocess.check_output(
            ["git", "--no-replace-objects", *args], cwd=depenses.ROOT,
            stderr=subprocess.DEVNULL, env={k: v for k, v in os.environ.items()
                                            if k not in ("CLE_EDITION", "GH_TOKEN")})

    brut = git("diff", "--no-ext-diff", "--no-renames", "--name-status", "-z",
               base, arbre, "--", "data/depenses-validees")
    champs = brut.decode("utf-8").split("\0")
    if not 3 <= len(champs) <= 41 or len(champs) % 2 != 1 or champs[-1]:
        raise ValueError
    ajouts = {}
    for action, chemin in zip(champs[::2], champs[1::2]):
        legal = re.fullmatch(r"data/depenses-validees/([a-z0-9][a-z0-9-]{0,199})\.json", chemin)
        if action != "A" or not legal or legal[1] in ajouts:
            raise ValueError
        d = json.loads(git("cat-file", "blob", arbre + ":" + chemin), object_pairs_hook=_objet)
        if not isinstance(d, dict) or set(d) != set(depenses.CHAMPS) or d["fiche"] != legal[1]:
            raise ValueError
        ajouts[legal[1]] = _canonique(d)
    return ajouts


def confirmer(cle, empreinte, base, arbre):
    """Relire les seules décisions encore en attente, sans aucun accusé."""
    if not re.fullmatch("[a-fA-F0-9]{64}", cle) or not re.fullmatch("[a-f0-9]{64}", empreinte):
        raise ValueError
    ajouts = _ajouts_git(base, arbre)
    lot = _lot(_requete(SERVICE, ROUTE + "?limite=20", cle=cle))
    lignes, vues = [], set()
    for ligne in lot:
        d = ligne.get("depense")
        if (set(ligne) != {"ref", "depense"} or not isinstance(d, dict)
                or set(d) != set(depenses.CHAMPS) or not isinstance(d["fiche"], str)):
            raise ValueError
        fiche = d["fiche"]
        if fiche not in ajouts:
            # Des dossiers indépendants peuvent entrer dans la fenêtre après
            # les accusés. Ils ne sont jamais ajoutés à l'arbre déjà testé.
            continue
        if _canonique(d) != ajouts[fiche]:
            raise ValueError
        vues.add(fiche)
        lignes.append(ligne)
    if vues != set(ajouts) or _empreinte(lignes) != empreinte:
        raise ValueError


def _preparer(cle, public, dossier):
    if not cle:
        return 0, False, None
    dossier = Path(dossier)
    if not re.fullmatch(r"[0-9a-fA-F]{64}", cle) or dossier.is_symlink():
        raise ValueError
    lot = _lot(_requete(SERVICE, ROUTE + "?limite=20", cle=cle))
    if not lot:
        return 0, False, None
    campagnes = depenses.lire_catalogue(public)
    if not isinstance(campagnes, list) or not campagnes:
        raise ValueError
    groupes, a_verifier, accuses = {}, [], {}
    for ligne in lot:
        try:
            etat = _classer(ligne, campagnes, dossier, public)
        except depenses.Refus:
            accuses[ligne["ref"]] = "conflit"
            continue
        if etat == "verifier":
            a_verifier.append(ligne)
        else:
            groupes.setdefault(ligne["depense"]["fiche"], []).append(ligne)

    ajouts, retenues = [], []
    for groupe in groupes.values():
        valeur = groupe[0]["depense"]
        if any(ligne["depense"] != valeur for ligne in groupe):
            for ligne in groupe:
                accuses[ligne["ref"]] = "conflit"
        else:
            ajouts.append(valeur)
            retenues.extend(groupe)

    relancer = False
    if a_verifier:
        site = pages.site_actif()
        en_ligne = _requete(site, CATALOGUES[site])
        if not isinstance(en_ligne, list):
            raise ValueError
        for ligne in a_verifier:
            if _identique(ligne["depense"], en_ligne):
                accuses[ligne["ref"]] = "publie"
            else:
                relancer = True
    for ref, statut in accuses.items():
        message = {"ref": ref, "statut": statut}
        if _requete(SERVICE, ROUTE, cle=cle, donnees=message) != message:
            raise ValueError
    if ajouts:
        _ecrire(ajouts, campagnes, dossier, public)
    return len(ajouts), relancer, _empreinte(retenues) if ajouts else None


def preparer(cle, public=depenses.PUBLIC, dossier=depenses.DOSSIER):
    nombre, relancer, _ = _preparer(cle, public, dossier)
    return nombre, relancer


def main():
    if sys.argv[1:] not in (["--preparer"], ["--confirmer"]):
        print("Usage : editions_automatiques.py --preparer | --confirmer", file=sys.stderr)
        return 2
    try:
        if sys.argv[1] == "--confirmer":
            confirmer(os.environ["CLE_EDITION"], os.environ["EMPREINTE_LOT"],
                      os.environ["GITHUB_SHA"], os.environ["ARBRE_VERIFIE"])
            return 0
        nombre, relancer, empreinte = _preparer(os.environ.get("CLE_EDITION"), depenses.PUBLIC, depenses.DOSSIER)
        sortie = os.environ.get("GITHUB_OUTPUT")
        if sortie:
            with open(sortie, "a", encoding="utf-8") as flux:
                flux.write(f"ajouts={nombre}\nrelancer={str(relancer).lower()}\n")
                if empreinte:
                    flux.write(f"empreinte={empreinte}\n")
        print("Aucun ajout à préparer." if not nombre else "Lot préparé pour vérification.")
        return 0
    except Exception:
        # Les exceptions du transport peuvent contenir des données du serveur.
        print("Lot non confirmé. Aucune fusion autorisée.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
