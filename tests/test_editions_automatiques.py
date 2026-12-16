import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from pathlib import Path
from unittest.mock import MagicMock, call, patch
from uuid import uuid4

from scripts import editions_automatiques as edition


class EditionsTest(unittest.TestCase):
    def setUp(self):
        temporaire = tempfile.TemporaryDirectory()
        self.addCleanup(temporaire.cleanup)
        racine = Path(temporaire.name)
        self.public = racine / "public"
        self.public.mkdir()
        self.dossier = racine / "depenses-validees"
        self.cle = uuid4().hex + uuid4().hex
        self.document = "https://archives.example/ccas/budget.pdf"
        self.fiche = dict(code="87116", year=2021, id="87116-2021-noel",
                          amount=None, amountKind="inconnu", tax=None,
                          sources=[{"url": self.document + "#page=11"}])
        self.depense = dict(code="87116", annee=2021, fiche=self.fiche["id"],
                            centimes=10001, taxe="TTC", source=self.document, page=11)
        self.campagnes = [self.fiche, dict(self.fiche, year=2022, id="87116-2022-noel")]
        self.site = []
        self.lot = []
        self.accuses = {}
        self.consultations = 0
        securite = patch.object(edition, "HTTPSConnection", side_effect=AssertionError("Réseau interdit"))
        securite.start()
        self.addCleanup(securite.stop)
        self.actif = self.enterContext(patch.object(edition.pages, "site_actif", return_value=edition.SITE))

    def proposer(self, **champs):
        ref = str(uuid4())
        self.lot.append({"ref": ref, "depense": {**self.depense, **champs}})
        return ref

    def requete(self, hote, chemin, *, cle=None, donnees=None):
        if hote in (edition.SITE, edition.pages.ANCIEN_SITE):
            self.assertIsNone(cle)
            self.assertIsNone(donnees)
            self.assertEqual(hote, self.actif.return_value)
            prefixe = "/" if hote == "colisnoelretraites.fr" else "/colis-de-noel-des-aines/"
            self.assertEqual(chemin, prefixe + "donnees/campagnes.json")
            self.consultations += 1
            return self.site
        self.assertEqual(hote, "colis-contributions.collectif-colis-aines.workers.dev")
        self.assertEqual(cle, self.cle)
        if donnees is None:
            self.assertEqual(chemin, "/api/edition?limite=20")
            return {"editions": self.lot}
        self.assertEqual(chemin, "/api/edition")
        self.assertEqual(set(donnees), {"ref", "statut"})
        self.assertNotIn(donnees["ref"], self.accuses)
        self.accuses[donnees["ref"]] = donnees["statut"]
        return donnees

    def preparer(self):
        catalogue = self.public / "campagnes.json"
        catalogue.write_text(json.dumps(self.campagnes), encoding="utf-8")
        with patch.object(edition, "_requete", side_effect=self.requete):
            return edition.preparer(self.cle, self.public, self.dossier)

    def test_sans_cle_et_erreur_sans_details(self):
        sortie = self.public / "sortie"
        env = {"GITHUB_OUTPUT": str(sortie)}
        console = io.StringIO()
        with patch.object(edition.sys, "argv", ["outil", "--preparer"]), \
                patch.object(edition.os, "environ", env), redirect_stdout(console), redirect_stderr(console), \
                patch.object(edition, "_requete", side_effect=ValueError("DONNEE_PRIVEE")) as envoi:
            self.assertEqual(edition.main(), 0)
            envoi.assert_not_called()
            self.assertEqual(sortie.read_text(encoding="utf-8"), "ajouts=0\nrelancer=false\n")
            env["CLE_EDITION"] = self.cle
            self.assertEqual(edition.main(), 1)
            self.assertNotIn("DONNEE_PRIVEE", console.getvalue())
            self.assertNotIn(self.cle, console.getvalue())

    def test_cycle_preparation_pr_publication(self):
        ref = self.proposer()
        self.assertEqual(self.preparer(), (1, False))
        fichiers = list(self.dossier.iterdir())
        self.assertEqual(fichiers, [self.dossier / (self.fiche["id"] + ".json")])
        self.assertEqual(json.loads(fichiers[0].read_text(encoding="utf-8")), self.depense)
        self.assertFalse(self.accuses)
        self.assertEqual(self.consultations, 0)
        self.site = deepcopy(self.campagnes)
        edition.depenses.integrer(self.campagnes, self.dossier, self.public)
        self.assertEqual(self.preparer(), (0, True))
        self.assertFalse(self.accuses)
        self.site = deepcopy(self.campagnes)
        self.assertEqual(self.preparer(), (0, False))
        self.assertEqual(self.accuses, {ref: "publie"})

    def empreinte(self):
        (self.public / "campagnes.json").write_text(json.dumps(self.campagnes), encoding="utf-8")
        with patch.object(edition, "_requete", side_effect=self.requete):
            nombre, _, empreinte = edition._preparer(self.cle, self.public, self.dossier)
        self.assertGreater(nombre, 0)
        self.assertRegex(empreinte, "^[a-f0-9]{64}$")
        return empreinte

    def confirmer(self, empreinte, depenses):
        ajouts = {d["fiche"]: edition._canonique(d) for d in depenses}
        with patch.object(edition, "_ajouts_git", return_value=ajouts), \
                patch.object(edition, "_requete", side_effect=self.requete) as lire:
            edition.confirmer(self.cle, empreinte, "a" * 40, "b" * 40)
            lire.assert_called_once_with(edition.SERVICE, "/api/edition?limite=20", cle=self.cle)

    def test_suppression_apres_ouverture_pr_bloque_tout_le_lot(self):
        self.proposer()
        self.proposer()
        self.proposer(annee=2022, fiche=self.campagnes[1]["id"])
        empreinte = self.empreinte()
        depenses = [deepcopy(self.depense), deepcopy(self.lot[2]["depense"])]
        self.lot.reverse()
        self.confirmer(empreinte, depenses)
        self.lot.pop()  # Même une seconde référence de la même dépense est requise.
        with self.assertRaises(ValueError):
            self.confirmer(empreinte, depenses)
        self.proposer()  # La même preuve, sous une autre référence, ne suffit pas.
        with self.assertRaises(ValueError):
            self.confirmer(empreinte, depenses)
        self.lot.clear()
        with self.assertRaises(ValueError):
            self.confirmer(empreinte, depenses)
        self.assertFalse(self.accuses)

    def test_refus_concurrence_mutation_et_ajout_hors_lot(self):
        ref = self.proposer()
        empreinte = self.empreinte()
        self.proposer(annee=2022, fiche=self.campagnes[1]["id"])
        self.confirmer(empreinte, [self.depense])  # Nouvelle demande indépendante.
        with self.assertRaises(ValueError):
            self.confirmer(empreinte, [self.depense, self.lot[1]["depense"]])
        for ecart in ({"centimes": 20000}, {"centimes": 10001.0}, {"page": 12}, {"taxe": None},
                      {"annee": 2022}, {"code": "87117"}, {"source": self.document + "#page=11"},
                      {"fiche": "autre"}, {"observations": "privé"}):
            self.lot[0] = dict(ref=ref, depense={**self.depense, **ecart})
            with self.subTest(ecart=ecart), self.assertRaises(ValueError):
                self.confirmer(empreinte, [self.depense])
        self.lot[0] = dict(ref=ref, depense=self.depense)
        self.proposer(centimes=99999)
        with self.assertRaises(ValueError):
            self.confirmer(empreinte, [self.depense])
        self.assertFalse(self.accuses)

    def test_cli_arbre_git_sans_commit_et_sans_reference_dans_les_sorties(self):
        racine = self.public.parent
        self.dossier = racine / "data" / "depenses-validees"
        self.dossier.parent.mkdir()
        def git(*args):
            return subprocess.check_output(["git", *args], cwd=racine, stderr=subprocess.PIPE).decode().strip()

        git("init", "--quiet", "--object-format=sha1")
        base = git("write-tree")
        ref = self.proposer()
        (self.public / "campagnes.json").write_text(json.dumps(self.campagnes), encoding="utf-8")
        sortie = racine / "sortie"
        env = {"GITHUB_OUTPUT": str(sortie), "CLE_EDITION": self.cle, "GITHUB_SHA": base}
        console = io.StringIO()
        with patch.multiple(edition.depenses, ROOT=racine, PUBLIC=self.public, DOSSIER=self.dossier), \
                patch.object(edition, "_requete", side_effect=self.requete), \
                patch.dict(edition.os.environ, env), redirect_stdout(console), redirect_stderr(console):
            with patch.object(edition.sys, "argv", ["outil", "--preparer"]):
                self.assertEqual(edition.main(), 0)
            git("add", "data")
            arbre = git("write-tree")
            champs = dict(l.split("=", 1) for l in sortie.read_text().splitlines())
            edition.os.environ.update(EMPREINTE_LOT=champs["empreinte"], ARBRE_VERIFIE=arbre)
            with patch.object(edition.sys, "argv", ["outil", "--confirmer"]):
                self.assertEqual(edition.main(), 0)
                fichier = next(self.dossier.glob("*.json"))
                fichier.write_text(json.dumps(dict(self.depense, centimes=10002)))
                git("add", "data")
                edition.os.environ["ARBRE_VERIFIE"] = git("write-tree")
                self.assertEqual(edition.main(), 1)
                edition.os.environ["ARBRE_VERIFIE"] = arbre
                self.lot.clear()
                self.assertEqual(edition.main(), 1)
                del edition.os.environ["CLE_EDITION"]
                self.assertEqual(edition.main(), 1)
        for secret in (self.cle, ref, self.document):
            self.assertNotIn(secret, sortie.read_text() + console.getvalue())

    def test_controle_immediat_de_chaque_envoi_public(self):
        workflow = (edition.depenses.ROOT / ".github/workflows/editions.yml").read_text(encoding="utf-8")
        lignes = [ligne.strip() for ligne in workflow.splitlines()]
        for action in (" push origin ", "gh api --method POST ", "gh api --method PUT "):
            indice, = [i for i, ligne in enumerate(lignes) if action in ligne]
            self.assertEqual(lignes[indice - 1], "confirmer_lot")

    def test_verifier_chaque_champ_du_site(self):
        self.proposer()
        self.fiche.update(amount=100.01, amountKind="depense", tax="TTC")
        for ecart in [dict(year=2020), dict(code="87117"), dict(id="autre"),
                      dict(amount=100.011), dict(amountKind="commande"), dict(tax=None),
                      dict(sources=[{"url": self.document + "#page=12"}]), dict(sources=[])]:
            self.site = [{**self.fiche, **ecart}]
            with self.subTest(ecart=ecart):
                self.assertEqual(self.preparer(), (0, True))
                self.assertFalse(self.accuses)
        self.site = [self.fiche, self.fiche]
        self.assertEqual(self.preparer(), (0, True))
        self.assertFalse(self.accuses)
        self.assertFalse(self.dossier.exists())

    def test_ancien_site_seulement_avant_la_bascule(self):
        self.actif.return_value = "retraites.github.io"
        ref = self.proposer()
        self.fiche.update(amount=100.01, amountKind="depense", tax="TTC")
        self.site = [self.fiche]
        self.assertEqual(self.preparer(), (0,False))
        self.assertEqual(self.accuses, {ref:"publie"})
        self.actif.assert_called_once_with()

    @patch.object(edition, "HTTPSConnection")
    def test_seule_la_bascule_exacte_du_catalogue_est_admise_sans_cle(self, ouvrir):
        ancien, chemin = "retraites.github.io", "/colis-de-noel-des-aines/donnees/campagnes.json"
        cible = "https://colisnoelretraites.fr/donnees/campagnes.json"
        for statut in (200, 302, 404):
            ouvrir.reset_mock()
            a, b = MagicMock(), MagicMock()
            ouvrir.side_effect = [a,b]
            premiere = a.getresponse.return_value.__enter__.return_value
            premiere.status = 301
            premiere.getheader.return_value = cible
            seconde = b.getresponse.return_value.__enter__.return_value
            seconde.status = statut
            seconde.getheader.return_value = cible
            seconde.read.return_value = b"[]"
            if statut == 200:
                self.assertEqual(edition._requete(ancien, chemin), [])
            else:
                with self.assertRaises(ValueError):
                    edition._requete(ancien, chemin)
            self.assertEqual(ouvrir.call_args_list, [call(ancien,timeout=30),call("colisnoelretraites.fr",timeout=30)])
            self.assertEqual(b.request.call_args.args, ("GET","/donnees/campagnes.json"))
            for c in (a,b):
                self.assertNotIn("Authorization", c.request.call_args.kwargs["headers"])
                c.close.assert_called_once()
        for url in (cible + "?cle=1", cible.replace("https:", "http:"), cible.replace(".fr/", ".fr.tiers.fr/"),
                    cible.replace("campagnes", "autre")):
            a = MagicMock()
            ouvrir.side_effect = [a]
            reponse = a.getresponse.return_value.__enter__.return_value
            reponse.status = 302
            reponse.getheader.return_value = url
            with self.assertRaises(ValueError):
                edition._requete(ancien, chemin)
        ouvrir.reset_mock()
        for hote, fichier in ((ancien,edition.CATALOGUE), (edition.SITE, chemin), ("tiers.fr", edition.CATALOGUE)):
            with self.assertRaises(ValueError):
                edition._requete(hote, fichier)
        with self.assertRaises(ValueError):
            edition._requete(ancien, chemin, cle=self.cle)
        ouvrir.assert_not_called()

    def test_conflits_et_ajout_independant(self):
        a = self.proposer()
        b = self.proposer(centimes=24990)
        c = self.proposer(annee=2022, fiche=self.campagnes[1]["id"])
        self.assertEqual(self.preparer(), (1, False))
        self.assertEqual(self.accuses, {a: "conflit", b: "conflit"})
        self.assertNotIn(c, self.accuses)
        self.assertEqual([p.name for p in self.dossier.iterdir()], ["87116-2022-noel.json"])

    def test_references_distinctes_meme_depense(self):
        a, b = self.proposer(), self.proposer()
        self.assertEqual(self.preparer(), (1, False))
        edition.depenses.integrer(self.campagnes, self.dossier, self.public)
        self.site = self.campagnes
        self.assertEqual(self.preparer(), (0, False))
        self.assertEqual(self.consultations, 1)
        self.assertEqual(self.accuses, {a: "publie", b: "publie"})

    def test_montant_connu_different_ou_invalide(self):
        self.fiche.update(amount=38, amountKind="commande")
        self.proposer()
        for ecart in [dict(page=151), dict(centimes=80), dict(centimes=50_000_001),
                      dict(centimes=True), dict(annee=2022.0), dict(observations="privé"),
                      dict(taxe="brut"), dict(source=self.document + "#page=11"),
                      dict(source="https://autre.example/budget.pdf")]:
            self.proposer(**{"annee": 2022, "fiche": self.campagnes[1]["id"], **ecart})
        self.assertEqual(self.preparer(), (0, False))
        self.assertEqual(self.accuses, {item["ref"]: "conflit" for item in self.lot})
        self.assertFalse(self.dossier.exists())

    def test_lot_ambigu_arret_avant_ecriture(self):
        self.proposer()
        self.lot.append(self.lot[0])
        with self.assertRaises(ValueError):
            self.preparer()
        self.lot[1] = {"ref": "invalide", "depense": self.depense}
        with self.assertRaises(ValueError):
            self.preparer()
        self.assertFalse(self.accuses)
        self.assertFalse(self.dossier.exists())

    def test_echec_ecriture_ne_laisse_pas_de_lot_partiel(self):
        self.proposer()
        self.proposer(annee=2022, fiche=self.campagnes[1]["id"])
        lier = edition.os.link

        def simuler(source, cible):
            if list(self.dossier.glob("*.json")):
                raise FileExistsError
            lier(source, cible)

        with patch.object(edition.os, "link", side_effect=simuler), self.assertRaises(FileExistsError):
            self.preparer()
        self.assertFalse(list(self.dossier.iterdir()))
        self.assertFalse(self.accuses)

    def test_requete_redirection_et_separation_des_cles(self):
        with patch.object(edition, "HTTPSConnection") as ouvrir:
            connexion = ouvrir.return_value
            reponse = connexion.getresponse.return_value.__enter__.return_value
            reponse.status = 302
            with self.assertRaises(ValueError):
                edition._requete(edition.SERVICE, "/api/edition?limite=20", cle=self.cle)
            ouvrir.assert_called_once_with(edition.SERVICE, timeout=30)
            self.assertEqual(connexion.request.call_count, 1)
            self.assertEqual(connexion.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + self.cle)
            reponse.read.assert_not_called()
            connexion.close.assert_called_once()
            with self.assertRaises(ValueError):
                edition._requete(edition.SITE, edition.CATALOGUE, cle=self.cle)
            reponse.status = 200
            reponse.read.return_value = b"[]"
            self.assertEqual(edition._requete(edition.SITE, edition.CATALOGUE), [])
            self.assertNotIn("Authorization", connexion.request.call_args.kwargs["headers"])


if __name__ == "__main__":
    unittest.main()
