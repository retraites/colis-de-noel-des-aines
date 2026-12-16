"""Contrôle externe du site public, avec une seule republication par révision."""
from datetime import datetime, timezone
from http.client import HTTPSConnection
import json
import os
import re
import secrets
import subprocess
import time

DEPOT = "retraites/colis-de-noel-des-aines"
SITE = "colisnoelretraites.fr"
ANCIEN_SITE = "retraites.github.io"
RACINES = {SITE: "/", ANCIEN_SITE: "/colis-de-noel-des-aines/"}
REPRISE = "Rattrapage Pages "
DELAI = 15 * 60


def api(route):
    r = subprocess.run(["gh", "api", "repos/" + DEPOT + "/" + route],
                       capture_output=True, check=True, timeout=25)
    return json.loads(r.stdout)


def bascule(reponse, fichier="", controle=""):
    """Reconnaître le même chemin à la racine, sans suivre de valeur reçue."""
    cible = "https://" + SITE + "/" + fichier
    admises = {cible, cible + controle}
    if not fichier:
        admises.update((cible[:-1], cible[:-1] + controle))
    return reponse.status in (301, 302, 307, 308) and reponse.getheader("Location") in admises


def site_actif():
    """GitHub Pages redirige l'ancienne racine à l'activation du domaine."""
    controle = "?controle=" + secrets.token_hex(8)
    connexion = HTTPSConnection(ANCIEN_SITE, timeout=12)
    try:
        connexion.request("HEAD", RACINES[ANCIEN_SITE] + controle, headers={"Cache-Control": "no-cache"})
        rep = connexion.getresponse()
        if rep.status == 200:
            return ANCIEN_SITE
        if rep.status in (404, 410):
            return SITE
        # Aucune URL reçue ne devient une destination de requête. Seule
        # la racine HTTPS attendue, avec ou sans notre sonde, signale la bascule.
        if bascule(rep, controle=controle):
            return SITE
        raise RuntimeError(f"Adresse de publication Pages non vérifiable (HTTP {rep.status}).")
    finally:
        connexion.close()


def lire(sha):
    # Aucun en-tête d'authentification sur le site.
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Révision invalide.")
    return _marqueur(site_actif(), f"revision-{sha}.json", sha)


def _marqueur(site, fichier, sha):
    controle = "?controle=" + secrets.token_hex(8)
    chemin = RACINES[site] + fichier + controle
    connexion = HTTPSConnection(site, timeout=12)
    try:
        connexion.request("GET", chemin, headers={"Cache-Control": "no-cache", "Accept": "application/json"})
        rep = connexion.getresponse()
        if site == ANCIEN_SITE and bascule(rep, fichier, controle):
            return _marqueur(SITE, fichier, sha)
        if rep.status == 404:
            return False
        if rep.status != 200:
            raise RuntimeError(f"GitHub Pages indisponible (HTTP {rep.status}).")
        corps = rep.read(257)
        if len(corps) > 256:
            raise ValueError("Marqueur de publication trop volumineux.")
        return json.loads(corps) == {"sha": sha}
    finally:
        connexion.close()


def verifier(sha, maintenant):
    if not re.fullmatch("[0-9a-f]{40}", sha):
        raise ValueError("Révision invalide.")
    cible = api("commits/main")
    if cible["sha"] != sha:
        return "La branche a avancé. Son prochain contrôle prend le relais."
    for essai in range(3):
        if essai:
            time.sleep(8)
        if lire(sha):
            return "Version publique conforme à main · " + sha
    historique = api(f"actions/workflows/pages.yml/runs?branch=main&head_sha={sha}&per_page=100")
    runs = historique["workflow_runs"]
    if historique["total_count"] != len(runs):
        raise RuntimeError("Historique de déploiement incomplet.")
    passages = [r for r in runs if r["event"] in ("push", "workflow_dispatch")
                and r["head_branch"] == "main" and r["head_sha"] == sha
                and r["head_repository"]["full_name"] == DEPOT]
    if any(r["status"] != "completed" for r in passages):
        return "Déploiement en cours."
    dates = [cible["commit"]["committer"]["date"]] + [r["updated_at"] for r in passages]
    dernier = max(datetime.fromisoformat(d.replace("Z", "+00:00")) for d in dates)
    if (maintenant - dernier).total_seconds() < DELAI:
        return "Délai de propagation en cours."
    if api("commits/main")["sha"] != sha:
        return "Nouvelle révision pendant le contrôle."
    if any(r["display_title"] == REPRISE + sha for r in passages):
        raise RuntimeError("Écart persistant après republication. Consulter le déploiement Pages.")
    if passages and not any(r["conclusion"] == "success" for r in passages):
        # Les échecs de compilation relèvent déjà de reprise.yml.
        raise RuntimeError("Aucune publication réussie. Vérifier les tests du registre.")
    subprocess.run(["gh", "workflow", "run", "pages.yml", "--repo", DEPOT, "--ref", "main",
                    "-f", "reprise_coherence=oui"], check=True, timeout=25)
    return "Version absente après trois lectures. Republication demandée · " + sha


if __name__ == "__main__":
    if (os.getenv("GITHUB_REPOSITORY") != DEPOT or os.getenv("GITHUB_REF") != "refs/heads/main"
            or os.getenv("GITHUB_EVENT_NAME") not in {"schedule", "workflow_dispatch"}):
        raise SystemExit("Contexte incorrect.")
    print(verifier(os.environ["GITHUB_SHA"], datetime.now(timezone.utc)))
