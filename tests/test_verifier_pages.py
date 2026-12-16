"""Aucun appel extérieur dans ces tests de reprise."""
from datetime import datetime, timezone
from unittest import TestCase
from unittest.mock import patch

from scripts import verifier_pages as v


SHA = "a" * 40
HEURE = datetime(2026, 12, 16, 20, tzinfo=timezone.utc)
DATE = "2026-12-16T19:00:00Z"
CIBLE = {"sha": SHA, "commit": {"committer": {"date": DATE}}}
RUN = dict(event="push", head_branch="main", head_sha=SHA, head_repository={"full_name": v.DEPOT},
           display_title="Publication", status="completed", conclusion="success", updated_at=DATE)


class Coherence(TestCase):
    def setUp(self):
        for nom in ("api", "lire", "time.sleep", "subprocess.run"):
            self.__dict__["commande" if nom == "subprocess.run" else nom.split(".")[-1]] = self.enterContext(patch("scripts.verifier_pages." + nom))
        self.lire.return_value = False

    def historique(self, *runs, cible=CIBLE):
        self.api.side_effect = [CIBLE, {"workflow_runs": list(runs), "total_count": len(runs)}, cible]

    def test_correct_ou_propagation_lente(self):
        self.api.return_value = CIBLE
        self.lire.side_effect = [False, False, True]
        self.assertIn(SHA, v.verifier(SHA, HEURE))
        self.assertEqual(self.api.call_count, 1)
        self.commande.assert_not_called()

    def test_publication_manquante_ou_version_absente(self):
        for passages in [[], [RUN]]:
            self.historique(*passages)
            self.assertIn("demandée", v.verifier(SHA, HEURE))
            self.commande.assert_called_once_with(["gh","workflow","run","pages.yml","--repo",v.DEPOT,
                                              "--ref","main","-f","reprise_coherence=oui"],check=True,timeout=25)
            self.commande.reset_mock()

    def test_ne_pas_recouvrir_un_deploiement(self):
        for r in (dict(RUN,status="queued"), dict(RUN,updated_at="2026-12-16T19:55:00Z")):
            self.historique(r)
            v.verifier(SHA, HEURE)
        self.historique(RUN, cible={"sha": "c" * 40})
        v.verifier(SHA, HEURE)
        self.commande.assert_not_called()

    def test_pas_de_boucle_ni_de_contournement_des_tests(self):
        for r in (dict(RUN,display_title=v.REPRISE+SHA,event="workflow_dispatch"), dict(RUN,conclusion="failure")):
            self.historique(r)
            with self.assertRaises(RuntimeError):
                v.verifier(SHA, HEURE)
        self.commande.assert_not_called()

    def test_erreur_reseau_ou_revision_invalide(self):
        with self.assertRaises(ValueError):
            v.verifier("main", HEURE)
        self.api.return_value = CIBLE
        self.lire.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            v.verifier(SHA, HEURE)
        self.commande.assert_not_called()


class Site(TestCase):
    @patch.object(v, "HTTPSConnection")
    def test_reponse_sans_redirection(self, https):
        rep = https.return_value.getresponse.return_value
        rep.status = 302
        with self.assertRaises(RuntimeError):
            v.lire(SHA)
        rep.status = 404
        self.assertFalse(v.lire(SHA))
        rep.status = 200
        rep.read.return_value = v.json.dumps({"sha":SHA}).encode()
        self.assertTrue(v.lire(SHA))
        rep.read.return_value = b"x"*257
        with self.assertRaises(ValueError):
            v.lire(SHA)
        self.assertNotIn("Authorization",https.return_value.request.call_args.kwargs["headers"])
        self.assertEqual(https.return_value.close.call_count,4)
