"""Copies d'Internet Archive simulées. Aucun accès réseau."""
import datetime as dt
from email.message import Message
import gzip
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/collecte"))
import pages_archivees as pa

SITE = "https://www.village.fr"
COLIS = SITE + "/actualites/colis-de-noel-des-aines/"
TOUS = set(range(pa.PREMIER_NOEL, 2027))


def page(texte, entete=""):
    return f"<html><head>{entete}</head><body><h1>Colis de Noël des aînés</h1><p>{texte}</p></body></html>".encode()


class Reponse:
    def __init__(self, statut=200, corps=b"", nature="text/html; charset=utf-8"):
        self.status, self.corps, self.headers = statut, corps, Message()
        self.headers["Content-Type"] = nature

    def read(self, maximum):
        return self.corps[:maximum]


class Fausse(pa.Archive):
    """Archive en mémoire : copies par page ou par site, en morceaux, et textes par année et adresse."""

    def __init__(self, listes, pages=()):
        super().__init__()
        self.listes, self.pages, self.vues = listes, dict(pages), []

    def questions(self, url, *motif):
        return self.listes[url]

    def prises(self, morceau):
        if morceau is None:
            raise pa.Muette("délai")
        return morceau

    def demander(self, chemin, maximum):
        horodatage, _, lien = chemin.removeprefix("/web/").partition("id_/")
        self.vues.append(horodatage[:4])
        corps = self.pages.get((horodatage[:4], lien), self.pages.get(lien))
        if corps is None:
            raise pa.Muette("délai")
        return Reponse(corps=corps), corps


class ChoixDesCopies(unittest.TestCase):
    def test_noel_designe_par_l_adresse(self):
        for chemin, attendu in (
                ("/2018/12/colis-de-noel/", 2018), ("/2019/01/colis-de-noel/", 2018), ("/colis-de-noel-2018-2019", 2018),
                ("/uploads/2019/02/colis.pdf", 2018), ("/colis-janvier-2020", 2019), ("/colis-15-12-2017.html", 2017),
                ("/2021/05/retour-sur-le-colis-2020/", 2020), ("/colis-2012-a-2016/", None), ("/colis-de-noel/", None)):
            with self.subTest(chemin=chemin):
                self.assertEqual(pa.noel(SITE + chemin), attendu)

    def test_une_copie_par_page_et_par_noel_absent(self):
        html, pdf = "text/html", "application/pdf"
        prises = [
            # L'adresse donne l'année : une seule copie, au plus près de la mi-janvier suivante.
            ("20180301000000", "http://www.village.fr:80/colis-2017", html, "A"),
            ("20180120000000", "http://village.fr/colis-2017/", html, "B"),
            ("20210101000000", "https://www.village.fr/colis-2017", html, "C"),
            ("20190101000000", SITE + "/colis-2018", html, "D"),
            # L'adresse reste la même : la première copie, puis une par Noël absent.
            ("20140310000000", COLIS, html, "E"), ("20141210000000", COLIS, html, "E"),
            ("20150701000000", COLIS, html, "F"), ("20160110000000", COLIS, html, "G"),
            ("20171220000000", COLIS, html, "H"), ("20190110000000", COLIS, html, "I"),
            # Annexes, images, autres colis et copies sans date complète.
            ("20160101000000", COLIS + "feed/", html, "J"), ("20160101000000", SITE + "/tag/colis/", html, "K"),
            ("20160101000000", SITE + "/colis.jpg", "image/jpeg", "L"), ("2016", SITE + "/colis-noel", html, "M"),
            ("20160101000000", SITE + "/colis-suspect/", html, "N"), ("20160101000000", SITE + "/colis", pdf, "O"),
            # Un fichier ne s'ouvre pas ici : son adresse doit tout dire.
            ("20170101000000", SITE + "/uploads/2016/12/colis-aines.pdf", pdf, "P"),
            ("20170101000000", SITE + "/uploads/2016/12/colis.pdf", pdf, "Q"),
            ("20150101000000", SITE + "/uploads/colis-noel-2016.pdf", pdf, "R")]
        pages = [[("20170101000000", SITE + "/uploads/2016/12/colis-aines.pdf", True, 2016)],
                 [("20180120000000", "https://village.fr/colis-2017/", False, 2017)],
                 [("20140310000000", COLIS, False, 2013), ("20160110000000", COLIS, False, 2015),
                  ("20171220000000", COLIS, False, 2017)]]
        self.assertEqual(pa.choisir(prises, TOUS - {2018}), pages)
        # Une page connue se cherche à part.
        self.assertEqual(pa.choisir(prises, TOUS - {2018}, {pa.cle(COLIS)}), pages[:2])
        self.assertEqual(pa.choisir(prises, set()), [])

    def test_copies_du_milieu_si_le_texte_change(self):
        for textes, attendu in (
                ("A", [0]), ("AA", [0, 1]), ("AAAAAAAAA", [0, 8]), ("AAAAAAAAB", [0, 8, 4, 6, 7]),
                ("AAAABBBBB", [0, 8, 4, 2, 3]), (["", None, "A"], [0, 2, 1]), ([None, "A", None], [0, 2, 1])):
            with self.subTest(textes=textes):
                ouvertes = []
                pa.parcourir(range(len(textes)), lambda rang: ouvertes.append(rang) or textes[rang])
                self.assertEqual(ouvertes, attendu)

    def test_adresse_citable(self):
        self.assertEqual(pa.adresse("http://www.Village.fr:80/Colis Noël?id=3"), "https://www.village.fr/Colis%20No%C3%ABl?id=3")
        for lien in ("http://village.fr:8080/colis", "ftp://village.fr/colis", "http://localhost/colis",
                     "http://village.fr/colis?replytocom=4", "http://village.fr/colis/amp/"):
            self.assertIsNone(pa.adresse(lien))


class LectureDesCopies(unittest.TestCase):
    def test_texte_visible_et_dates_declarees(self):
        lue = pa.Page("<meta property='article:published_time' content='2017-01-08T10:00'><style>colis 2009</style>"
                      "<script type='application/ld+json'>{\"datePublished\": \"2015-12-20T08:00\", \"a\": \"colis 2010\"}</script>"
                      "<p>Le colis&nbsp;de <b>Noël</b></p><time datetime='2018-11-02'>hier</time>")
        self.assertEqual((lue.texte, lue.hivers), ("le colis de noel hier", {2015, 2016, 2018}))

    def test_passage_et_noels_possibles(self):
        def montres(texte, lien=COLIS):
            lue = pa.Page(page(texte, "<meta property='article:published_time' content='2015-12-01'>").decode())
            return pa.noels_montres(lue, 2018, lien, list(pa.passages(lue.texte)))

        self.assertEqual(montres("Remis le 12 janvier 2017 aux plus de 70 ans."), {2016})
        # Un jour de semaine désigne son année. Une année future ne désigne rien.
        self.assertEqual(montres("Distribution samedi 15 décembre en mairie."), {2018})
        self.assertEqual(montres("Distribution samedi 16 décembre, ou vendredi 4 janvier."), {2017, 2018})
        self.assertEqual(montres("Distribution samedi 30 février en 2019."), set())
        # Sans année dans le passage, la page donne la sienne.
        self.assertEqual(montres("À retirer en mairie."), {2015})
        self.assertEqual(montres("À retirer en mairie.", SITE + "/2014/12/colis/"), {2014})
        self.assertEqual([pa.dernier_noel(h + "01000000") for h in ("201801", "201805", "201806", "201812")],
                         [2017, 2017, 2018, 2018])
        self.assertEqual(list(pa.passages("une tombola pour gagner le colis de noel des aines")), [])
        self.assertEqual(list(pa.passages("le colis de rentree des ecoliers")), [])


class Fouille(unittest.TestCase):
    def test_copies_signalees(self):
        prises = [(f"{an + 1}0110000000", COLIS, "text/html", str(an)) for an in range(2012, 2021)]
        pages = {(str(an + 1), COLIS): page(f"Colis remis en décembre {min(an, 2014)} à tous les aînés.") for an in range(2012, 2021)}
        pages["2015", COLIS] = b"<p>Erreur 404</p>"
        archive = Fausse({COLIS: [prises]}, pages)
        pistes, arret = pa.fouiller(archive, (COLIS,), TOUS - {2013})
        self.assertIsNone(arret)
        # Le Noël 2013 est déjà publié. Le texte ne change plus après celui de 2014.
        self.assertEqual([(p["annee"], p["url"]) for p in pistes], [
            (2012, f"https://web.archive.org/web/20130110000000/{COLIS}"),
            (2014, f"https://web.archive.org/web/20210110000000/{COLIS}")])
        self.assertEqual(archive.vues, ["2013", "2021", "2017", "2015", "2016"])
        # Deux copies au plus par Noël, et un nombre de lectures borné.
        prises = [("20190110000000", f"{SITE}/2018/12/colis-{i}/", "text/html", str(i)) for i in range(5)]
        archive = Fausse({"village.fr": [prises]}, {lien: page(f"Colis {i} des aînés") for i, (_, lien, *_) in enumerate(prises)})
        self.assertEqual(len(pa.fouiller(archive, ("village.fr", pa.MOTIF), TOUS)[0]), pa.PAR_NOEL)
        with patch.object(pa, "MAX_COPIES", 1):
            self.assertEqual(len(pa.fouiller(archive, ("village.fr", pa.MOTIF), TOUS)[0]), 1)

    def test_panne_sans_perdre_les_copies_trouvees(self):
        prises = [("20190110000000", f"{SITE}/2018/12/colis/", "text/html", "A"),
                  ("20200110000000", f"{SITE}/2019/12/colis/", "text/html", "B")]
        textes = {prises[0][1]: page("Remis aux aînés.")}
        archive = Fausse({"village.fr": [prises], "muet.fr": [None], "grand.fr": [prises[:1], None, prises[1:]]}, textes)
        pistes, arret = pa.fouiller(archive, ("village.fr", pa.MOTIF), TOUS)
        self.assertEqual(([p["annee"] for p in pistes], arret), ([2018], "délai"))
        self.assertEqual(pa.fouiller(archive, ("muet.fr", pa.MOTIF), TOUS), ([], "délai"))
        # Un morceau sans réponse n'empêche pas de lire les autres. Le site reviendra.
        textes[prises[1][1]] = page("Remis aux anciens.")
        archive = Fausse(archive.listes, textes)
        pistes, arret = pa.fouiller(archive, ("grand.fr", pa.MOTIF), TOUS)
        self.assertEqual(([p["annee"] for p in pistes], arret), ([2018, 2019], "délai"))
        with patch.object(pa, "MAX_VISITE", -1):
            self.assertEqual(pa.fouiller(archive, ("grand.fr", pa.MOTIF), TOUS), ([], "durée"))

    def test_connexion_gardee_et_reprise(self):
        liste = json.dumps([["timestamp", "original", "mimetype", "digest"], ["20190110000000", COLIS, "text/html", "A"]]).encode()
        with patch.object(pa.http.client, "HTTPSConnection") as https, patch.object(pa.time, "sleep"):
            connexion = https.return_value
            connexion.getresponse.side_effect = [
                Reponse(503), Reponse(corps=b"2\n"), Reponse(corps=gzip.compress(liste)), Reponse(corps=b"[]"),
                Reponse(403), Reponse(corps=page("Remis.")), Reponse(404),
                ConnectionResetError, Reponse(429), Reponse(corps=b"tronqu"), TimeoutError, Reponse(corps=b"900")]
            archive = pa.Archive()
            # La liste d'un site se demande par morceaux.
            morceaux = archive.questions("village.fr", pa.MOTIF)
            self.assertEqual([archive.prises(m) for m in morceaux], [[("20190110000000", COLIS, "text/html", "A")], []])
            compte, *listes = [a.args[1] for a in connexion.request.call_args_list[1:]]
            self.assertIn("showNumPages=true", compte)
            self.assertNotIn("filter", compte)
            for rang, demande in enumerate(listes):
                self.assertIn("filter=statuscode%3A200&filter=urlkey%3A", demande)
                self.assertTrue(demande.endswith(f"matchType=host&pageSize={pa.BLOCS}&page={rang}"))
            self.assertEqual(connexion.request.call_args.kwargs["headers"]["User-Agent"], pa.AGENT)
            self.assertEqual(archive.questions("retire.fr", pa.MOTIF), [])
            self.assertIn("remis", archive.page("20190110000000", COLIS).texte)
            self.assertEqual(https.call_count, 2)
            self.assertIsNone(archive.page("20190110000000", COLIS))
            # Une page se demande en une fois. Une question trop lourde n'est pas répétée.
            (question,) = archive.questions(COLIS)
            for motif in ("erreur 429", "liste illisible", "délai"):
                with self.assertRaisesRegex(pa.Muette, motif):
                    archive.prises(question)
            self.assertIn("matchType=exact", connexion.request.call_args.args[1])
            self.assertEqual(len(archive.questions("immense.fr", pa.MOTIF)), pa.MORCEAUX)


class Releve(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.public = Path(t.name)
        for dossier in ("sites-mairies", "collecte"):
            (self.public / dossier).mkdir()
        self.sortie = self.public / "collecte/pages-archivees.json"
        # Une seule recherche à la fois, pour que leur ordre se vérifie.
        for nom, valeur in (("PUBLIC", self.public), ("RESULTAT", self.sortie), ("PARALLELE", 1)):
            remplace = patch.object(pa, nom, valeur)
            remplace.start()
            self.addCleanup(remplace.stop)
        sites = {"01001": "https://www.village.fr/fr/", "01002": "http://bourg.fr", "01003": "https://partage.fr/a",
                 "01004": "https://partage.fr/b", "01005": "https://agglo.fr/communes/hameau", "01006": "",
                 "01007": "https://www.facebook.com/mairie", "01008": "https://muet.fr"}
        self.ecrire("sites-mairies/01", {code: [site, "fiche"] for code, site in sites.items()})
        adresses = ("https://www.bourg.fr/seniors/#colis", "https://bourg.fr/seniors", "https://bourg.fr/a.pdf",
                    "https://bourg.fr/2025/12/colis/", "https://bourg.fr/", "https://ailleurs.fr/ccas")
        self.fiches = [dict(code="01002", year=2025, sources=[dict(url=url) for url in adresses]),
                       dict(code="01008", year=2025, sources=[])]
        self.ecrire("campagnes", self.fiches)
        self.ecrire("collecte/file-documentaire", [dict(code="01001", url="https://village.fr/ccas"), dict(url="https://village.fr/b")])
        self.ecrire("collecte/pages-archivees", dict(date="2026-12-01", visites={}, echecs={}, pistes=[]))

    def ecrire(self, nom, contenu):
        (self.public / (nom + ".json")).write_text(json.dumps(contenu), encoding="utf-8")

    def passer(self, jour, fouiller, **options):
        with patch.object(pa, "fouiller", side_effect=fouiller) as appels, patch("builtins.print"):
            pa.collecter(dt.date.fromisoformat(jour), options.get("duree", 60), options.get("limite", 100))
        return [a.args[1][0] for a in appels.call_args_list], json.loads(self.sortie.read_text(encoding="utf-8"))

    def test_sites_propres_et_pages_connues(self):
        hotes = pa.sites()
        self.assertEqual(hotes, {"01001": "village.fr", "01002": "bourg.fr", "01008": "muet.fr"})
        pieces = [(f["code"], s["url"]) for f in self.fiches for s in f["sources"]]
        self.assertEqual(pa.pages_connues(pieces, hotes), {"01002": {"https://bourg.fr/seniors"}})

    def test_reprise_d_un_passage_a_l_autre(self):
        def fouiller(_, question, manquants, connues):
            self.assertEqual(2025 in manquants, "village" in question[0])
            self.assertEqual(connues, {"bourg.fr": {"https://bourg.fr/seniors"}, "village.fr": {"https://village.fr/ccas"}}
                             .get(question[0], ()))
            self.assertEqual(question[1:], () if "://" in question[0] else (pa.MOTIF,))
            if question[0] == "muet.fr":
                return [], "délai"
            return [{"annee": 2016, "url": "https://web.archive.org/web/20170101000000/" + question[0]}], None

        vues, releve = self.passer("2026-12-20", fouiller)
        # Les pages connues d'abord, celles du registre en tête, puis les sites entiers.
        self.assertEqual(vues[:2], ["https://bourg.fr/seniors", "https://village.fr/ccas"])
        self.assertEqual((sorted(vues[2:4]), vues[4:]), (["bourg.fr", "muet.fr"], ["village.fr"]))
        self.assertEqual((releve["date"], releve["visites"], releve["echecs"]), ("2026-12-20", {
            "2026-12-20": ["01001", "01002", "https://bourg.fr/seniors", "https://village.fr/ccas"]}, {"2026-12-20": ["01008"]}))
        self.assertEqual([(p["code"], p["annee"]) for p in releve["pistes"]], [("01001", 2016)] * 2 + [("01002", 2016)] * 2)
        # Un site muet se reprend deux jours plus tard. Un Noël publié depuis n'attend plus de lecture.
        self.assertEqual(self.passer("2026-12-21", fouiller)[0], [])
        self.ecrire("campagnes", self.fiches + [dict(code="01002", year=2016, sources=[dict(url="https://bourg.fr/ccas/")])])
        self.ecrire("sites-mairies/02", {"02001": ["https://neuf.fr", "fiche"]})
        vues, releve = self.passer("2026-12-22", lambda *_: ([], None))
        # Une page connue depuis se cherche à son tour. Le site muet passe après ceux qui attendent encore.
        self.assertEqual((vues, releve["echecs"]), (["https://bourg.fr/ccas", "neuf.fr", "muet.fr"], {}))
        self.assertEqual([p["code"] for p in releve["pistes"]], ["01001"] * 2)
        self.assertEqual(len(self.passer("2027-07-01", lambda *_: ([], None))[0]), 7)

    def test_ordre_echeance_et_archive_arretee(self):
        self.assertEqual(self.passer("2026-12-20", lambda *_: ([], None), limite=1)[0], ["https://bourg.fr/seniors"])
        self.assertEqual(self.passer("2026-12-20", lambda *_: ([], None), duree=-1)[0], [])
        with patch.object(pa, "PANNE", 1):
            vues, releve = self.passer("2026-12-20", lambda *_: ([], "délai"))
        self.assertEqual((vues, releve["echecs"]), (["https://village.fr/ccas"], {"2026-12-20": ["https://village.fr/ccas"]}))
        self.assertEqual(releve["visites"], {"2026-12-20": ["https://bourg.fr/seniors"]})


if __name__ == "__main__":
    unittest.main()
