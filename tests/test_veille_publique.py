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
        page, bulletin, vide = BASE + "colis-des-aines-2019/", BASE + "bulletin-janvier-2012.pdf", BASE + "bm-45.pdf"
        fake = {"etat":"lu", "delai":0, "liens":[("colis", page), ("colis", "https://tiers.example.org/colis/"),
                                      ("pdf", bulletin), ("pdf", vide), ("pdf", "https://tiers.example.org/pv.pdf")]}
        pdf = {"statut":"indice", "page":2, "indices":["colis", "Noël"], "texte":"hors protocole"}
        lues = {bulletin: 7, vide: 0, "https://tiers.example.org/pv.pdf": 3}
        traces = StringIO()
        with redirect_stdout(traces), redirect_stderr(traces):
            self.assertTrue(client.recevoir(CLE, self.dossier, controle=False))
            entree = json.loads((self.dossier / "entree").read_bytes())
            self.assertEqual(entree, {"sites":LOT["sites"], "pdf":LOT["pdf"]})
            with patch.object(lecture_actes, "lire", return_value=fake), \
                    patch.object(
                        lecture_pdfs, "_lire", side_effect=lambda u, pages=(), mode="": lues.get(u, pdf)) as lire:
                sortie = lecteurs.examiner(entree)
                self.assertEqual(lire.call_args.args, (PDF, (2,)))
                self.assertEqual([a.kwargs.get("mode") for a in lire.call_args_list], ["--bulletin"] * 3 + [None])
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
            "lot": LOT["lot"], "releves":{"01001":["lu", ["colis", page], ["page", bulletin, 7]]},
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
                       *(dict(base, releves={"01001":["lu", lien]}) for lien in (
                         ["page", "https://tiers.example.org/pv.pdf", 1], ["page", PDF], ["page", PDF, 0],
                         ["page", BASE + "actualite/", 1], ["colis", PDF], ["pv", PDF])),
                       *(dict(base, resultats=[doc]) for doc in (dict(ligne, code="01002"),
                         dict(ligne, url=BASE+"autre.pdf"), dict(ligne, texte="interdit"),
                         dict(ligne, indices=["hors lexique"]), dict(ligne, page=251)))):
            (self.dossier / "sortie").write_bytes(client._encoder(sortie))
            with self.assertRaises(ValueError):
                client.transmettre(CLE, self.dossier)
        self.assertEqual(self.service.request.call_count, 1)


class Visites(TestCase):
    """Sites fictifs. Le réseau est remplacé par une table d'adresses."""
    WWW = "https://www.bourg.example.org"

    def visiter(self, site, base=BASE):
        self.demandes = []

        def http(url, cible, contexte, genre="page"):
            self.demandes.append(url)
            return site.get(url, (404, ""))
        with patch.object(lecture_actes, "PLATEFORMES", ()), patch.object(lecture_actes, "_http", side_effect=http), \
                patch.object(lecture_actes, "_destination", return_value=(2, 1, 6, "", ("192.0.2.1", 443))), \
                patch("time.sleep"):
            lu = lecture_actes._visiter(base)
            for _, lien in lu["liens"]:
                self.assertTrue(lecture_actes.autorise(base, lien))
        return lu["etat"], lu["liens"]

    @staticmethod
    def page(*liens, texte=""):
        return 200, texte + "".join(f'<a href="{u}">{titre}</a>' for u, titre in liens)

    def test_bulletins_de_toutes_les_annees(self):
        w = self.WWW
        bulletins = [(f"/medias/bm-{mois}-{an}.pdf", "Télécharger") for an in range(2003, 2027) for mois in ("janvier", "juin")]
        etat, liens = self.visiter({
            BASE + "robots.txt": (301, w + "/"), w + "/robots.txt": (200, "<html>Page introuvable</html>"),
            w + "/": self.page((w.replace("https", "http") + "/bulletins-municipaux/", "Bulletins"), ("/ccas/", "CCAS"),
                               ("/contact/", "Contact"), ("https://tiers.example.org/bulletin.pdf", "Bulletin"),
                               ("/actualites/colis-de-noel-des-aines-2014/", "Colis"), ("/menu-cantine.pdf", "Menu")),
            w + "/bulletins-municipaux/": self.page(*bulletins, ("/medias/n%C2%B045.pdf", "Hiver 2009-2010"),
                                                    ("/medias/journal-1998.pdf", "1998"), ("/medias/arrete.pdf", "Arrêté")),
            w + "/ccas/": self.page(texte="Chaque année, un colis de Noël est offert aux personnes de plus de 75 ans."),
        })
        self.assertEqual(etat, "lu")
        self.assertEqual(liens[:2], [("colis", w + "/actualites/colis-de-noel-des-aines-2014/"), ("colis", w + "/ccas/")])
        lus = [u.rsplit("/", 1)[1] for _, u in liens[2:]]
        # Un numéro de janvier par Noël, du plus récent au plus ancien. Juin passe après.
        self.assertEqual(lus, [f"bm-janvier-{an}.pdf" for an in range(2026, 2010, -1)])
        self.assertEqual(len(lus), lecture_actes.PDF_MAX)
        self.assertFalse([u for u in self.demandes if "contact" in u or u.endswith(".pdf") or "tiers" in u])

    def test_mediatheque_wordpress(self):
        def media(nom, date, titre=""):
            return {"source_url": BASE + "wp-content/uploads/" + date[:7].replace("-", "/") + "/" + nom,
                    "date": date + "T10:00:00", "title": {"rendered": titre or nom}}
        lot = [media("Amilly-edition.pdf", "2019-01-08"), media("a-l-essentiel-avril-2012.pdf", "2021-05-03"),
               media("Arrete-circulation.pdf", "2019-01-09"), media("menus-janvier.pdf", "2020-01-02"),
               media("plan-des-rues.pdf", "2018-07-01"), media("CR-conseil-du-12-novembre-2015.pdf", "2015-11-20"),
               media("12.pdf", "2023-01-10", "Bulletin municipal 2022"), {"date": "", "source_url": "", "title": {"rendered": ""}}]
        liste = BASE + ("wp-json/wp/v2/media?media_type=application&mime_type=application/pdf"
                        "&per_page=100&_fields=source_url,title,date&page=1")
        site = {BASE: (200, '<img src="/wp-content/blason.png">'), liste: (200, json.dumps(lot)),
                BASE + "robots.txt": (200, "User-agent: *\nDisallow: /wp-admin/")}
        etat, liens = self.visiter(site)
        self.assertEqual([u.rsplit("/", 1)[1] for _, u in liens], [
            "Amilly-edition.pdf", "12.pdf", "a-l-essentiel-avril-2012.pdf", "CR-conseil-du-12-novembre-2015.pdf"])
        self.assertEqual(self.demandes, [BASE + "robots.txt", BASE, liste])
        site[BASE + "robots.txt"] = 200, "User-agent: *\nDisallow: /wp-json/"
        self.assertEqual(self.visiter(site), ("lu", []))

    def test_hebergement_partage(self):
        # Un site au moins par hébergement et par tour. Sans progrès, le lot suivant prendra le relais.
        bases = {f"0100{n}": f"https://bourg{n}.example.org/" for n in range(1, 6)}
        ouverts = []

        def lire(url, verrous=None):
            ouverts.append(url)
            libre = len(ouverts) in (1, 6, 10, 13, 15)
            return {"etat": "lu", "liens": [], "delai": 0} if libre else {"etat": "differe", "liens": []}
        with patch.object(lecture_actes, "PLATEFORMES", ()), patch.object(lecture_actes, "lire", side_effect=lire):
            self.assertEqual(lecteurs.consulter(bases), dict.fromkeys(bases, ["lu"]))
        self.assertEqual(len(ouverts), 15)
        with patch.object(lecture_actes, "PLATEFORMES", ()), patch.object(
                lecture_actes, "lire", return_value={"etat": "differe", "liens": []}) as bloque:
            self.assertEqual(lecteurs.consulter(bases), dict.fromkeys(bases, ["differe"]))
            self.assertEqual(bloque.call_count, 5)

    def test_rythme_du_site(self):
        texte = "User-agent: *\nCrawl-delay: 5\nDisallow: /prive/\nDisallow: /*.pdf?telecharger\n"
        with patch.object(lecture_actes, "PLATEFORMES", ()), patch.object(
                lecture_actes, "_http", side_effect=lambda u, *_: (200, texte if u.endswith("robots.txt") else "<p>Mairie</p>")), \
                patch.object(lecture_actes, "_destination", return_value=(2, 1, 6, "", ("192.0.2.1", 443))), \
                patch("time.sleep") as pause:
            self.assertEqual(lecture_actes._visiter(BASE), {"etat": "lu", "liens": [], "delai": 5.0})
            self.assertEqual([p.args for p in pause.call_args_list], [(5.0,)])
        regles = lecture_actes._Robots(texte)
        self.assertEqual([regles.accepte(BASE + u) for u in ("prive/a", "a.pdf", "a.pdf?telecharger", "a?b")],
                         [False, True, False, True])
        with self.assertRaises(ValueError):
            lecture_actes._Robots("User-agent: *\nCrawl-delay: 60")

    def test_refus_du_site(self):
        self.assertEqual(self.visiter({BASE + "robots.txt": (403, "")}), ("robots", []))
        self.assertEqual(self.visiter({BASE + "robots.txt": (200, "User-agent: *\nDisallow: /")}), ("robots", []))
        self.assertEqual(self.visiter({BASE + "robots.txt": (301, "https://tiers.example.org/")}), ("indisponible", []))
        self.assertEqual(self.visiter({}), ("indisponible", []))

    def test_bulletin_deja_recu(self):
        for lecture, page in ((7, 7), (0, 0), (None, None), (lecture_pdfs._resultat("indisponible"), None), (True, None), (900, None)):
            with patch.object(lecture_pdfs, "_lancer", return_value=lecture) as lancer:
                self.assertEqual(lecture_pdfs.reperer_recu(b"%PDF-"), page)
                lancer.assert_called_once_with(b"%PDF-", "--recu")
        with patch.object(lecture_pdfs, "_lancer", side_effect=OSError):
            self.assertIsNone(lecture_pdfs.reperer_recu(b"%PDF-"))

    def test_passage_qui_parle_du_colis(self):
        for texte in ("Le CCAS a remis 230 colis\n de Noël aux an-\nciens du village.",
                      "Fêtes de fin d'année. Un panier garni attend chaque habitant de 75 ans et plus."):
            self.assertTrue(lecture_pdfs.parle_du_colis(texte))
        for texte in ("Colis de Noël du personnel communal.", "Repas de Noël des aînés.",
                      "Un colis suspect. " + "Le conseil délibère. " * 60 + "Le Noël des aînés."):
            self.assertFalse(lecture_pdfs.parle_du_colis(texte))
        article, muet = b"Sommaire\fColis de No\xc3\xabl des seniors\f", b"Colis\fSeniors\f"
        for textes, page in (([article], 2), ([muet, article], 2), ([muet, muet], 0), ([b"Voirie\f"], 0), ([b""], None)):
            with patch.object(lecture_pdfs, "_texte", side_effect=textes) as lire:
                self.assertEqual(lecture_pdfs._reperer(b"%PDF-"), page)
                self.assertEqual(lire.call_count, len(textes))
