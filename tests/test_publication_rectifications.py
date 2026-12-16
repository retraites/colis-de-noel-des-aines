"""Exercices hors ligne du circuit de correction des seules dépenses établies."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import editions_rectifications as edition
from scripts import rectifications_valides as pv


class Rectifications(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.public = Path(tmp.name)
        self.dossier = self.public / "rectifications-validees"
        annuaire = self.public / "sites-mairies"
        annuaire.mkdir()
        (annuaire / "01.json").write_text('{"01001":["https://mairie.example"]}')
        self.c = dict(id="01001-2025-colis", code="01001", city="Commune", year=2025, q=12,
                      amount=120.39, amountKind="depense", tax="TTC", note="Bilan 120,39 euros",
                      sources=[dict(url="https://mairie.example/bilan.pdf#page=1")],
                      observations=[dict(label="Remise", value="12 colis", sourceIndex=0)])
        self.d = dict(fiche=self.c["id"], code="01001", annee=2025, empreinte=pv.empreinte(self.c),
                      centimes=15001, taxe="TTC", source="https://mairie.example/rapport.pdf", page=7)
        (self.public / "campagnes.json").write_text(json.dumps([self.c]))
        (self.public / "paiements.json").write_text("[]")

    def test_trace_conservation_et_rejeu(self):
        self.assertEqual(edition.preparer([self.d], self.dossier, self.public), 1)
        self.assertEqual(edition.preparer([self.d], self.dossier, self.public), 0)
        for _ in range(2):
            c = deepcopy(self.c)
            pv.appliquer([c], [], self.dossier, self.public)
            self.assertEqual(c["amount"], 150.01)
            self.assertEqual(c["q"], 12)
            self.assertEqual(c["tax"], "TTC")
            self.assertEqual(c["sources"][:1], self.c["sources"])
            self.assertEqual(c["observations"][:1], self.c["observations"])
            self.assertEqual(c["observations"][1]["sourceIndex"], 1)
            self.assertEqual(c["sources"][-1]["url"], self.d["source"] + "#page=7")
            self.assertIn("120,39 €", c["note"])
            self.assertIn("150,01 €", c["note"])
            self.assertIn(self.c["note"], c["note"])
            autre = dict(self.d, empreinte=pv.empreinte(c), source="https://mairie.example/compte.pdf")
            self.assertRaises(ValueError, pv.valider, autre, [c], self.public)
        self.assertRaises(ValueError, pv.appliquer, [dict(self.c, q=60)], [], self.dossier, self.public)

    def test_montant_taxation_identite_et_document(self):
        for manque in (dict(centimes=True), dict(centimes=0), dict(centimes=12039), dict(centimes=15001.0),
                       dict(taxe=None), dict(taxe="HT"), dict(annee=2024), dict(page=0), dict(page=151),
                       dict(fiche="../test"), dict(code="01002"), dict(texte="privé"), dict(empreinte="0"*64),
                       dict(source="https://mairie.example/bilan.pdf"), dict(source="https://mairie.example/BILAN.pdf"),
                       dict(source="https://tiers.example/rapport.pdf"), dict(source=self.d["source"]+"#page=7"),
                       dict(source=self.d["source"]+"?token=1"), dict(source="https://mairie.example/article.html")):
            with self.subTest(manque=manque), self.assertRaises(ValueError):
                pv.valider(dict(self.d, **manque), [self.c], self.public)
        for taxe in (None, "HT", "TTC"):
            c = dict(self.c, tax=taxe)
            d = dict(self.d, taxe=taxe, empreinte=pv.empreinte(c))
            self.assertEqual(pv.valider(d, [c], self.public), d)
        for changement in (dict(amountKind="budget"), dict(amountKind="commande"), dict(amount=None),
                           dict(amount=0), dict(sources=[]), dict(note="plusieurs saisons")):
            c = dict(self.c, **changement)
            d = dict(self.d, empreinte=pv.empreinte(c))
            self.assertRaises(ValueError, pv.valider, d, [c], self.public)

    def test_concurrences_et_deja_paye(self):
        for campagnes in ([], [self.c, dict(self.c, id="autre")], [dict(self.c, q=99)],
                          [self.c, dict(self.c, code="01002", id="autre",
                                        sources=[dict(url=self.d["source"]+"#page=4")])]):
            self.assertRaises(ValueError, pv.valider, self.d, campagnes, self.public)
        deja = dict(code="01001", annee=2025, source="https://mairie.example/pv.pdf")
        self.assertEqual(edition.selection([self.d], [self.c], [deja], self.public), [])
        self.assertEqual(edition.preparer([self.d, dict(self.d, centimes=499)], self.dossier, self.public), 0)
        (self.public / pv.nom(self.d)).write_text("{}")
        self.assertRaises(ValueError, pv.valider, self.d, [self.c], self.public, depots=self.public)

    def test_retrait_et_controle_de_l_arbre(self):
        def avant(nom, revision="HEAD"):
            return [deepcopy(self.c)] if nom == "campagnes" else []
        with patch.object(edition, "lire_ajouts", return_value=[self.d]), patch.object(edition, "export", avant), \
                patch.object(pv.depenses, "_sites", return_value={"mairie.example": "01001"}):
            with patch.object(edition, "recevoir", return_value=[self.d]):
                edition.confirmer()
            for modifie in ([], [self.d, self.d], [dict(self.d, page=8)]):
                with patch.object(edition, "recevoir", return_value=modifie), self.assertRaises(ValueError):
                    edition.confirmer()
            self.assertRaises(ValueError, edition.verifier)
        with patch.object(edition, "git", side_effect=[b"app/page.tsx\0", b""]):
            self.assertRaises(ValueError, edition.lire_ajouts)

    def test_export_reconstitue_et_aucune_autre_modification(self):
        apres = deepcopy(self.c)
        pv.integrer([self.d], [apres], self.public)
        donnees = {
            "HEAD:public/donnees/campagnes.json": json.dumps([self.c]).encode(),
            "HEAD:public/donnees/paiements.json": b"[]",
            ":public/donnees/campagnes.json": json.dumps([apres]).encode(),
            "HEAD:public/donnees/campagnes.csv": b"id;amount;note;sources\n",
            "HEAD:data/edition.json": b'{"date":"2026-01-02"}',
            ":data/edition.json": b'{"date":"2026-01-03"}',
        }
        with patch.object(edition, "lire_ajouts", return_value=[self.d]), \
                patch.object(edition, "git", side_effect=lambda _, cible: donnees[cible]), \
                patch.object(pv.depenses, "_sites", return_value={"mairie.example": "01001"}):
            donnees[":public/donnees/campagnes.csv"] = edition._csv([apres])
            edition.verifier()
            for fichier, nouvelle in (("campagnes.json", json.dumps([dict(apres, q=99)]).encode()),
                                      ("campagnes.csv", b"alteration")):
                with patch.dict(donnees, {":public/donnees/" + fichier: nouvelle}):
                    self.assertRaises(ValueError, edition.verifier)
