import io
import json
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

from scripts import depenses_validees as depenses


class DepensesTest(unittest.TestCase):
    """Catalogue fictif, sans requêtes ni écriture dans les données du dépôt."""

    def setUp(self):
        temporaire = tempfile.TemporaryDirectory()
        self.addCleanup(temporaire.cleanup)
        self.racine = Path(temporaire.name)
        self.public = self.racine / "public" / "donnees"
        self.dossier = self.racine / "data" / "depenses-validees"
        self.dossier.parent.mkdir()
        sites = self.public / "sites-mairies"
        sites.mkdir(parents=True)
        (sites / "87.json").write_text(json.dumps({
            "87116": ["https://ville.example/fr", "https://annuaire.example/ville"],
            "87002": ["https://partage.example/a", ""],
        }), encoding="utf-8")
        (sites / "01.json").write_text(json.dumps({
            "01001": ["https://partage.example/b", ""],
            "01002": ["https://lannuaire.service-public.gouv.fr/commune", ""],
        }), encoding="utf-8")
        self.source = "https://archives.example/documents/57"
        self.pdf = "https://ville.example/wp-content/uploads/2022/03/Deliberation-CCAS-2021.pdf"
        self.campagne = dict(id="87116-2021-noel", code="87116", year=2021, unit=20,
                             q=50, approx=True, amount=None, amountKind="inconnu", tax=None,
                             sources=[dict(url=self.source + "#page=11", title="Bulletin")],
                             observations=[dict(label="Volume", value="Environ 50", sourceIndex=0)])
        self.campagnes = [self.campagne, dict(deepcopy(self.campagne), id="87116-2020-noel", year=2020,
                           sources=[dict(url="https://archives.example/documents/22#page=7")])]
        (self.public / "campagnes.json").write_text(json.dumps(self.campagnes), encoding="utf-8")
        self.objet = dict(code="87116", annee=2021, fiche=self.campagne["id"], centimes=123456,
                          taxe="TTC", source=self.source, page=11)

    def ecrire(self, **champs):
        return depenses.enregistrer({**self.objet, **champs}, self.campagnes, self.public,
                                    self.dossier, appliquer=True)

    def test_cli_simulation_et_ecriture_exclusive(self):
        # La copie du seul programme utilise le catalogue d'essai comme racine.
        script = self.racine / "scripts" / "depenses_validees.py"
        script.parent.mkdir()
        script.write_bytes(Path(depenses.__file__).read_bytes())

        def appel(objet, *options):
            return subprocess.run([sys.executable, "-B", str(script), *options],
                                  input=json.dumps(objet).encode(), capture_output=True)

        self.assertEqual(appel(self.objet).returncode, 0)
        self.assertFalse(self.dossier.exists())
        refus = appel(dict(self.objet, note="TEXTE_NON_PUBLIC"), "--appliquer")
        self.assertNotEqual(refus.returncode, 0)
        self.assertNotIn(b"TEXTE_NON_PUBLIC", refus.stdout + refus.stderr)
        self.assertFalse(self.dossier.exists())
        self.assertEqual(appel(self.objet, "--appliquer").returncode, 0)
        self.assertNotEqual(appel(dict(self.objet, centimes=7), "--appliquer").returncode, 0)
        chemin = self.dossier / (self.objet["fiche"] + ".json")
        self.assertEqual(json.loads(chemin.read_text(encoding="utf-8")), self.objet)
        self.assertEqual(depenses.lire_catalogue(self.public), self.campagnes)

    def test_json_strict(self):
        for texte in [b'{"code":1,"code":2}', b'{}{}', b'\xff', b' ' * 8193 + b'{}']:
            with self.assertRaises(depenses.Refus):
                depenses.lire_json(io.BytesIO(texte))
        invalides = [[], None, {k: v for k, v in self.objet.items() if k != "taxe"},
                     dict(self.objet, titre="non autorisé")]
        for champ, valeurs in {
            "centimes": [0, -1, 1.5, True, "100", 10 ** 20],
            "page": [0, False, None, "11", 100000], "taxe": ["", "TTC ", "ttc", 1],
            "code": ["87002", 87116], "annee": [2020, "2021", 2021.0, False],
            "fiche": ["../autre", "absente", None, "87116-2020-noel"],
            "source": [None, self.source + "#page=12", self.source + "#page=0"],
        }.items():
            invalides.extend(dict(self.objet, **{champ: v}) for v in valeurs)
        for obj in invalides:
            with self.subTest(obj=obj), self.assertRaises(depenses.Refus):
                depenses.valider(obj, self.campagnes, self.public)

    def test_ambiguite_montant_ou_perimetre_connu(self):
        self.assertEqual(depenses.candidats("87116", 2021, self.campagnes), [self.campagne])
        with self.assertRaises(depenses.Refus):
            depenses.valider(self.objet, self.campagnes * 2, self.public)
        for conflit in [dict(amount=0), dict(amount=10), dict(amountKind="budget"), dict(tax="HT"),
                        dict(note="Bilan regroupant plusieurs saisons."),
                        dict(observations=[dict(label="Colis de décembre")])]:
            with self.subTest(conflit=conflit), self.assertRaises(depenses.Refus):
                depenses.valider(self.objet, [dict(self.campagne, **conflit)], self.public)

    def test_reference_deja_publiee(self):
        original = deepcopy(self.campagnes)
        self.ecrire(source=self.source + "#page=11", taxe=None)
        self.assertEqual(depenses.integrer(self.campagnes, self.dossier, self.public), 1)
        attendu = original[0]
        attendu.update(amount=1234.56, amountKind="depense")
        attendu["observations"].append(dict(label="Justificatif de la dépense",
                                            value="Colis de Noël 2021, page 11.", sourceIndex=0))
        self.assertEqual(self.campagnes, original)
        with self.assertRaises(depenses.Refus):
            depenses.integrer(self.campagnes, self.dossier, self.public)

    def test_nouvelle_page_et_pdf_municipal(self):
        for lien in [self.pdf, self.source, "https://archives.example/documents/22"]:
            with self.subTest(lien=lien):
                campagnes = deepcopy(self.campagnes)
                dossier = self.racine / lien.split("/")[-1]
                depenses.enregistrer(dict(self.objet, page=1, source=lien, taxe="HT", centimes=1),
                                     campagnes, self.public, dossier, appliquer=True)
                depenses.integrer(campagnes, dossier, self.public)
                piece = dict(url=lien + "#page=1", title="Dépense des colis de Noël · 2021",
                             publisher=None, date=None, locator="Page 1, dépense constatée.")
                self.assertEqual(campagnes[0], dict(self.campagne, amount=0.01, amountKind="depense",
                                 tax="HT", sources=self.campagne["sources"] + [piece]))
                self.assertEqual(campagnes[1], self.campagnes[1])

    def test_domaine_et_chemin_fermes(self):
        for url in [
            "http://ville.example/budget.pdf", "https://ville.example.autre.example/budget.pdf",
            "https://annuaire.example/budget.pdf", "https://autre.ville.example/budget.pdf",
            "https://nom@ville.example/budget.pdf", "https://ville.example:443/budget.pdf",
            "https://ville.example/../budget.pdf", "https://ville.example/%2e%2e/budget.pdf",
            "https://ville.example/nom-prive/facture-2021.pdf", "https://ville.example/2021.pdf",
            "https://ville.example/budget-123456.pdf", "https://ville.example/budget-2021.pdf.html",
            "https://ville.example/budget-06-00-00-00-00.pdf",
            "https://archives.example/documents/58", self.pdf + "?q=1", self.pdf + "#autre",
            self.pdf + "\n", self.pdf + "#page=1&champ=2",
        ]:
            with self.subTest(url=url), self.assertRaises(depenses.Refus):
                depenses.valider_source(url, "87116", self.campagnes, self.public)
        for code, lien in [("87002", self.source), ("87002", "https://partage.example/budget.pdf"),
                           ("01002", "https://lannuaire.service-public.gouv.fr/budget.pdf")]:
            with self.assertRaises(depenses.Refus):
                depenses.valider_source(lien, code, self.campagnes, self.public)

    def test_tous_les_ajouts_sont_revalides_avant_integration(self):
        avant = deepcopy(self.campagnes)
        self.ecrire()
        chemin = self.dossier / "zz.json"
        chemin.write_text(json.dumps(self.objet), encoding="utf-8")
        with self.assertRaises(depenses.Refus):
            depenses.integrer(self.campagnes, self.dossier, self.public)
        self.assertEqual(self.campagnes, avant)
        chemin.unlink()
        self.campagne["amount"] = 7
        with self.assertRaises(depenses.Refus):
            depenses.integrer(self.campagnes, self.dossier, self.public)
        self.assertEqual(self.campagne["amount"], 7)


if __name__ == "__main__":
    unittest.main()
