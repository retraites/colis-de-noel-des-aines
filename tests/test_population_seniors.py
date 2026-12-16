"""Vérification hors ligne des dénominateurs du RP 2023 et du filtre de lecture."""
import csv
import io
import json
import sys
import unittest
from collections import Counter
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import population_seniors as rp


ENTETE = "GEO;GEO_OBJECT;SEX;AGE;RP_MEASURE;FREQ;OBS_STATUS;TIME_PERIOD;OBS_VALUE\n"
LIGNE = "01001;COM;_T;Y_GE65;POP;A;A;2023;173.6028\n"


class SelectionTest(unittest.TestCase):
    def test_population_directe_et_perimetres_distincts(self):
        source = ENTETE + LIGNE + (
            "01001;COM;_T;_T;POP;A;A;2023;860\n"
            "01001;COM;F;Y_GE65;POP;A;A;2023;90\n"
            "01001;COM;M;Y_GE65;POP;A;A;2023;83.6028\n"
            "01001;COM;_T;Y_GE65;POP;A;A;2017;121\n"
            "01001;ZE2020;_T;Y_GE65;POP;A;A;2023;999\n"
            "75101;ARM;_T;Y_GE65;POP;A;A;2023;3250\n"
            "F;FRANCE;_T;Y_GE65;POP;A;A;2023;14412774.99459\n")
        lieux, france, arm = rp.lire_table(io.StringIO(source))
        self.assertEqual(lieux, {"01001": {"Y_GE65": Decimal("173.6028"), "_T": Decimal(860)}})
        self.assertEqual(arm, {"75101"})
        self.assertEqual(france, {"Y_GE65": Decimal("14412774.99459")})

    def test_outre_mer_et_ordre_des_colonnes(self):
        flux = io.StringIO("GEO;TIME_PERIOD;FREQ;GEO_OBJECT;RP_MEASURE;AGE;SEX;OBS_VALUE;OBS_STATUS\n"
                           "97501;2023;A;COM;POP;Y_GE65;_T;127.29902;A\n")
        lieux, _, _ = rp.lire_table(flux)
        self.assertEqual(lieux["97501"]["Y_GE65"], Decimal("127.29902"))

    def test_refuser_doublons_observations_groupees_et_incoherences(self):
        for ligne in (LIGNE * 2, LIGNE.replace(";A;A;", ";A;K;"), LIGNE.replace(";A;A;", ";A;W;"),
                      LIGNE.replace("173.6028", "-1"), LIGNE.replace("01001", "1001")):
            with self.assertRaises(ValueError):
                rp.lire_table(io.StringIO(ENTETE + ligne))
        for ages in ({"Y_GE65": 1}, {"_T": 2, "Y_GE65": 3, "Y_GE80": 1, "Y65T79": 2},
                     {"_T": 5, "Y_GE65": 3, "Y_GE80": 1, "Y65T79": 1}):
            with self.assertRaises(ValueError):
                rp.verifier_effectifs({"01001": ages})


class PublicationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def lire(nom):
            return json.loads((rp.PUBLIC / nom).read_text(encoding="utf-8"), parse_float=Decimal)
        cls.annuaire = {code: (nom, dept) for code, nom, dept in lire("communes.json")}
        cls.valeurs = lire("population-65-plus.json")
        cls.meta = lire("population-65-plus-source.json")

    def test_couverture_et_zeros(self):
        self.assertEqual(self.meta["annee"], 2023)
        self.assertEqual(self.meta["geographie"], "2026-01-01")
        self.assertEqual(self.meta["sources"], rp.SOURCES)
        self.assertEqual(self.meta["selection"], {**rp.FILTRES, "AGE": "Y_GE65"})
        self.assertEqual(len(self.valeurs), 34860)
        self.assertLessEqual(self.valeurs.keys(), self.annuaire.keys())
        sans_donnee = Counter(self.annuaire[c][1] for c in self.annuaire.keys() - self.valeurs.keys())
        self.assertEqual(sans_donnee, {"976": 17, "987": 48, "988": 33})
        self.assertEqual(self.valeurs["54310"], 0)
        self.assertEqual(sum(v == 0 for v in self.valeurs.values()), 10)
        for code in ("97601", "97701", "97801", "98801", "98701", "CT-978", "CD-13"):
            self.assertNotIn(code, self.valeurs)

    def test_communes_et_non_arrondissements_ou_communes_deleguees(self):
        for code in ("75101", "75120", "69381", "69389", "13201", "13216", "74011", "02475"):
            self.assertNotIn(code, self.valeurs)
        for code, attendu in {
            "01001": "173.6028", "87116": "343.79376", "74010": "26933.84726", "02360": "588",
            "2A004": "18267.96807", "2B033": "11440.15428",
            "75056": "372009.18062", "69123": "77301.88789", "13055": "173158.1241",
            "97105": "2406.29874", "97209": "17352.34315", "97302": "6090.69588", "97411": "22634.83997",
            "97501": "127.29902", "97502": "1008.90825",
        }.items():
            self.assertEqual(self.valeurs[code], Decimal(attendu))

    def test_csv_json_et_totaux_nationaux(self):
        vus = set()
        effectif = population = Decimal(0)
        with (rp.PUBLIC / "population-65-plus.csv").open(encoding="utf-8-sig", newline="") as f:
            lecteur = csv.reader(f, delimiter=";")
            self.assertEqual(tuple(next(lecteur)), rp.CHAMPS)
            for code, commune, dept, annee, seniors, habitants, source in lecteur:
                self.assertNotIn(code, vus)
                vus.add(code)
                self.assertEqual((commune, dept), self.annuaire[code])
                self.assertEqual(annee, "2023")
                self.assertEqual(self.valeurs[code], Decimal(seniors))
                self.assertTrue(0 <= Decimal(seniors) <= Decimal(habitants))
                self.assertEqual(source, "rp2023_com" if dept == "975" else "rp2023")
                if source == "rp2023":
                    effectif += Decimal(seniors)
                    population += Decimal(habitants)
        self.assertEqual(vus, self.valeurs.keys())
        self.assertEqual(population, 68094280)
        self.assertEqual(effectif, Decimal("14412774.99469"))
        officiel = self.meta["controle"]["france_hors_mayotte_65_plus_insee"]
        self.assertEqual(officiel, Decimal("14412774.99459"))
        self.assertLess(abs(effectif - officiel), Decimal("0.01"))
