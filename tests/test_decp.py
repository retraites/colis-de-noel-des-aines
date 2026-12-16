import hashlib
import json
import unittest
from urllib.parse import parse_qs, urlsplit

from scripts.marches import decp


class DepouillementTest(unittest.TestCase):
    def setUp(self):
        self.t = dict(acheteur_id="21930014200011", id="2026a_b", objet="Lot 1 : Colis classiques",
                      datenotification="2026-08-13", datepublicationdonnees="2026-08-17",
                      montant=16000, dureemois=4, techniques="Accord-cadre", codecpv="15897300-5",
                      titulaire_id_1="32784360300017")
        self.v = dict(acheteur=self.t["acheteur_id"], numero=self.t["id"], publication="2026-08-17",
                      notification="2026-08-13", sha256=hashlib.sha256(json.dumps(
                          self.t, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest())

    def test_identite_et_empreinte(self):
        preuve = dict(total_count=1, results=[self.t])
        self.assertEqual(decp.verifier(self.v, [self.t], preuve), self.t)
        for changements in [{"montant": 18000}, {"dureemois": 8}, {"id": "2026b"},
                            {"datepublicationdonnees": "2026-12-17"}]:
            nouvelle = dict(self.t, **changements)
            with self.assertRaises(ValueError):
                decp.verifier(self.v, [nouvelle], dict(total_count=1, results=[nouvelle]))
        with self.assertRaises(ValueError):
            decp.verifier(self.v, [self.t, self.t], preuve)
        with self.assertRaises(ValueError):
            decp.verifier(self.v, [self.t], dict(total_count=0, results=[]))

    def test_accord_cadre_et_lots(self):
        regles = decp.lire(decp.Path(decp.__file__).with_name("decp_lecture.json"))
        urls = decp.adresses(regles)
        ids = set()
        for i in [111, 13]:
            entree = regles[str(i)]
            url = urls[f"preuve-{i}.json"]
            query = parse_qs(urlsplit(url).query)
            self.assertIn("datenotification=date'2026-08-13'", query["where"][0])
            self.assertIn(entree["numero"], query["where"][0])
            t = dict(self.t, id=entree["numero"])
            fiche = decp.ajouter(i, t, "93014", decp.source(t, url),
                                 {"93014": ("Clichy-sous-Bois", "93")}, {"93": ["", "Île-de-France"]},
                                 [dict(acheteur_id=t["acheteur_id"], acheteur_commune_code="93014",
                                       titulaire_id=t["titulaire_id_1"], titulaire_nom="Exemple")])
            ids.add(fiche["id"])
            self.assertEqual(fiche["period"], "4 mois")
            self.assertEqual(fiche["amount"], 16000)
            self.assertIn("accord-cadre", fiche["amountKind"])
            self.assertIsNone(fiche["q"])
            self.assertIsNone(fiche["unit"])
            self.assertIn("26-39278", fiche["sources"][1]["url"])
        self.assertEqual(len(ids), 2)

    def test_correction_sans_modifier_le_montant(self):
        fiche = dict(id="decp-21930014200011exemple", date=self.t["datenotification"],
                     amount=16000, note="Description", sources=[])
        piece = decp.source(self.t, "https://exemple.fr")
        resultat = decp.corriger(100, self.t, fiche, piece, [])
        self.assertEqual(resultat, dict(fiche, sources=[piece]))
        self.assertEqual(decp.corriger(100, self.t, resultat, piece, []), resultat)
        for changement in [dict(montant=20000), dict(acheteur_id="21930014200012"),
                           dict(datenotification="2026-10-12")]:
            with self.assertRaises(ValueError):
                decp.corriger(100, dict(self.t, **changement), fiche, piece, [])


if __name__ == "__main__":
    unittest.main()
