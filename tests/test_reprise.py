"""Reprise des pistes d'un relevé non intégré. Aucun accès réseau."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/collecte"))
import passage as p
import reprise as r

JOUR = "2026-12-20"
PRESSE = dict(intitule="Colis des aînés", editeur="Journal", anneeIndex=2025, codePropose="01001",
              communeProposee="L'Abergement-Clémenciat", datePublication="2025-12-20", titreEditeur="Journal",
              archive="a")


def piste_mairie(url, **champs):
    return {"url": url, "titre": "Colis de Noël des aînés", "date": "2025-12-15", "annee": 2025,
            "signalExtrait": False, **champs}


def visite(code, etat="parcouru", date=JOUR, pistes=(), **champs):
    return {"code": code, "site": f"https://mairie-{code}.fr", "date": date, "examines": len(pistes),
            "etat": etat, "pistes": list(pistes), **champs}


class Reprise(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dossier = Path(t.name)
        self.racine = self.dossier / "registre"

    def releve(self, racine, nom, valeur):
        chemin = racine / r.COLLECTE / (nom + ".json")
        chemin.parent.mkdir(parents=True, exist_ok=True)
        chemin.write_text(json.dumps(valeur, ensure_ascii=False), encoding="utf-8")
        return chemin

    def lire(self, nom):
        return r.lire(self.racine / r.COLLECTE / (nom + ".json"))

    def test_pistes_ajoutees_sans_doublon_ni_retrait(self):
        connue = dict(PRESSE, url="https://journal.fr/colis")
        self.releve(self.racine, "presse", {"date": JOUR, "fonds": [], "archives": [], "pistes": [connue]})
        lot = self.dossier / "lot"
        self.releve(lot, "presse", {"date": "2026-12-19", "fonds": ["ancien"], "pistes": [
            dict(PRESSE, url="https://journal.fr/colis?utm_source=lettre", intitule="Variante"),
            dict(PRESSE, url="https://journal.fr/paniers"),
            dict(PRESSE, url="http://127.0.0.1/interne"),
            {"url": "https://journal.fr/incomplet"},
        ]})
        ecartees = {}
        self.assertEqual(r.reprendre(self.racine, [lot], ecartees), {"presse": 1})
        # L'adresse interne et la piste incomplète sont comptées, jamais ajoutées.
        self.assertEqual(ecartees, {"presse": 2})
        presse = self.lire("presse")
        # Le relevé du moment garde ses champs, ses pistes et son ordre. Seule la piste inconnue s'ajoute.
        self.assertEqual(presse["fonds"], [])
        self.assertEqual(presse["date"], JOUR)
        self.assertEqual([x["url"] for x in presse["pistes"]], ["https://journal.fr/colis", "https://journal.fr/paniers"])
        texte = (self.racine / r.COLLECTE / "presse.json").read_text(encoding="utf-8")
        self.assertTrue(texte.endswith("}\n") and ", " not in texte and "aînés" in texte)

    def test_visite_la_plus_recente_garde_son_etat(self):
        anciennes = [piste_mairie("https://mairie-01001.fr/colis"), piste_mairie("https://mairie-01001.fr/paniers")]
        self.releve(self.racine, "mairies", [
            visite("01001", etat="indisponible"),
            visite("01002", date="2026-12-01", pistes=[piste_mairie("https://mairie-01002.fr/a")]),
            visite("01003", pistes=[piste_mairie("https://mairie-01003.fr/a")]),
        ])
        lot = self.dossier / "lot"
        self.releve(lot, "mairies", [
            visite("01001", pistes=anciennes),
            visite("01002", date="2026-12-19", pistes=[piste_mairie("https://mairie-01002.fr/b")]),
            visite("01003", etat="indisponible", date="2026-12-21"),
            visite("01004", pistes=[piste_mairie("https://mairie-01004.fr/a")]),
            {"code": "01005", "pistes": [piste_mairie("https://mairie-01005.fr/a")]},
        ])
        ecartees = {}
        self.assertEqual(r.reprendre(self.racine, [lot], ecartees), {"mairies": 4})
        # La visite sans site ni état n'est pas reprise : sa piste est comptée.
        self.assertEqual(ecartees, {"mairies": 1})
        visites = {v["code"]: v for v in self.lire("mairies")}
        self.assertEqual(list(visites), ["01001", "01002", "01003", "01004"])
        # Le site lu par le passage non intégré, injoignable au passage suivant, garde ses pistes
        # et sa nouvelle tentative.
        self.assertEqual(visites["01001"]["etat"], "parcouru")
        self.assertEqual(len(visites["01001"]["pistes"]), 2)
        self.assertEqual(visites["01001"]["derniereErreur"], "indisponible")
        # Une lecture non intégrée plus récente devient la dernière visite connue.
        self.assertEqual(visites["01002"]["date"], "2026-12-19")
        self.assertEqual(len(visites["01002"]["pistes"]), 2)
        # Une ancienne visite sans piste nouvelle ne change rien.
        self.assertEqual(visites["01003"], visite("01003", pistes=[piste_mairie("https://mairie-01003.fr/a")]))
        self.assertIn("01004", visites)

    def test_reprise_idempotente_et_lots_ordonnes(self):
        self.releve(self.racine, "videos", {"date": JOUR, "pistes": []})
        lots = self.dossier / "lots"
        for numero, url in ((9, "https://video.fr/1"), (10, "https://video.fr/2")):
            self.releve(lots / str(numero), "videos", {"pistes": [
                {"url": url, "titre": f"Colis {numero}", "editeur": "Chaîne", "date": "2025-12-20", "id": url}]})
        self.assertEqual([d.name for d in r.lots([lots])], ["9", "10"])
        self.assertEqual(r.reprendre(self.racine, [lots]), {"videos": 2})
        avant = (self.racine / r.COLLECTE / "videos.json").read_bytes()
        self.assertEqual(r.reprendre(self.racine, [lots]), {})
        self.assertEqual((self.racine / r.COLLECTE / "videos.json").read_bytes(), avant)

    def test_releve_illisible_laisse_de_cote(self):
        self.releve(self.racine, "flux-presse", {"date": JOUR, "pistes": []})
        self.releve(self.racine, "veille-ouverte", {"date": JOUR, "journal": [], "pistes": []})
        lot = self.dossier / "lot"
        self.releve(lot, "flux-presse", ["format", "inconnu"])
        (lot / r.COLLECTE / "veille-ouverte.json").write_text("{", encoding="utf-8")
        self.releve(lot, "pages-archivees", {"pistes": [{"url": "https://mairie.fr/a", "code": "01001", "annee": 2019}]})
        avant = {nom: (self.racine / r.COLLECTE / (nom + ".json")).read_bytes() for nom in ("flux-presse", "veille-ouverte")}
        # Le relevé du moment n'a pas de copies archivées : rien n'est créé.
        self.assertEqual(r.reprendre(self.racine, [lot, self.dossier / "absent"]), {})
        for nom, contenu in avant.items():
            self.assertEqual((self.racine / r.COLLECTE / (nom + ".json")).read_bytes(), contenu)
        self.assertFalse((self.racine / r.COLLECTE / "pages-archivees.json").exists())

    def test_les_pistes_reprises_entrent_dans_la_file_documentaire(self):
        racine = self.dossier / "complet"
        p.preparer(ROOT, racine)
        (racine / "work").mkdir()
        lot = self.dossier / "lot"
        visites = r.lire(racine / r.COLLECTE / "mairies.json")
        code = next(v["code"] for v in visites if v["etat"] == "indisponible" and not v["pistes"])
        nouvelle = piste_mairie(f"https://mairie-{code}.fr/colis-des-aines-2025")
        self.releve(lot, "mairies", [visite(code, date="2000-01-01", pistes=[nouvelle])])
        self.assertEqual(r.reprendre(racine, [lot]), {"mairies": 1})
        bilan = p.passage(racine, JOUR, [], True)
        self.assertEqual(bilan["nouvelles_urls"], 1)
        file = {x["url"]: x for x in r.lire(racine / p.FILE)}
        self.assertEqual(file[nouvelle["url"]]["code"], code)
        self.assertEqual(file[nouvelle["url"]]["statut"], "a_lire")


if __name__ == "__main__":
    unittest.main()
