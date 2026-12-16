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
REPRISE = "Rattrapage Pages "
DELAI = 15 * 60


def api(route):
    r = subprocess.run(["gh", "api", "repos/" + DEPOT + "/" + route],
                       capture_output=True, check=True, timeout=25)
    return json.loads(r.stdout)


def lire(sha):
    # Aucun en-tête d'authentification sur le site. Ne pas suivre les redirections.
    connexion = HTTPSConnection("retraites.github.io", timeout=12)
    try:
        chemin = f"/colis-de-noel-des-aines/revision-{sha}.json?controle={secrets.token_hex(8)}"
        connexion.request("GET", chemin, headers={"Cache-Control": "no-cache", "Accept": "application/json"})
        rep = connexion.getresponse()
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
