"""Vérification hors réseau d'une PR produite par le workflow d'édition."""
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
import unittest

RACINE = Path(__file__).resolve().parents[1]
PR = {
    "state": "open", "draft": False, "mergeable": True, "mergeable_state": "clean",
    "head": {"repo": {"full_name": "exemple/registre"}, "ref": "depenses/lot", "sha": "apres"},
    "base": {"ref": "main", "sha": "avant"},
}

def controler(pr):
    return subprocess.run(
        [sys.executable, "-B", "scripts/controle_lot.py", "--etat-pr",
         "exemple/registre", "avant", "apres", "depenses/lot"],
        cwd=RACINE, input=json.dumps(pr), text=True, capture_output=True,
    )

class ControleLot(unittest.TestCase):
    def test_attend_le_calcul_et_les_verifications(self):
        for valeur, etat in [(None, "unknown"), (True, "blocked"), (True, "unstable")]:
            with self.subTest(etat=etat):
                r = controler(dict(PR, mergeable=valeur, mergeable_state=etat))
                self.assertEqual((r.returncode, r.stdout.strip()), (0, "attendre"))
        r = controler(PR)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "pret"))

    def test_refuse_tout_changement_de_cible_ou_de_lot(self):
        for chemin, v in [("state", "closed"), ("draft", True), ("mergeable", False),
                           ("head.sha", "autre"), ("head.ref", "autre"), ("head.repo.full_name", "autre/registre"),
                           ("base.sha", "nouveau"), ("base.ref", "autre")]:
            with self.subTest(champ=chemin):
                pr=deepcopy(PR)
                obj=pr
                *parents, cle = chemin.split(".")
                for k in parents:
                    obj=obj[k]
                obj[cle]=v
                r=controler(pr)
                self.assertNotEqual(r.returncode, 0)
                self.assertNotIn("pret", r.stdout)
