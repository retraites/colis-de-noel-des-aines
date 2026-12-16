"""Les paiements annuels complètent le registre sans cumul des lots."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import editions_automatiques as citoyen
from scripts import editions_paiements as edition
from scripts import paiements_valides as pv


class PublicationPaiements(unittest.TestCase):
    def setUp(self):
        rep = tempfile.TemporaryDirectory()
        self.addCleanup(rep.cleanup)
        self.public = Path(rep.name)
        annuaire = self.public / "sites-mairies"
        annuaire.mkdir()
        (annuaire / "01.json").write_text('{"01001":["https://mairie.example"]}')
        self.dossier = self.public / "paiements-valides"
        self.p = dict(code="01001", annee=2025, centimes=123456, taxe="TTC",
                      source="https://mairie.example/rapport.pdf", page=7,
                      marches=["boamp-24-15", "decp-test"], payeur="ccas")
        self.m = [dict(id="boamp-24-15", code="01001", year=2024, date="2024-07-12",
                       period="24 mois", amount=189000), dict(id="decp-test", code="01001", year=2025)]
        self.c = [dict(id="exemple", code="01001", year=2025, org="CCAS", amount=None, sources=[])]
        self.ecrire("marches", self.m)
        self.ecrire("campagnes", self.c)
        self.ecrire("paiements", [])

    def ecrire(self, nom, contenu):
        (self.public / (nom + ".json")).write_text(json.dumps(contenu))

    def test_un_total_deux_lots_et_second_passage_sans_effet(self):
        marches = deepcopy(self.m)
        self.assertEqual(edition.preparer([self.p], self.dossier, self.public), 1)
        paiements = pv.appliquer(self.c, self.m, self.dossier, self.public)
        self.assertEqual(paiements, [self.p])
        self.assertEqual(self.m, marches)
        self.assertEqual(self.c[0]["amount"], 1234.56)
        self.assertEqual(self.c[0]["amountKind"], "depense")
        self.assertEqual(self.c[0]["sources"][0]["url"], self.p["source"] + "#page=7")
        self.ecrire("paiements", paiements)
        self.ecrire("campagnes", self.c)
        self.assertEqual(edition.preparer([self.p], self.dossier, self.public), 0)

    def test_total_separe_quand_la_fiche_manque_ou_est_incompatible(self):
        for campagnes in ([], self.c * 2, [dict(self.c[0], org="Mairie")],
                          [dict(self.c[0], amount=9000, amountKind="budget")]):
            avant = deepcopy(campagnes)
            self.assertEqual(pv.integrer([self.p], self.m, campagnes, self.public), [self.p])
            self.assertEqual(campagnes, avant)
            self.assertEqual(edition.selection([self.p], [self.p], self.m, campagnes, self.public), [])

    def test_sans_marche_une_campagne_connue_suffit(self):
        paiement = dict(self.p, marches=[])
        self.ecrire("marches", [])
        self.assertEqual(edition.preparer([paiement], self.dossier, self.public), 1)
        self.assertEqual(pv.appliquer(self.c, [], self.dossier, self.public), [paiement])
        self.assertEqual(self.c[0]["amount"], 1234.56)
        self.assertEqual(self.c[0]["amountKind"], "depense")
        self.assertEqual(self.c[0]["sources"][0]["url"], paiement["source"] + "#page=7")
        self.ecrire("paiements", [paiement])
        self.ecrire("campagnes", self.c)
        self.assertEqual(edition.preparer([paiement], self.dossier, self.public), 0)

    def test_sans_marche_exige_la_meme_commune_et_le_meme_noel(self):
        paiement = dict(self.p, marches=[])
        autre_commune = dict(self.c[0], code="01002")
        autre_noel = dict(self.c[0], year=2024)
        for campagnes in ([], [autre_commune], [autre_noel], [autre_commune, autre_noel],
                          [dict(self.c[0], amountKind="depense", amount=670)]):
            with self.subTest(campagnes=campagnes), self.assertRaises(ValueError):
                pv.valider(paiement, self.m, campagnes, self.public)
            self.assertEqual(edition.selection([paiement], [], self.m, campagnes, self.public), [])
        for champs in (dict(source="https://tiers.example/rapport.pdf"), dict(centimes=0), dict(page=0)):
            with self.subTest(champs=champs), self.assertRaises(ValueError):
                pv.valider(dict(paiement, **champs), [], self.c, self.public)

    def test_sans_marche_pas_de_lien_invente_ni_de_cumul(self):
        paiement = dict(self.p, marches=[])
        for campagnes in (self.c * 2, [dict(self.c[0], org="Mairie")],
                          [dict(self.c[0], amountKind="budget", amount=1500)]):
            avant = deepcopy(campagnes)
            self.assertEqual(pv.integrer([paiement], self.m, campagnes, self.public), [paiement])
            self.assertEqual(campagnes, avant)
        avec_marche = dict(self.p, page=8, payeur="commune")
        with self.assertRaises(ValueError):
            pv.integrer([paiement, avec_marche], self.m, self.c, self.public)
        self.assertEqual(edition.selection([paiement, avec_marche], [], self.m, self.c, self.public), [])
        self.assertEqual(edition.selection([paiement], [avec_marche], self.m, self.c, self.public), [])
        autre_noel = dict(paiement, annee=2024)
        with self.assertRaises(ValueError):
            pv.integrer([paiement, autre_noel], [], [*self.c, dict(self.c[0], year=2024)], self.public)

    def test_ambiguite_et_concurrence_des_contributions(self):
        for autre in (self.p, dict(self.p, centimes=98765), dict(self.p, taxe=None, page=8)):
            self.assertEqual(edition.preparer([self.p, autre], self.dossier, self.public), 0)
        depense = [dict(self.c[0], amountKind="depense", amount=1)]
        with self.assertRaises(ValueError):
            pv.integrer([self.p], self.m, depense, self.public)
        self.ecrire("paiements", [self.p])
        d = {k: v for k, v in self.p.items() if k not in ("payeur", "marches")}
        with self.assertRaises(citoyen.depenses.Refus):
            citoyen._classer(dict(ref="test", depense=dict(d, fiche="exemple")), self.c,
                              self.dossier, self.public)

    def test_champs_interdits_et_mauvaise_attribution(self):
        with self.assertRaises(ValueError):
            pv.valider({k: v for k, v in self.p.items() if k != "marches"}, self.m, self.c, self.public)
        for manque in (dict(code="01002"), dict(marches=None), dict(marches=""), dict(marches={}),
                       dict(marches=["decp-inconnu"]),
                       dict(marches=["decp-test"] * 2), dict(annee=2023), dict(annee=2099),
                       dict(centimes=True), dict(centimes=0), dict(centimes=123456.0), dict(page=0),
                       dict(taxe="inconnue"), dict(payeur="epci"), dict(texte="privé"),
                       dict(source=self.p["source"] + "?secret=1"), dict(source="https://tiers.example/rapport.pdf")):
            with self.subTest(manque=manque), self.assertRaises(ValueError):
                pv.valider(dict(self.p, **manque), self.m, self.c, self.public)
        for duree in (None, "5 mois", "6 mois, puis 2 reconductions possibles"):
            with self.assertRaises(ValueError):
                pv.valider(self.p, [dict(self.m[0], period=duree), self.m[1]], self.c, self.public)

    def test_retrait_et_reecriture_avant_fusion(self):
        def avant(nom, revision="HEAD"):
            return {"paiements": [], "marches": self.m, "campagnes": self.c}[nom]
        with patch.object(edition, "lire_ajouts", return_value=[self.p]), patch.object(edition, "export", avant):
            with patch.object(edition, "recevoir", return_value=[]), self.assertRaises(ValueError):
                edition.confirmer()
            with patch.object(edition, "recevoir", return_value=[dict(self.p, page=2)]), self.assertRaises(ValueError):
                edition.confirmer()
            with patch.object(edition, "recevoir", return_value=[self.p]):
                with patch.object(pv.depenses, "_sites", return_value={"mairie.example": "01001"}):
                    edition.confirmer()

    def test_aucune_autre_modification_indexee(self):
        with patch.object(edition, "git", side_effect=[b"app/page.tsx\0", b""]):
            with self.assertRaises(ValueError):
                edition.lire_ajouts()
        self.assertNotIn("public/donnees/marches.json", edition.EXPORTS)
