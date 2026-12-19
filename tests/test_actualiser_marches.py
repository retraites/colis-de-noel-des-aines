"""Relevés nationaux synthétiques. Aucun accès réseau."""
from datetime import date
from functools import partial
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import editions_marches as edition
from scripts import marches_valides as mv
from scripts.marches import actualiser as a


FIN = date(2026, 12, 16)
VILLE = "Saint-Martin"
SIRET = "21010001200015"
REF = ({SIRET[:9]: "01001"}, {"01001": (VILLE, "01")}, {("01", "saint martin"): {"01001"}})
REGIONS = {"01": ["Ain", "Auvergne-Rhône-Alpes"]}
DECP = dict(id="2025/34", acheteur_id=SIRET, objet="Paniers gourmands de Noël pour les seniors",
            codecpv="15897300-5", datenotification="2025-11-02", datepublicationdonnees="2026-02-13",
            montant=6500, dureemois=12, techniques="Accord-cadre")
BOAMP = dict(idweb="25-99999", objet="Colis de Noël des aînés", dateparution="2025-08-03",
             nature_libelle="Avis de marché", nomacheteur="Commune de Saint-Martin",
             code_departement=["01"], donnees="{}")
PIECE = "https://www.boamp.fr/pages/avis/?q=idweb:25-99999"


def declaration(**champs):
    return a.declaration(dict(DECP, **champs), FIN, REF, REGIONS, {})


def avis(**champs):
    return a.avis(dict(BOAMP, **champs), FIN, REF, REGIONS, {}, set())


class Actualisation(unittest.TestCase):
    def fonds_fictif(self):
        # Le dossier des décisions, le fonds et le cache doivent toujours
        # décrire le même univers, y compris pendant une intégration réelle.
        racine = Path(self.enterContext(tempfile.TemporaryDirectory()))
        fond, pistes, decisions = racine / "base.json", racine / "pistes.json", racine / "decisions"
        fond.write_text("[]")
        pistes.write_text("[]")
        decisions.mkdir()
        self.enterContext(patch.object(mv, "FONDS", fond))
        self.enterContext(patch.object(mv, "PISTES", pistes))
        self.enterContext(patch.object(mv, "appliquer", partial(mv.appliquer, dossier=decisions)))
        return pistes, decisions

    def test_decisions_reelles_coherentes_avec_les_pistes_du_registre(self):
        pistes = mv.charger(mv.PISTES)
        a.verifier(pistes, pistes, mv.charger(mv.FONDS))

    def test_notification_et_publication_tardive(self):
        x = declaration()
        self.assertEqual(x["code"], "01001")
        self.assertEqual(x["id"], "decp-" + SIRET + "2025_34_15897300")
        self.assertEqual(x["year"], 2025)
        self.assertEqual(x["sources"][0]["date"], "2026-02-13")
        self.assertIn("accord-cadre", x["amountKind"])
        self.assertEqual(x["amount"], 6500)
        self.assertIsNone(x["q"])
        for changement in (dict(acheteur_id="00000000000000"), dict(datenotification="2014-12-01"),
                           dict(datepublicationdonnees="2026-12-25"), dict(idmodification="1"),
                           dict(objet="Colis des fêtes pour les agents"), dict(objet="Colis postaux"),
                           dict(objet="Colis gourmands pour les seniors x@example.com"),
                           dict(objet="Colis de Noël, Mme Exemple"),
                           dict(objet="Colis de Noël, +33 (0)1 23 45 67 89")):
            self.assertIsNone(declaration(**changement))
        self.assertEqual(declaration(datenotification="2022-11-02")["year"], 2022)
        conflit = {SIRET: {("01002", True)}}
        self.assertIsNone(a.declaration(DECP, FIN, REF, REGIONS, conflit))

    def test_boamp_sans_deduction_de_montant(self):
        x = avis()
        self.assertEqual(x["id"], "boamp-25-99999")
        self.assertEqual(avis(idweb="23-777", dateparution="2023-09-01")["year"], 2023)
        self.assertEqual(x["stage"], "consultation")
        self.assertEqual(x["sources"][0]["url"], PIECE)
        self.assertIsNone(x["amount"])
        self.assertIsNone(x["tax"])
        self.assertIsNone(avis(nature_libelle="Avis d'annulation"))
        self.assertIsNone(avis(nature_libelle="Résultat de marché"))
        self.assertIsNone(avis(nomacheteur="Communauté de communes de Saint-Martin"))
        self.assertIsNone(avis(code_departement="02"))
        self.assertIsNone(avis(objet="=Colis de Noël pour les seniors"))
        self.assertIsNone(avis(objet="Colis de Pâques aux aînés"))
        self.assertIsNone(a.avis(BOAMP, FIN, REF, REGIONS, {}, {"25-99999"}))
        self.assertEqual(avis(nature_libelle="Résultat de marché",
                              donnees={"attribue": {"titulaire": {"nom": "Entreprise"}}})["stage"], "attribution")

    def test_ajouts_sans_doublons_et_sans_revisions(self):
        self.fonds_fictif()
        x, y = declaration(), avis()
        futur = avis(idweb="26-345", dateparution="2026-01-03")
        self.assertEqual(a.ajouts([], [futur, y, x, y, x]), [futur, y, x])
        self.assertEqual(a.ajouts([x], [dict(x, amount=42)]), [])
        self.assertEqual(a.ajouts([], [x, dict(x, amount=42)]), [])
        self.assertEqual(a.ajouts([dict(x, id="decp-autre", title="Autre intitulé")], [x]), [])
        ancien = dict(x, id="decp-ancien", title="Autre titre",
                      sources=[{"url": "https://colibre.fr/marches/" + x["id"][5:]}])
        self.assertEqual(a.ajouts([ancien], [x]), [])
        for apres in ([], [dict(x, amount=25)], [y, x], [x, x]):
            with self.assertRaises(ValueError):
                a.verifier([x], apres, [])

    def test_exclusion_jusqu_a_validation_puis_gel_de_la_decision(self):
        x = avis()
        self.assertTrue(mv.marche_senior(x))
        with tempfile.TemporaryDirectory() as dossier:
            p = Path(dossier)
            (p / "marches.json").write_text("[]")
            fond = p / "base.json"
            fond.write_text("[]")
            pistes = p / "pistes.json"
            pistes.write_text(json.dumps([x]))
            decisions = p / "decisions"
            self.assertEqual(mv.appliquer([], decisions, pistes=[x]), [])
            d = dict(id=x["id"], empreinte=mv.empreinte(x), sources=[PIECE])
            self.assertEqual(edition.preparer([d], decisions, fond, p, pistes), 1)
            retenus = mv.appliquer([], decisions, pistes=[x])
            self.assertEqual([m["id"] for m in retenus], [x["id"]])
            edition.valider_lot([x], [], retenus, [d])
            for modifie in ([], [dict(x, title="Autre titre")], [dict(x, sources=[])], [x, x]):
                with self.assertRaises(ValueError):
                    mv.appliquer([], decisions, pistes=modifie)

    def test_relecture_cache_separee_et_indisponibilite(self):
        p, decisions = self.fonds_fictif()
        with patch.object(a, "relever", return_value=[avis()]):
            self.assertEqual(a.actualiser("boamp", FIN, simuler=True), [avis()])
            self.assertEqual(mv.charger(p), [])
            self.assertEqual(a.actualiser("boamp", FIN), [avis()])
        with patch.object(a, "relever", side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                a.actualiser("decp", FIN)
        self.assertEqual(mv.charger(p), [avis()])
        # Une validation sur une piste déjà consignée doit résister à une
        # actualisation, et rester bloquante si la piste d'origine disparaît.
        x = avis()
        d = dict(id=x["id"], empreinte=mv.empreinte(x), sources=[PIECE])
        (decisions / (x["id"] + ".json")).write_text(json.dumps(d))
        suite = avis(idweb="26-345", dateparution="2026-01-03")
        with patch.object(a, "relever", return_value=[suite]):
            self.assertEqual(a.actualiser("boamp", FIN), [suite])
            self.assertEqual(mv.charger(p), [x, suite])
            p.write_text("[]")
            with self.assertRaisesRegex(ValueError, "Marché absent du fonds"):
                a.actualiser("boamp", FIN)
            self.assertEqual(mv.charger(p), [])
        for url in ("http://www.data.gouv.fr/a", "https://www.data.gouv.fr.invalid/a", "https://localhost/a"):
            self.assertRaises(ValueError, a._autoriser, url)
