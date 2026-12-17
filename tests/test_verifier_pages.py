"""Aucun appel extérieur dans ces tests de reprise."""
from datetime import datetime, timezone
from unittest import TestCase
from unittest.mock import Mock, call, patch

from scripts import verifier_pages as v


SHA = "a" * 40
HEURE = datetime(2026, 12, 16, 20, tzinfo=timezone.utc)
DATE = "2026-12-16T19:00:00Z"
CIBLE = {"sha": SHA, "commit": {"committer": {"date": DATE}}}
RUN = dict(event="push", head_branch="main", head_sha=SHA, head_repository={"full_name": v.DEPOT},
           display_title="Publication", status="completed", conclusion="success", updated_at=DATE)


class Coherence(TestCase):
    def setUp(self):
        for nom in ("api", "lire", "donnees_conformes", "time.sleep", "subprocess.run"):
            self.__dict__["commande" if nom == "subprocess.run" else nom.split(".")[-1]] = self.enterContext(patch("scripts.verifier_pages." + nom))
        self.lire.return_value = False

    def historique(self, *runs, cible=CIBLE):
        self.api.side_effect = [CIBLE, {"workflow_runs": list(runs), "total_count": len(runs)}, cible]

    def test_correct_ou_propagation_lente(self):
        self.api.return_value = CIBLE
        self.lire.side_effect = [False, False, True]
        self.assertIn(SHA, v.verifier(SHA, HEURE))
        self.assertEqual(self.api.call_count, 1)
        self.donnees_conformes.assert_called_once_with()
        self.commande.assert_not_called()

    def test_bon_marqueur_catalogue_divergent_reprise_unique(self):
        self.lire.return_value = True
        self.donnees_conformes.return_value = False
        self.historique(RUN)
        self.assertIn("demandée", v.verifier(SHA, HEURE))
        self.assertEqual(self.donnees_conformes.call_count, 3)
        self.historique(dict(RUN, display_title=v.REPRISE + SHA, event="workflow_dispatch"))
        with self.assertRaises(RuntimeError):
            v.verifier(SHA, HEURE)
        self.assertEqual(self.commande.call_count, 1)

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
    def test_catalogue_identique_meme_apres_bascule(self, https):
        fichier = "donnees/campagnes.json"
        avant, apres = self.simuler((301, "https://" + v.SITE + "/" + fichier), (200, None))
        https.side_effect = [avant, apres]
        apres.getresponse.return_value.read.return_value = b"[]"
        self.assertTrue(v._catalogue(v.ANCIEN_SITE, fichier, b"[]"))
        apres.getresponse.return_value.read.assert_called_once_with(3)
        for client in (avant, apres):
            self.assertNotIn("Authorization", client.request.call_args.kwargs["headers"])
            self.assertIn(fichier + "?controle=", client.request.call_args.args[1])

    @patch.object(v, "HTTPSConnection")
    def test_donnees_differentes_incompletes_et_hote_inattendu(self, https):
        fichier = "donnees/paiements.json"
        rep = https.return_value.getresponse.return_value
        rep.status = 200
        for contenu in (b"{}", b"[", b"[]X"):
            rep.read.return_value = contenu
            self.assertFalse(v._catalogue(v.SITE, fichier, b"[]"))
        rep.status = 404
        self.assertFalse(v._catalogue(v.SITE, fichier, b"[]"))
        rep.status = 302
        rep.getheader.return_value = "https://tiers.fr/" + fichier
        with self.assertRaises(RuntimeError):
            v._catalogue(v.ANCIEN_SITE, fichier, b"[]")

    @patch.object(v, "site_actif", return_value=v.SITE)
    @patch.object(v, "HTTPSConnection")
    def test_reponse_sans_redirection(self, https, site):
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

    def simuler(self, *reponses):
        connexions = []
        for statut, destination in reponses:
            c = Mock()
            rep = c.getresponse.return_value
            rep.status = statut
            rep.getheader.return_value = destination
            rep.read.return_value = v.json.dumps({"sha":SHA}).encode()
            connexions.append(c)
        return connexions

    @patch.object(v.secrets, "token_hex", return_value="abc")
    @patch.object(v, "HTTPSConnection")
    def test_racine_puis_marqueur_a_la_bonne_adresse(self, https, nonce):
        for statut, destination, attendu, prefixe in (
                (200, None, "retraites.github.io", "/colis-de-noel-des-aines/"),
                (301, "https://colisnoelretraites.fr/", "colisnoelretraites.fr", "/"),
                (308, "https://colisnoelretraites.fr/?controle=abc", "colisnoelretraites.fr", "/"),
                (404, None, "colisnoelretraites.fr", "/")):
            https.reset_mock()
            racine, marqueur = self.simuler((statut,destination), (200,None))
            https.side_effect = [racine,marqueur]
            self.assertTrue(v.lire(SHA))
            self.assertEqual(https.call_args_list, [call("retraites.github.io",timeout=12),call(attendu,timeout=12)])
            self.assertEqual(racine.request.call_args.args, ("HEAD","/colis-de-noel-des-aines/?controle=abc"))
            self.assertEqual(marqueur.request.call_args.args, ("GET",prefixe+"revision-"+SHA+".json?controle=abc"))
            for c in (racine,marqueur):
                self.assertNotIn("Authorization", c.request.call_args.kwargs["headers"])
                c.close.assert_called_once()

    @patch.object(v, "HTTPSConnection")
    def test_redirection_du_fichier_ne_vaut_pas_preuve_de_deploiement(self, https):
        destination = f"https://colisnoelretraites.fr/revision-{SHA}.json"
        for statut, conforme in ((200,True),(404,False),(308,None)):
            racine, ancien, nouveau = self.simuler((200,None),(301,destination),(statut,destination))
            https.side_effect = [racine,ancien,nouveau]
            if conforme is None:
                with self.assertRaises(RuntimeError):
                    v.lire(SHA)
            else:
                self.assertIs(v.lire(SHA), conforme)
            https.assert_called_with("colisnoelretraites.fr", timeout=12)
            self.assertTrue(nouveau.request.call_args.args[1].startswith("/revision-"+SHA+".json?controle="))
            ancien.getresponse.return_value.read.assert_not_called()
        https.side_effect = self.simuler((200,None),(302,destination.replace(SHA,"b"*40)))
        with self.assertRaises(RuntimeError):
            v.lire(SHA)

    @patch.object(v, "HTTPSConnection")
    def test_aucun_hote_ou_chemin_fourni_par_le_serveur(self, https):
        for cible in ("http://colisnoelretraites.fr/", "https://colisnoelretraites.fr.tiers.fr/",
                      "https://tiers.fr/", "//colisnoelretraites.fr/", "https://colisnoelretraites.fr/?cle=1",
                      "https://colisnoelretraites.fr/ailleurs/", "https://colisnoelretraites.fr@tiers.fr/"):
            https.reset_mock()
            https.side_effect = self.simuler((301,cible))
            with self.assertRaises(RuntimeError):
                v.lire(SHA)
            https.assert_called_once_with("retraites.github.io",timeout=12)
