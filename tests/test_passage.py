"""Rejeu local et incidents simulés. Aucun accès réseau."""
from collections import deque
import datetime as dt
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/collecte"))
import passage as p
import reprise as reprise_releves
from mairies import composer_lot, fusionner_passage
from priorites import priorites


class RotationTest(unittest.TestCase):
    def test_equite(self):
        def lot(jour):
            groupes = {pr: [deque([(f"{pr}-{d}", "")]) for d in range(5)] for pr in (True, False)}
            return [code for code, _ in composer_lot(groupes, 3, jour)]
        date = dt.date(2026, 12, 12)
        self.assertNotEqual(lot(date)[0], lot(date + dt.timedelta(days=1))[0])
        self.assertEqual([x.startswith("True") for x in lot(date)], [True, True, False])

    def test_relecture_reussie_conserve_les_archives_et_actualise_les_liens(self):
        lien = "https://mairie.fr/article"
        avant = {"etat": "parcouru", "pistes": [{"url": lien}, {"url": lien + "/archives"}]}
        apres = {"etat": "parcouru", "pistes": [{"url": lien + "?utm_source=lettre", "titre": "Maj"}]}
        fusion = fusionner_passage(avant, apres)
        self.assertEqual(len(fusion["pistes"]), 2)
        self.assertEqual(fusion["pistes"][0]["titre"], "Maj")
        self.assertNotIn("derniereErreur", fusion)

    def test_creneaux(self):
        jour = dt.date(2026, 12, 12)
        remises = {(r["code"], r["year"]) for r in p.lire(ROOT / p.PUBLIC / "campagnes.json")
                   if r["stage"] == "distribue"}
        for heure in (2, 8, 14, 20):
            choix = priorites(jour, heure)
            self.assertTrue(choix)
            self.assertEqual(choix, priorites(jour, heure))
            for r in choix:
                if heure == 14:
                    self.assertTrue(r["url"].startswith(("http://", "https://")))
                else:
                    self.assertNotIn((r["code"], r["annee_cible"]), remises)
                    if heure in (2, 20):
                        self.assertEqual(r["departement"].startswith(("97", "98")), heure == 20)


class PassageTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        p.preparer(ROOT, self.root)
        (self.root / "work").mkdir()
        self.date = "2026-12-13"
        self.original = p.executer

    def simuler(self, dossier, script, arguments):
        if script == "indexer_recherches":
            return self.original(dossier, script, arguments)
        if script == "mairies":
            chemin = dossier / p.COLLECTE / "mairies.json"
            visites = p.lire(chemin)
            visites.append({"code": "45191", "date": self.date, "site": "https://mairie.example.fr",
                            "etat": "parcouru", "examines": 1, "pistes": [
                                {"url": "https://mairie.example.fr/nouvelle", "date": self.date,
                                 "titre": "Accueil > Colis des aînés distribués @ la mairie\u2069"}]})
            p.enregistrer(chemin, visites)
        else:
            raise subprocess.TimeoutExpired(script, 300)

    def test_rejeu_stable_et_decisions_preservees(self):
        p.passage(self.root, self.date, [], True)
        fichier = self.root / p.FILE
        edition = fichier.read_bytes()
        p.passage(self.root, self.date, [], True)
        self.assertEqual(fichier.read_bytes(), edition)
        lignes = {p.cle_url(r["url"]): r for r in p.lire(fichier)}
        for r in p.lire(ROOT / p.FILE):
            if r["statut"] in {"a_recouper", "ecarte"}:
                self.assertEqual(lignes[p.cle_url(r["url"])]["statut"], r["statut"])
            for doc in r["documents"]:
                if doc.startswith("/veille-seniors#"):
                    self.assertIn(doc, lignes[p.cle_url(r["url"])]["documents"])
        self.assertFalse((self.root / p.SUIVI).exists())

    def test_echec_isole_reprise_et_registre_inchange(self):
        registre = self.root / p.PUBLIC / "campagnes.json"
        avant = registre.read_bytes()
        with patch("passage.executer", side_effect=self.simuler) as appels:
            rapport = p.passage(self.root, self.date, ["mairies", "videos"])
            self.assertEqual(rapport["nouvelles_urls"], 1)
            # Un signe interdit par le relais public ne fait plus refuser toute la file.
            titres = {r["url"]: r["titre"] for r in p.lire(self.root / p.FILE)}
            self.assertEqual(titres["https://mairie.example.fr/nouvelle"], "Accueil Colis des aînés distribués la mairie")
            self.assertEqual(rapport["etat"], "partiel")
            self.assertEqual(rapport["canaux"]["videos"]["etat"], "echec")
            appels.reset_mock()
            reprise = p.passage(self.root, self.date, ["mairies", "videos"])
            self.assertEqual(reprise["etat"], "echec")
            self.assertEqual(list(reprise["canaux"]), ["videos"])
            self.assertEqual(appels.call_count, 1)
            self.assertEqual(p.passage(self.root, self.date, ["mairies"])["etat"], "deja_effectue")
        self.assertEqual(avant, registre.read_bytes())

    def test_passage_etendu_des_mairies_plusieurs_fois_par_jour(self):
        appels = []

        def simuler(dossier, script, arguments, delai=300):
            if script == "mairies":
                appels.append((arguments, delai))
                chemin = dossier / p.COLLECTE / "mairies.json"
                p.enregistrer(chemin, [*p.lire(chemin), {
                    "code": f"9999{len(appels)}", "date": self.date, "site": f"https://mairie-{len(appels)}.example.fr",
                    "etat": "parcouru", "examines": 0, "pistes": []}])
            else:
                self.original(dossier, script, arguments)
        with patch("passage.executer", side_effect=simuler):
            for _ in range(2):
                self.assertEqual(p.passage(self.root, self.date, ["mairies"], mairies=2700)["canaux"]["mairies"]["lectures"], 1)
            self.assertEqual(p.passage(self.root, self.date, ["mairies"])["etat"], "deja_effectue")
        self.assertEqual([(a[-1], delai) for a, delai in appels], [("2700", 3900)] * 2)

    def test_copies_archivees_a_chaque_passage(self):
        appels = []
        suites = [("visites", "01001"), ("echecs", "01002"), ("visites", "01002"), None]
        # Le relevé réel a déjà ses propres échecs.
        p.enregistrer(self.root / p.COLLECTE / "pages-archivees.json", dict(date="2026-12-01", visites={}, echecs={}, pistes=[]))

        def simuler(dossier, script, arguments, delai=300):
            if script != "pages_archivees":
                return self.original(dossier, script, arguments)
            chemin = dossier / p.COLLECTE / "pages-archivees.json"
            suite = suites[len(appels)]
            appels.append((arguments, delai))
            releve = p.lire(chemin)
            if suite:
                releve["echecs"] = {}
                releve[suite[0]].setdefault(self.date, []).append(suite[1])
            p.enregistrer(chemin, {**releve, "date": self.date})

        with patch("passage.executer", side_effect=simuler):
            bilans = [p.passage(self.root, self.date, ["copies"], copies=2700) for _ in suites]
        self.assertEqual([b["etat"] for b in bilans], ["ok", "echec", "ok", "ok"])
        self.assertEqual([b["canaux"]["copies"]["lectures"] for b in bilans], [1, 0, 1, 0])
        self.assertEqual(appels, [(["--limite", "25000", "--duree", "2700", "--date", self.date], 3900)] * 4)
        self.assertIn("01002", p.lire(self.root / p.COLLECTE / "pages-archivees.json")["visites"][self.date])
        # La copie de travail emporte aussi la lecture des bulletins.
        subprocess.run([sys.executable, "-B", "-c", "import pages_archivees"], cwd=self.root / p.SCRIPTS, check=True)

    def test_archive_interrogee_pendant_la_visite_des_mairies(self):
        ensemble, ordre = threading.Barrier(2, timeout=30), []

        def simuler(dossier, script, arguments, delai=300):
            if script == "indexer_recherches":
                return self.original(dossier, script, arguments)
            if script in ("mairies", "pages_archivees"):
                ensemble.wait()
            ordre.append(script)

        with patch("passage.executer", side_effect=simuler):
            bilan = p.passage(self.root, self.date, ["mairies", "flux", "copies"], mairies=2700, copies=5400)
        self.assertEqual({nom: r["etat"] for nom, r in bilan["canaux"].items()}, dict.fromkeys(["mairies", "flux", "copies"], "a_jour"))
        # Les autres familles gardent leur ordre.
        self.assertLess(ordre.index("mairies"), ordre.index("presse"))

    def test_automatisation_sans_identifiant_pendant_la_lecture(self):
        flux = (ROOT / ".github/workflows/collecte.yml").read_text(encoding="utf-8")
        entete, corps = flux.split("\njobs:\n")
        jobs = dict(re.findall(r"(?ms)^  ([a-z]+):\n(.*?)(?=^  [a-z]+:\n|\Z)", corps))
        self.assertEqual(list(jobs), ["reprendre", "relever", "integrer"])
        reprise, lecture, integration = jobs["reprendre"], jobs["relever"], jobs["integrer"]
        for job in (reprise, lecture):
            self.assertIn("retraites/colis-de-noel-des-aines", job)
            self.assertIn("EDITION_AUTOMATIQUE", job)
        for mot in ("secrets.", "github.token", "GH_TOKEN", "contents: write"):
            self.assertNotIn(mot, entete + lecture)
        # La reprise des relevés non intégrés lit seulement les passages précédents.
        self.assertIn("permissions:\n      actions: read\n    outputs:", reprise)
        for mot in ("secrets.", "contents: write", "checkout", "passage.py", "git "):
            self.assertNotIn(mot, reprise)
        self.assertIn("continue-on-error: true", reprise)
        self.assertIn("needs: reprendre", lecture)
        self.assertIn("!cancelled()", lecture)
        self.assertLess(lecture.index("scripts/collecte/reprise.py"), lecture.index("scripts/collecte/passage.py"))
        self.assertEqual(lecture.count("continue-on-error: true"), 2)
        self.assertIn("needs.relever.result == 'success'", integration)
        # Un relevé non intégré reste disponible un mois.
        self.assertIn("name: releves\n", lecture)
        self.assertEqual(re.findall(r"retention-days: (\d+)", lecture), ["30"])
        # Un passage qui a attendu part du registre du moment, pas de celui de sa demande.
        self.assertEqual(flux.count("ref: main"), 2)
        self.assertNotIn("GITHUB_SHA", flux)
        self.assertLess(lecture.index("poppler-utils"), lecture.index("scripts/collecte/passage.py"))
        etapes = ["group: lots-depenses", 'git diff --quiet "$DEPART" HEAD -- $RELEVES', "--hors-ligne",
                  "unittest discover", "node --test", "npm test", "[skip ci]", "push origin", "--etat-pr",
                  "merge_method=squash", "gh workflow run pages.yml --ref main"]
        positions = [integration.index(e) for e in etapes]
        self.assertEqual(positions, sorted(positions))
        # Chaque relevé écrit par un canal automatisé est repris, rien de plus.
        canaux = {m.split()[0] for m in lecture.split("--canal ")[1:]}
        relus = {Path(c).stem for c in integration.split("RELEVES: ")[1].splitlines()[0].split()}
        self.assertEqual(relus, {p.CANAUX[c][0] for c in canaux})
        self.assertEqual(relus, {reprise_releves.MAIRIES, *reprise_releves.AUTRES})

    def test_erreur_signalee_par_un_collecteur_sans_exception(self):
        chemin = self.root / p.COLLECTE / "mairies.json"
        avant = chemin.read_bytes()

        def erreur(dossier, *args):
            f = dossier / p.COLLECTE / "mairies.json"
            appels = p.lire(f)
            appels.append({"code": "99999", "date": self.date, "etat": "indisponible", "pistes": []})
            p.enregistrer(f, appels)

        with patch("passage.executer", side_effect=erreur):
            rapport = p.passage(self.root, self.date, ["mairies"])
        self.assertEqual(rapport["etat"], "echec")
        self.assertEqual(chemin.read_bytes(), avant)
        self.assertFalse((self.root / p.SUIVI).exists())

    def test_perte_de_piece_refusee(self):
        with self.assertRaises(ValueError):
            p.verifier([{"url": "https://mairie.fr/lien"}], [], {"statuts": {}})
        with self.assertRaises(ValueError):
            p.verifier([], [{"url": "https://mairie.fr/lien"}, {"url": "https://mairie.fr/lien?utm_source=x"}],
                       {"statuts": {"a_lire": 2}})
