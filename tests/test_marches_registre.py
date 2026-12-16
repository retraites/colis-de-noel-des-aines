"""Contrôles du rapprochement des achats et des indicateurs de l’édition publique."""
import hashlib
import json
import unittest
from pathlib import Path


class MarchesPublies(unittest.TestCase):
    def test_selection_et_manifeste(self):
        racine = Path(__file__).resolve().parents[1]
        source = json.loads((racine / "data/contrats.json").read_bytes())
        pistes = json.loads((racine / "data/marches-a-relire.json").read_bytes())
        self.assertEqual(len({x["id"] for x in source + pistes}), len(source) + len(pistes))
        validations = {p.stem for p in (racine / "data/marches-valides").glob("*.json")}
        source.extend(m for m in pistes if m["id"] in validations)
        dossier = racine / "public/donnees"
        brut = (dossier / "marches.json").read_bytes()
        lignes = json.loads(brut)
        controle = json.loads((dossier / "marches-manifeste.json").read_bytes())
        ids = {x["id"] for x in source}
        self.assertEqual(len(ids), len(source))
        self.assertEqual(len({x["id"] for x in lignes}), len(lignes))
        self.assertTrue(all(x["id"] in ids and x["sources"] for x in lignes))
        self.assertEqual(len(lignes), controle["notices_ou_lots"])
        self.assertEqual(hashlib.sha256(brut).hexdigest(), controle["empreinte_sha256"])
        for etape in ("attribution", "consultation"):
            self.assertEqual(sum(r["stage"] == etape for r in lignes), controle[etape + "s"])
        self.assertFalse(any(r["amountKind"] == "depense" for r in lignes))

    def test_toulouse_une_attribution_pour_plusieurs_declarations(self):
        dossier = Path(__file__).resolve().parents[1] / "public/donnees"
        marches = json.loads((dossier / "marches.json").read_bytes())
        lignes = [m for m in marches if m["code"] == "31555" and "24VC0245AOO" in m["title"]
                  and m["stage"] == "attribution" and m["date"] == "2025-08-27"]
        self.assertEqual(len(lignes), 1)
        achat = lignes[0]
        self.assertEqual((achat["amount"], achat["tax"]), (175001, "HT"))
        self.assertTrue(any("25-136004.pdf" in s["url"] for s in achat["sources"]))
        self.assertTrue(any("data.economie.gouv.fr" in s["url"] for s in achat["sources"]))
        self.assertIn("253 500", achat["note"])
