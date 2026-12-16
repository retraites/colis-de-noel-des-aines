"""Vérifie les données réellement exposées par le registre."""
import csv
import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from catalogue import PUBLIC, campagne_senior, marche_senior


class PerimetreTest(unittest.TestCase):
    def test_public_vise(self):
        for critere in ["Aînés en EHPAD", "Résidents de l’EHPAD", "Retraités",
                        "Habitants de 65 ans et plus", "Familles, seniors et étudiants"]:
            self.assertTrue(campagne_senior({"eligibility": critere, "family": "solidarite"}))
        for critere in ["Tous les habitants", "Familles", "Moins de 68 ans", "Anciens élèves"]:
            self.assertFalse(campagne_senior({"eligibility": critere, "note": "Autre colis pour les aînés"}))

    def test_lots_d_un_marche_mixte(self):
        titre = "Colis pour les personnes du troisième âge et les bénéficiaires du RSA - "
        self.assertTrue(marche_senior({"title": titre + "Colis pour les personnes du troisième âge"}))
        self.assertFalse(marche_senior({"title": titre + "Colis destinés aux bénéficiaires du RSA"}))

    def test_publication(self):
        for nom, verifier in [("campagnes", campagne_senior), ("marches", marche_senior)]:
            contenu = (PUBLIC / (nom + ".json")).read_bytes()
            lignes = json.loads(contenu)
            ids = [r["id"] for r in lignes]
            self.assertTrue(ids)
            self.assertEqual(len(ids), len(set(ids)))
            self.assertEqual([r["id"] for r in lignes if not verifier(r)], [])
            with (PUBLIC / (nom + ".csv")).open(encoding="utf-8-sig", newline="") as f:
                self.assertEqual(ids, [r["id"] for r in csv.DictReader(f, delimiter=";")])
            if nom == "marches":
                manifeste = json.loads((PUBLIC / "marches-manifeste.json").read_bytes())
                self.assertEqual(len(ids), manifeste["notices_ou_lots"])
                self.assertEqual(hashlib.sha256(contenu).hexdigest(), manifeste["empreinte_sha256"])
