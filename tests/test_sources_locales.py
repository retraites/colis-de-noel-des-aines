"""Tests hors réseau des traitements 2025, sur données synthétiques."""
import unittest
from unittest.mock import patch

from scripts import sources_locales as s


class Comptes(unittest.TestCase):
    def test_siren_non_ambigu_et_millesime(self):
        dila = (b"siret;code_insee_commune\n26000000100012;01001\n26000000100013;01001\n"
                b"26000000200010;01001\n26000000200020;01002\n26000000300001;99999\n")
        self.assertEqual(s.centres(dila, {"01001", "01002"}), {"260000001": "01001"})

    def test_arrondis_et_precision(self):
        self.assertEqual(s.centimes("4057.96000000001"), 405796)
        self.assertEqual(s.centimes("89,93"), 8993)
        with self.assertRaises(ValueError):
            s.centimes("1.234")

    def test_agrégat_unique_hors_cias(self):
        def export(*specifications):
            lignes = ["siren;ident;exer;agregat;montant;type;code_dep"]
            for numero, type_centre in specifications:
                siren = f"26000000{numero}"
                lignes.append(f"{siren};{siren}00015;2025;{s.AGREGAT};12.34;{type_centre};01")
            return "\n".join(lignes).encode()
        annuaire = {"260000001": "01001", "260000002": "01002", "260000003": "01001"}
        data = export((1, "CCAS"), (2, "CIAS"), (4, "CCAS"))
        rapport = s.comptes(data, annuaire, data)
        self.assertEqual(rapport["communes"], [{"code": "01001", "siren": "260000001",
                                              "achatsChargesExternesCentimes": 1234}])
        self.assertEqual(rapport["exclus"]["horsCCAS"], 1)
        self.assertFalse(s.comptes(export((1, "CCAS"), (1, "CCAS")), annuaire)["communes"])
        self.assertFalse(s.comptes(export((1, "CCAS"), (3, "CCAS")), annuaire)["communes"])
        with self.assertRaises(ValueError):
            s.comptes(data, annuaire, data.replace(b"12.34", b"12.35"))


class Actes(unittest.TestCase):
    def test_perimetre(self):
        texte = "Choix du prestataire pour les colis de Noël des aînés"
        self.assertIn("achat", s.indices(texte, 2025))
        self.assertTrue(s.indices(texte + " 2025", 2026))
        for objet in (texte + " 2024", texte + " du personnel", "Repas des aînés", "Colis de Pâques aux aînés"):
            self.assertFalse(s.indices(objet, 2025))
        self.assertFalse(s.indices(texte, 2026))

    def test_limitation_des_champs_et_des_liens(self):
        piece = "https://data.megalis.bretagne.bzh/OpenData/260000001/Deliberation/2025/77/" + "a" * 64 + ".pdf"
        texte = ("COLL_SIRET;DELIB_ID;DELIB_DATE;DELIB_OBJET;DELIB_URL\n"
                 "26000000100012;ABC;2025-11-02;Colis Noël des aînés, prénom confidentiel 500 €;" + piece)
        mapping = {"260000001": ("01001", "ccas")}
        meta, pistes = s.extraire(texte.encode(), "a" * 24, mapping)
        self.assertEqual(meta["rattachees"], 1)
        self.assertEqual(pistes[0]["url"], piece)
        for valeur in ("prénom", "500 €", "ABC", "confidentiel"):
            self.assertNotIn(valeur, str(pistes))
        _, autre = s.extraire((texte + "?token=secret").encode(), "a" * 24, mapping)
        self.assertEqual(autre[0]["url"], autre[0]["source"])
        self.assertNotIn("secret", str(autre))
        self.assertFalse(s.extraire(texte.encode(), "a" * 24, {})[1])

    def test_reprise_et_doublons(self):
        depot = dict(url="https://static.data.gouv.fr/test.csv", last_modified="2026-03-01")
        sources = {"a": (s.scdl.MEGALIS, depot)}
        with patch.object(s, "lire", return_value=b"test") as lire, patch.object(
                s, "extraire", side_effect=lambda *a: ({"etat": "lu", "rattachees": 10001},
                                                     [dict(code="01001", id="acte")])):
            initial = s.importer(sources, {}, {})
            self.assertEqual(s.importer(sources, {}, initial), initial)
            self.assertEqual(lire.call_count, 1)
            sources["b"] = (s.scdl.MEGALIS, depot)
            ajout = s.importer(sources, {}, initial)
            self.assertEqual(lire.call_count, 2)
            self.assertEqual(len(ajout["pistes"]), 1)
            self.assertEqual(ajout["ressources"][1]["doublons"], 1)
            s.importer(sources, {"260000001": ("01001", "ccas")}, ajout)
            self.assertEqual(lire.call_count, 4)

    def test_jamais_de_contact_avec_un_hote_inconnu(self):
        with patch.object(s, "build_opener") as ouvrir:
            with self.assertRaises(ValueError):
                s.lire("https://exemple.fr/jeu.csv")
            ouvrir.assert_not_called()


if __name__ == "__main__":
    unittest.main()
