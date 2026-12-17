"""Vérification de la veille avec un serveur simulé et des pièces fictives."""
from contextlib import redirect_stderr, redirect_stdout
from email.message import Message
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from scripts.veille_publique import client, lecteurs, lecture_actes, lecture_pdfs, controle_piece


CLE = "a" * 64
BASE = "https://bourg.example.org/"
PDF = BASE + "bilan.pdf"
LOT = {"lot": "b" * 64, "sites": {"01001": BASE}, "pdf": [{"code": "01001", "url": PDF, "pages": [2]}]}
SOURCE = "https://lannuaire.service-public.gouv.fr/exemple"


class Reponse(BytesIO):
    def __init__(self, statut, contenu):
        super().__init__(contenu)
        self.status = statut
        self.headers = Message()
        self.headers["Content-Type"] = "application/json; charset=utf-8"

    def getheader(self, nom, defaut=None):
        return self.headers.get(nom, defaut)


class Veille(TestCase):
    def setUp(self):
        def doubler(cible, **options):
            p = patch(cible, **options)
            self.addCleanup(p.stop)
            return p.start()
        self.connexion = doubler("http.client.HTTPSConnection")
        self.service = self.connexion.return_value
        self.dns = doubler("socket.getaddrinfo", side_effect=AssertionError())
        self.programme = doubler("subprocess.Popen", side_effect=AssertionError())
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.racine = Path(tmp.name)
        self.dossier = self.racine / "veille"
        self.annuaire = self.racine / "01.json"
        self.annuaire.write_bytes(client._encoder({"01001": [BASE, SOURCE]}))
        p = patch.object(client, "ANNUAIRE", self.racine)
        p.start()
        self.addCleanup(p.stop)

    def tearDown(self):
        self.dns.assert_not_called()
        self.programme.assert_not_called()

    def test_aller_retour_sans_reseau(self):
        self.service.getresponse.side_effect = [Reponse(200, client._encoder(LOT)), Reponse(204, b"")]
        lien = BASE + "colis-noel-2025.pdf"
        fake = {"etat":"lu", "liens":[("colis", lien), ("pv", "https://tiers.example.org/pv.pdf")]}
        pdf = {"statut":"indice", "page":2, "indices":["colis", "Noël"], "texte":"hors protocole"}
        traces = StringIO()
        with redirect_stdout(traces), redirect_stderr(traces):
            self.assertTrue(client.recevoir(CLE, self.dossier, controle=False))
            entree = json.loads((self.dossier / "entree").read_bytes())
            self.assertEqual(entree, {"sites":LOT["sites"], "pdf":LOT["pdf"]})
            with patch.object(lecture_actes, "lire", return_value=fake), \
                    patch.object(lecture_pdfs, "_lire", return_value=pdf) as lire:
                sortie = lecteurs.examiner(entree)
                lire.assert_called_once_with(PDF, (2,))
            (self.dossier / "sortie").write_bytes(client._encoder(sortie))
            client.transmettre(CLE, self.dossier)
        self.assertEqual(traces.getvalue(), "")
        get, post = self.service.request.call_args_list
        self.assertEqual(get.args, ("GET", "/api/veille-publique"))
        self.assertIsNone(get.kwargs["body"])
        self.assertEqual(post.args, ("POST", "/api/veille-publique"))
        self.assertEqual(post.kwargs["headers"]["Content-Type"], "application/json")
        for appel in (get, post):
            self.assertEqual(appel.kwargs["headers"]["Authorization"], "Bearer " + CLE)
        self.assertEqual(json.loads(post.kwargs["body"]), {
            "lot": LOT["lot"], "releves":{"01001":["lu", ["colis", lien]]},
            "resultats":[{"code":"01001", "url":PDF, "page":2, "statut":"indice", "indices":["colis","Noël"]}],
        })

    def test_controle_et_absence_de_lot_ne_lancent_rien(self):
        for controle, lot in (("true", LOT), ("false", {"lot":None}), ("", LOT)):
            self.service.getresponse.return_value = Reponse(200, client._encoder(lot))
            sortie = self.racine / "indicateur"
            sortie.write_text("")
            with patch.dict(os.environ, {"CONTROLE_SEUL":controle, "RUNNER_TEMP":str(self.racine),
                                        "GITHUB_OUTPUT":str(sortie), "CLE_VEILLE_PUBLIQUE":CLE}):
                client.main(["recevoir"])
            self.assertEqual(sortie.read_text().strip(), "lire=non")
            self.assertFalse(self.dossier.exists())
        self.assertEqual([a.args[0] for a in self.service.request.call_args_list], ["GET"] * 3)
        self.assertEqual(lecteurs.examiner({"sites":{}, "pdf":[]}), {"releves":{}, "resultats":[]})

    def test_lecteur_isole_sans_identifiants(self):
        sortie = BytesIO()
        flux = SimpleNamespace(buffer=BytesIO(client._encoder({"sites":{}, "pdf":[]})))
        with patch("sys.stdin", flux), patch("sys.stdout", SimpleNamespace(buffer=sortie, isatty=lambda:False)):
            with patch.dict(os.environ, {"CLE_VEILLE_PUBLIQUE": CLE}, clear=True):
                with self.assertRaises(ValueError):
                    client.main(["lire"])
            self.assertEqual(sortie.getvalue(), b"")
            with patch.dict(os.environ, {}, clear=True):
                client.main(["lire"])
        self.assertEqual(json.loads(sortie.getvalue()), {"releves":{}, "resultats":[]})
        self.connexion.assert_not_called()

    def test_pas_de_redirection_ni_charge_ambigue(self):
        for statut, contenu in [(302, b""), (401, b""), (200, b'{"lot":null,"lot":null}'),
                                (200, b" " * client.MAX + b'{"lot":null}')]:
            self.service.getresponse.return_value = Reponse(statut, contenu)
            with self.assertRaises(ValueError):
                client.recevoir(CLE, self.dossier, controle=False)
        with self.assertRaises(ValueError):
            client._requete("trop court")
        with self.assertRaises(ValueError):
            client._requete(CLE, b"a" * (client.MAX + 1))
        self.assertEqual(self.service.request.call_count, 4)
        self.service.getresponse.return_value = Reponse(200, b"")
        with self.assertRaises(ValueError):
            client._requete(CLE, b"{}")
        self.assertFalse(self.dossier.exists())

    def test_refus_hors_annuaire_et_liens_sensibles(self):
        for lot in (dict(LOT, sites={"01002": BASE}), dict(LOT, sites={"01001":BASE+"contact"}),
                    dict(LOT, pdf=[{"code":"01001", "url":PDF+"?token=exemple"}]),
                    dict(LOT, pdf=[{"code":"01001", "url":PDF, "pages":[True]}]),
                    dict(LOT, identites={}), dict(LOT, lot="x"*64)):
            with self.assertRaises(ValueError):
                client._valider(lot)
        self.annuaire.write_bytes(client._encoder({"01001":[BASE,SOURCE], "01002":[BASE,SOURCE]}))
        with self.assertRaises(ValueError):
            client._valider(LOT)
        self.assertFalse(controle_piece._publique("127.0.0.1"))
        self.assertFalse(controle_piece._publique("::1"))
        self.assertFalse(lecture_actes._Robots("User-agent: *\nDisallow: /").accepte(BASE))
        self.assertTrue(lecture_pdfs._evaluer("Colis de Noël 2025 des aînés")[0][0])

    def test_pas_de_post_si_sortie_absente_ou_inattendue(self):
        self.service.getresponse.return_value = Reponse(200, client._encoder(LOT))
        self.assertTrue(client.recevoir(CLE, self.dossier, controle=False))
        with self.assertRaises(FileNotFoundError):
            client.transmettre(CLE, self.dossier)
        base = {"releves":{"01001":["lu"]}, "resultats":[]}
        ligne = {"code":"01001", "url":PDF, "page":1, "statut":"indice", "indices":["colis"]}
        for sortie in (dict(base, releves={}), dict(base, texte="hors protocole"),
                       dict(base, releves={"01001":["lu", ["pv", "https://tiers.example.org/pv.pdf"]]}),
                       *(dict(base, resultats=[doc]) for doc in (dict(ligne, code="01002"),
                         dict(ligne, url=BASE+"autre.pdf"), dict(ligne, texte="interdit"),
                         dict(ligne, indices=["hors lexique"]), dict(ligne, page=251)))):
            (self.dossier / "sortie").write_bytes(client._encoder(sortie))
            with self.assertRaises(ValueError):
                client.transmettre(CLE, self.dossier)
        self.assertEqual(self.service.request.call_count, 1)
