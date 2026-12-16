"""Les délibérations SCDL ne valent jamais constat de distribution ni paiement."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import depenses_validees as d
from scripts import paiements_valides as p
from scripts import sources_locales as s
from scripts import territoires_valides as t


URL = "https://data.megalis.bretagne.bzh/OpenData/262202716/Deliberation/2025/817485/" + "a" * 64 + ".pdf"
PISTE = dict(code="22214", annee=2025, organisme="ccas", date="2025-03-07",
             indices=["colis", "aines"], url=URL, source=d.JEU_MEGALIS)


class Megalis(unittest.TestCase):
    def setUp(self):
        rep = TemporaryDirectory()
        self.addCleanup(rep.cleanup)
        self.racine = Path(rep.name)
        self.public = self.racine / "public"
        self.public.mkdir()
        self.ecrire("communes", [["22214", "Village", "22"]])
        self.ecrire("millesimes-communes", {"2025": {"total": 1}})
        self.ecrire("variations-communes", {})
        self.ecrire("contexte-ccas-2025", dict(annee=2025, communes=[dict(code="22214", siren="262202716")]))
        self.index = dict(version=1, annee=2025, pistes=[PISTE])
        self.ecrire("pistes-scdl-2025", self.index)
        self.avis = dict(code="22214", annee=2025, etat="annonce", organisme="ccas", source=URL, page=4)
        self.paiement = dict(code="22214", annee=2025, centimes=10001, taxe="TTC", payeur="ccas",
                             marches=[], source=URL, page=2)
        self.campagne = dict(id="22214-2025-test", code="22214", year=2025, org="CCAS de Village",
                             amount=None, amountKind="inconnu", sources=[dict(url=URL)])

    def ecrire(self, nom, contenu):
        (self.public / (nom + ".json")).write_text(json.dumps(contenu), encoding="utf-8")

    def test_trois_controles_et_corrections_non_elargies(self):
        campagnes = []
        self.assertEqual(t.integrer([self.avis], [], campagnes, self.public), [self.avis])
        self.assertEqual(campagnes[0]["sources"][0]["publisher"], "CCAS de Village")
        self.assertIsNone(campagnes[0]["amount"])
        self.assertEqual(p.valider(self.paiement, [], [self.campagne], self.public), self.paiement)
        demande = dict(self.paiement, fiche=self.campagne["id"])
        del demande["payeur"], demande["marches"]
        self.assertEqual(d.valider(demande, [self.campagne], self.public), demande)
        with self.assertRaises(d.Refus):
            d.valider_source(URL, "22214", [], self.public, 4)
        for modification in (dict(page=0), dict(page=10000), dict(payeur="commune"), dict(annee=2024),
                             dict(source=URL + "#page=2"), dict(source=URL + "?token=secret")):
            with self.assertRaises(ValueError):
                p.valider(dict(self.paiement, **modification), [], [self.campagne], self.public)
        for modification in (dict(organisme="autre"), dict(organisme="commune"), dict(page=0),
                             dict(source=URL.replace("817485", "817484"))):
            with self.assertRaises(ValueError):
                t.valider(dict(self.avis, **modification), [], self.public)

    def test_une_piste_exacte_sans_perimetre_mixte(self):
        for pistes in ([], [PISTE, PISTE], [dict(PISTE, indices=["colis", "perimetreMixte"])],
                       [dict(PISTE, organisme="commune")], [dict(PISTE, code="22015")],
                       [dict(PISTE, annee=2024)], [dict(PISTE, source="https://exemple.fr")]):
            self.ecrire("pistes-scdl-2025", dict(self.index, pistes=pistes))
            with self.assertRaises(ValueError):
                p.valider(self.paiement, [], [self.campagne], self.public)
            with self.assertRaises(ValueError):
                t.valider(self.avis, [], self.public)

    def test_siren_et_millesime(self):
        for url in (URL.replace("262202716", "262202717"), URL.replace("262202716", "212200158"),
                    URL.replace("2025", "2024"), URL.replace(".pdf", ".html"),
                    URL.replace("bretagne.bzh", "bretagne.bzh.example"), URL.replace("a"*64, "a"*63)):
            self.ecrire("pistes-scdl-2025", dict(self.index, pistes=[dict(PISTE, url=url)]))
            self.assertFalse(d.megalis(url, "22214", 2025, "ccas", self.public))
        url = URL.replace("262202716", "212200158").replace("2025", "2026")
        piste = dict(PISTE, organisme="commune", code="22015", url=url, date="2026-03-07")
        self.ecrire("pistes-scdl-2025", dict(self.index, pistes=[piste]))
        self.assertFalse(d.megalis(url, "22015", 2025, "commune", self.public))
        piste["indices"] = ["noel", "anneeExplicite"]
        self.ecrire("pistes-scdl-2025", dict(self.index, pistes=[piste]))
        self.assertTrue(d.megalis(url, "22015", 2025, "commune", self.public))

    def test_seule_la_piece_approuvee_survit_au_retrait(self):
        suivant = dict(self.index, pistes=[])
        s.archiver(suivant, self.index, self.racine, self.public)
        self.assertNotIn("archivesValidees", suivant)
        dossier = self.racine / "territoires-valides"
        dossier.mkdir()
        (dossier / "22214-2025-annonce.json").write_text(json.dumps(self.avis), encoding="utf-8")
        s.archiver(suivant, self.index, self.racine, self.public)
        self.assertEqual(len(suivant["archivesValidees"]), 1)
        self.ecrire("pistes-scdl-2025", suivant)
        self.ecrire("contexte-ccas-2025", dict(annee=2025, communes=[]))
        self.assertEqual(t.valider(self.avis, [], self.public), self.avis)
        self.assertFalse(d.megalis(URL, "22015", 2025, "ccas", self.public))
        self.assertFalse(d.megalis(URL, "22214", 2025, "commune", self.public))
        suivant["pistes"] = [dict(PISTE, indices=["perimetreMixte"])]
        self.ecrire("pistes-scdl-2025", suivant)
        self.assertFalse(d.megalis(URL, "22214", 2025, "ccas", self.public))


if __name__ == "__main__":
    unittest.main()
