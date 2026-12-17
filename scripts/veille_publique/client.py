"""Relais de veille en trois étapes. Le lecteur ne reçoit ni clé ni identifiant de lot."""
from collections import Counter
import http.client
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

if __package__:
    from . import lecteurs
else:
    if not sys.flags.isolated:
        raise SystemExit(2)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import lecteurs


SERVICE = "colis-contributions.collectif-colis-aines.workers.dev"
CHEMIN = "/api/veille-publique"
HEX = re.compile(r"[a-fA-F0-9]{64}")
MAX = 4 * 1024**2
ANNUAIRE = Path(__file__).resolve().parents[2] / "public/donnees/sites-mairies"


def _objet(paires):
    objet = dict(paires)
    if len(objet) != len(paires):
        raise ValueError()
    return objet


def _lire(flux):
    corps = flux.read(MAX + 1)
    if len(corps) > MAX:
        raise ValueError()
    return json.loads(corps.decode("utf-8"), object_pairs_hook=_objet)


def _encoder(objet):
    corps = json.dumps(objet, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(corps) > MAX:
        raise ValueError()
    return corps


def _requete(cle, corps=None):
    if not HEX.fullmatch(cle) or (corps is not None and not 0 < len(corps) <= MAX):
        raise ValueError()
    # HTTPSConnection ne suit pas les redirections. Hôte, route et méthode
    # proviennent du programme, jamais d'un document ou d'une réponse.
    entetes = {"Authorization": "Bearer " + cle, "Accept": "application/json", "Cache-Control": "no-store"}
    if corps is not None:
        entetes["Content-Type"] = "application/json"
    connexion = http.client.HTTPSConnection(SERVICE, timeout=30)
    try:
        connexion.request("GET" if corps is None else "POST", CHEMIN, body=corps, headers=entetes)
        with connexion.getresponse() as rep:
            if corps is not None:
                if rep.status != 204:
                    raise ValueError()
                return
            if (rep.status != 200 or rep.headers.get_content_type() != "application/json"
                    or rep.getheader("Content-Encoding", "identity") != "identity"):
                raise ValueError()
            return _lire(rep)
    finally:
        connexion.close()


def _sites_officiels(sites):
    """N'accepter que les bases HTTPS univoques de l'annuaire public DILA."""
    if not sites:
        return
    comptes, trouves = Counter(), {}
    for fichier in ANNUAIRE.glob("*.json"):
        for code, (url, fiche) in json.loads(fichier.read_bytes()).items():
            if not url or not fiche.startswith("https://lannuaire.service-public.gouv.fr/"):
                continue
            url = re.sub("^http://", "https://", url)
            if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?:/[-a-zA-Z0-9._~/%]*)?", url):
                continue
            parsed = urlsplit(url)
            comptes[parsed.hostname.removeprefix("www.")] += 1
            if code in sites:
                trouves[code] = "https://" + parsed.hostname + (parsed.path or "/")
    if trouves != sites or any(comptes[urlsplit(u).hostname.removeprefix("www.")] != 1 for u in sites.values()):
        raise ValueError()


def _valider(lot):
    if type(lot) is not dict or set(lot) != {"lot", "sites", "pdf"} or not HEX.fullmatch(lot["lot"]):
        raise ValueError()
    lecteurs.verifier_entree(lot["sites"], lot["pdf"])
    _sites_officiels(lot["sites"])


def recevoir(cle, dossier, controle):
    lot = _requete(cle)
    if lot == {"lot": None}:
        return False
    _valider(lot)
    if controle:
        return False
    dossier.mkdir(mode=0o700)
    # Conserver la demande originale hors du répertoire des lecteurs.
    (dossier / "lot").write_bytes(_encoder(lot))
    (dossier / "entree").write_bytes(_encoder({"sites": lot["sites"], "pdf": lot["pdf"]}))
    return True


def transmettre(cle, dossier):
    with (dossier / "lot").open("rb") as f:
        lot = _lire(f)
    _valider(lot)
    with (dossier / "sortie").open("rb") as f:
        sortie = _lire(f)
    lecteurs.verifier_sortie(sortie, lot["sites"], lot["pdf"])
    _requete(cle, _encoder({"lot": lot["lot"], **sortie}))


def main(args):
    if args == ["lire"]:
        if "CLE_VEILLE_PUBLIQUE" in os.environ or sys.stdout.isatty():
            raise ValueError()
        sys.stdout.buffer.write(_encoder(lecteurs.examiner(_lire(sys.stdin.buffer))))
        return
    dossier = Path(os.environ["RUNNER_TEMP"]) / "veille"
    cle = os.environ["CLE_VEILLE_PUBLIQUE"]
    if args == ["recevoir"]:
        disponible = recevoir(cle, dossier, controle=os.environ.get("CONTROLE_SEUL") != "false")
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="ascii") as f:
            f.write("lire=" + ("oui" if disponible else "non") + "\n")
    elif args == ["transmettre"]:
        transmettre(cle, dossier)
    else:
        raise ValueError()


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception:
        raise SystemExit("Étape de veille non confirmée.") from None
