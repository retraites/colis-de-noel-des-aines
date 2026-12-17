"""Découverte, seconde lecture et changements admissibles du catalogue."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import editions_territoires as edition
from scripts import territoires_valides as tv


class PublicationTerritoriale(unittest.TestCase):
    def setUp(self):
        rep = tempfile.TemporaryDirectory()
        self.addCleanup(rep.cleanup)
        self.public = Path(rep.name)
        self.dossier = self.public / "territoires-valides"
        (self.public / "sites-mairies").mkdir()
        self.ecrire("sites-mairies/01", {"01001": ["https://mairie.example/"]})
        self.ecrire("millesimes-communes", {"2025":{"total":1}, "2026":{"total":1}})
        self.ecrire("communes", [["01002", "Commune nouvelle", "01"]])
        self.ecrire("variations-communes", {"2025":{"supprimer":["01002"], "inscrire":[["01001","Village","01"]]}})
        self.ecrire("campagnes", [])
        self.ecrire("territoires", [])
        self.avis = dict(code="01001", annee=2025, etat="annonce", organisme="ccas",
                         source="https://mairie.example/actualites/colis-de-noel/", page=0)
        self.bilan = dict(self.avis, source="https://mairie.example/medias/MM19.pdf", page=8, etat="remise")

    def ecrire(self, nom, contenu):
        (self.public / (nom + ".json")).write_text(json.dumps(contenu))

    def test_decouverte_avec_un_seul_justificatif_public(self):
        for etat in ("remise", "partielle"):
            c = []
            d = dict(self.bilan, etat=etat)
            self.assertEqual(tv.integrer([d], [], c, self.public), [d])
            self.assertEqual(len(c), 1)
            self.assertEqual(c[0]["stage"], "distribue")
            self.assertEqual(c[0]["city"], "Village")
            self.assertEqual(c[0]["sources"][0]["url"], self.bilan["source"] + "#page=8")
            self.assertEqual("partielle" in c[0]["title"], etat == "partielle")
            for champ in ("amount", "unit", "tax", "q"):
                self.assertIsNone(c[0][champ])

    def test_annonce_puis_remise_preserve_fiche_et_sources(self):
        c = []
        self.assertEqual(edition.preparer([self.avis], self.dossier, self.public), 1)
        avis = tv.appliquer(c, self.dossier, self.public)
        self.assertEqual(avis, [self.avis])
        self.assertEqual(c[0]["stage"], "annonce")
        self.ecrire("campagnes", c)
        self.ecrire("territoires", avis)
        self.assertEqual(edition.preparer([self.avis], self.dossier, self.public), 0)
        self.assertEqual(edition.preparer([self.bilan], self.dossier, self.public), 1)
        actuelles = []
        nouveaux = tv.appliquer(actuelles, self.dossier, self.public)
        self.assertEqual(nouveaux, [self.bilan])
        self.assertEqual(len(actuelles), 1)
        self.assertEqual(actuelles[0]["id"], c[0]["id"])
        self.assertEqual(actuelles[0]["stage"], "distribue")
        self.assertEqual(len(actuelles[0]["sources"]), 2)
        self.assertEqual(edition.selection([self.avis], nouveaux, actuelles, self.public), [])
        self.assertEqual(edition.selection([self.bilan], nouveaux, actuelles, self.public), [])
        self.assertEqual(tv.valider(self.bilan, actuelles, self.public), self.bilan)

    def test_indice_public_non_municipal_puis_remise(self):
        piste = dict(self.avis, etat="indice", source="https://presse-regionale.fr/reportages/decembre-2025")
        c = []
        avant = tv.integrer([piste], [], c, self.public)
        self.assertEqual(c[0]["stage"], "indice")
        self.assertEqual(c[0]["sources"][0]["publisher"], "presse-regionale.fr")
        self.assertIsNone(c[0]["amount"])
        self.assertIsNone(c[0]["q"])
        self.assertEqual(edition.selection([dict(piste,etat="remise")], [], [], self.public), [])
        self.assertEqual(edition.selection([piste], avant, c, self.public), [])
        for lien in ["https://127.0.0.1/indice", "https://service.local/indice",
                     "https://bit.ly/serie", "https://exemple.fr/archive.zip", "https://exemple.fr/secret",
                     "https://journal.fr/avis?contact=1", "https://journal.fr/"]:
            self.assertEqual(edition.selection([dict(piste,source=lien)], [], [], self.public), [])
        apres = tv.integrer([self.bilan], avant, c, self.public)
        self.assertEqual((len(c), c[0]["stage"], len(c[0]["sources"])), (1, "distribue", 2))
        self.assertEqual(edition.selection([piste], apres, c, self.public), [])

    def test_proteger_le_budget_et_les_quantites_annoncees(self):
        c = []
        tv.integrer([self.avis], [], c, self.public)
        c[0].update(amount=3500, amountKind="budget", tax="HT")
        for autre in ([dict(c[0], q=100)], [dict(c[0], org="Ville de Village")], c * 2):
            avant = deepcopy(autre)
            self.assertEqual(edition.selection([self.bilan], [], autre, self.public), [])
            self.assertEqual(autre, avant)
        tv.integrer([self.bilan], [], c, self.public)
        self.assertEqual((c[0]["amount"], c[0]["amountKind"], c[0]["tax"]), (3500,"budget","HT"))

    def test_ambiguite_et_liens_non_admissibles(self):
        self.assertEqual(edition.selection([self.bilan, self.avis], [], [], self.public), [])
        for delta in (dict(code="01002"), dict(annee=2026), dict(annee=2025.0), dict(page=True),
                      dict(page=0), dict(page=10000), dict(etat="absence"), dict(etat="attendre"),
                      dict(montant=150), dict(auteur="privé"), dict(organisme="association"),
                      dict(source="https://tiers.example/bulletin.pdf"), dict(source="https://127.0.0.1/p.pdf"),
                      dict(source="https://mairie.example/../secret.pdf"),
                      dict(source="https://mairie.example/secret.pdf?token=test"),
                      dict(source="https://mairie.example/nom%40exemple.fr.pdf"),
                      dict(source="https://mairie.example/0601020304.pdf")):
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                tv.valider(dict(self.bilan, **delta), [], self.public)

    def test_retrait_et_changement_hors_perimetre(self):
        with patch.object(edition, "recevoir", return_value=[]), patch.object(edition, "export", return_value=[]), \
                patch.object(edition, "lire_ajouts", return_value=[self.bilan]), self.assertRaises(ValueError):
            edition.confirmer()
        with patch.object(edition, "git", side_effect=[b"app/page.tsx\0", b""]), self.assertRaises(ValueError):
            edition.lire_ajouts()
        self.assertNotIn("public/donnees/paiements.json", edition.EXPORTS)
        self.assertNotIn("public/donnees/marches.json", edition.EXPORTS)
