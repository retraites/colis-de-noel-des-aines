"""Copies d'Internet Archive simulées. Aucun accès réseau."""
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
from email.message import Message
import gzip
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/collecte"))
import pages_archivees as pa

SITE = "https://www.village.fr"
COLIS = SITE + "/actualites/colis-de-noel-des-aines/"
DOCS = "https://village.fr/docs/"
TOUS = set(range(pa.PREMIER_NOEL, 2027))


def page(texte, entete=""):
    return f"<html><head>{entete}</head><body><h1>Colis de Noël des aînés</h1><p>{texte}</p></body></html>".encode()


class Reponse:
    def __init__(self, statut=200, corps=b"", nature="text/html; charset=utf-8", annonce=None):
        self.status, self.corps, self.headers, self.length = statut, corps, Message(), annonce
        self.headers["Content-Type"] = nature

    def read(self, maximum):
        bloc, self.corps = self.corps[:maximum], self.corps[maximum:]
        return bloc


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

    def bulletin(self, horodatage, lien):
        self.vues.append(lien.rsplit("/", 1)[-1])
        page = self.pages[lien]
        if page is None:
            raise pa.Muette("délai")
        return page


class SiteFictif:
    """Mairie dont certains bulletins restent en ligne."""
    en_ligne = {}

    def bulletin(self, lien):
        return self.en_ligne.get(lien)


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
        prises = [(*prise, "900") for prise in prises]
        pages = [[("20170101000000", SITE + "/uploads/2016/12/colis-aines.pdf", True, 2016)],
                 [("20180120000000", "https://village.fr/colis-2017/", False, 2017)],
                 [("20140310000000", COLIS, False, 2013), ("20160110000000", COLIS, False, 2015),
                  ("20171220000000", COLIS, False, 2017)]]
        self.assertEqual(pa.choisir(prises, TOUS - {2018}), pages)
        # Une page connue se cherche à part.
        self.assertEqual(pa.choisir(prises, TOUS - {2018}, {pa.cle(COLIS)}), pages[:2])
        self.assertEqual(pa.choisir(prises, set()), [])

    def test_autres_numeros_d_un_bulletin_connu(self):
        prises = [(horodatage, f"http://www.village.fr/{chemin}", nature, horodatage[:4], "1048000" if horodatage < "2015" else "-")
                  for horodatage, chemin, nature in (
            # La première copie est tronquée. La deuxième sert si le fichier n'est plus en ligne.
            ("20140601000000", "docs/Bulletin-decembre-2013.pdf", "application/pdf"),
            ("20160301000000", "docs/Bulletin-decembre-2013.pdf", "application/pdf"),
            ("20160301000000", "uploads/2016/01/bulletin.pdf", "application/pdf"),
            ("20190301000000", "uploads/2016/01/bulletin.pdf", "application/pdf"),
            ("20160301000000", "docs/Bulletin-octobre-2015.pdf", "application/pdf"),
            # Un numéro d'été ne parle guère du colis.
            ("20160301000000", "docs/bulletin-juin-2015.pdf", "application/pdf"),
            # Sans mois, un bulletin raconte plutôt le Noël précédent, s'il manque encore.
            ("20160301000000", "docs/bulletin-municipal-2012.pdf", "application/pdf"),
            ("20190301000000", "docs/bulletin-2019.pdf", "application/pdf"),
            # Sans date dans son nom, il précède sa première copie. Celle-ci ne s'ouvre pas.
            ("20130201000000", "docs/bulletin-43.pdf", "application/pdf"),
            # Le registre cite déjà celui-ci.
            ("20220301000000", "docs/Bulletin%20n%C2%B012%20-%20D%C3%A9cembre%202020.pdf", "application/pdf"),
            ("20180301000000", "docs/pv-conseil-municipal-novembre-2017.pdf", "application/pdf"),
            ("20160301000000", "docs/bulletin-colis-aines-2016.pdf", "application/pdf"),
            ("20160301000000", "docs/bulletin-janvier-2012.pdf", "text/html"),
            ("20160301000000", "bulletin-2016/", "text/html"))]
        attendus = [("uploads/2016/01/bulletin.pdf", 2015, "20160301000000"), ("docs/Bulletin-decembre-2013.pdf", 2013, "20160301000000"),
                    ("docs/bulletin-2019.pdf", 2019, "20190301000000"), ("docs/bulletin-municipal-2012.pdf", 2011, "20160301000000"),
                    ("docs/bulletin-43.pdf", 2012, ""), ("docs/Bulletin-octobre-2015.pdf", 2015, "20160301000000")]
        cite = "https://village.fr/docs/Bulletin%20n%C2%B012%20-%20D%C3%A9cembre%202020.pdf"
        connus = {pa.cle(cite): pa.publication(cite)}
        self.assertEqual(list(connus.values()), [frozenset({"bulletin"})])
        # Le meilleur de chaque Noël d'abord. Le deuxième ne sert que si le premier ne dit rien.
        trouves = pa.bulletins(prises, TOUS - {2018}, connus)
        self.assertEqual(trouves, [("https://www.village.fr/" + chemin, an, True, copie) for chemin, an, copie in attendus])
        # Un fichier nommé par sa seule date ne ressemble qu'à ses semblables.
        autre = SITE + "/docs/2021-01.pdf"
        self.assertEqual(pa.bulletins(prises, TOUS, {pa.cle(autre): pa.publication(autre)}), [])
        self.assertEqual(pa.bulletins(prises, set(), connus), [])

    def test_bulletins_successifs_a_la_meme_adresse(self):
        lien, connus = SITE + "/docs/bulletin.pdf", {"autre": frozenset({"bulletin"})}
        prises = [(date, lien, "application/pdf", empreinte, "5000") for date, empreinte in (
            ("20140201000000", "A"), ("20140901000000", "A"), ("20160115000000", "B"), ("20170115000000", "C"))]
        self.assertEqual(pa.bulletins(prises, TOUS - {2016}, connus),
                         [(lien, 2015, False, "20160115000000"), (lien, 2013, False, "20140201000000")])
        self.assertEqual(pa.bulletins(prises[:2], TOUS, connus), [(lien, 2013, True, "20140201000000")])
        # Le site n'a plus que la dernière version. Les autres se lisent dans l'archive.
        archive = Fausse({DOCS: [prises]}, {lien: 2})
        with patch.object(pa, "Mairie", SiteFictif), patch.object(SiteFictif, "en_ligne", {lien: 9}):
            pistes, _ = pa.fouiller(archive, (DOCS, pa.FICHIERS), {2013, 2015}, (), connus)
            self.assertEqual(sorted(p["url"] for p in pistes),
                             [f"https://web.archive.org/web/{date}/{lien}#page=2" for date in ("20140201000000", "20160115000000")])
            seul = pa.fouiller(Fausse({DOCS: [prises[:2]]}, {}), (DOCS, pa.FICHIERS), {2013}, (), connus)
            self.assertEqual(seul, ([{"annee": 2013, "url": lien + "#page=9"}], None))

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
        prises = [(f"{an + 1}0110000000", COLIS, "text/html", str(an), "900") for an in range(2012, 2021)]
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
        prises = [("20190110000000", f"{SITE}/2018/12/colis-{i}/", "text/html", str(i), "900") for i in range(5)]
        archive = Fausse({"village.fr": [prises]}, {lien: page(f"Colis {i} des aînés") for i, (_, lien, *_) in enumerate(prises)})
        self.assertEqual(len(pa.fouiller(archive, ("village.fr", pa.MOTIF), TOUS)[0]), pa.PAR_NOEL)
        with patch.object(pa, "MAX_COPIES", 1):
            self.assertEqual(len(pa.fouiller(archive, ("village.fr", pa.MOTIF), TOUS)[0]), 1)

    def test_panne_sans_perdre_les_copies_trouvees(self):
        prises = [("20190110000000", f"{SITE}/2018/12/colis/", "text/html", "A", "900"),
                  ("20200110000000", f"{SITE}/2019/12/colis/", "text/html", "B", "900")]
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

    def test_bulletins_ouverts_jusqu_au_premier_qui_parle_du_colis(self):
        noms = {"bulletin-janvier-2016.pdf": 0, "bulletin-decembre-2015.pdf": 7, "bulletin-fevrier-2016.pdf": 3,
                "bulletin-janvier-2014.pdf": None, "bulletin-janvier-2013.pdf": 2, "bulletin-decembre-2012.pdf": 5}
        prises = [("20170301000000", f"{SITE}/{nom}", "application/pdf", nom, "5000") for nom in noms]
        archive = Fausse({DOCS: [prises]}, {f"{SITE}/{nom}": page for nom, page in noms.items()})
        demande = (DOCS, pa.FICHIERS), TOUS, (), {"autre": frozenset({"bulletin"})}
        with patch.object(pa, "Mairie", SiteFictif):
            pistes, arret = pa.fouiller(archive, *demande)
            # Resté en ligne, un bulletin se lit et se cite sur le site de la mairie.
            en_ligne = {f"{SITE}/bulletin-janvier-2016.pdf": 4, f"{SITE}/bulletin-janvier-2013.pdf": 0}
            with patch.object(SiteFictif, "en_ligne", en_ligne):
                directes, _ = pa.fouiller(Fausse(archive.listes, archive.pages), *demande)
            # Après trop de copies qui ne disent rien, seuls les fichiers en ligne s'ouvrent encore.
            with patch.object(pa, "VAINES", 1), patch.object(SiteFictif, "en_ligne", {f"{SITE}/bulletin-decembre-2012.pdf": 5}):
                econome = Fausse(archive.listes, archive.pages)
                self.assertEqual([p["annee"] for p in pa.fouiller(econome, *demande)[0]], [2012])
                self.assertEqual(econome.vues, ["bulletin-janvier-2016.pdf"])
        copie = f"https://web.archive.org/web/20170301000000/{SITE}/"
        self.assertEqual(directes, [{"annee": 2015, "url": SITE + "/bulletin-janvier-2016.pdf#page=4"},
                                    {"annee": 2012, "url": copie + "bulletin-decembre-2012.pdf#page=5"}])
        # Un bulletin illisible n'arrête pas la visite. Le site reviendra pour lui.
        self.assertEqual(arret, "délai")
        self.assertEqual(pistes, [{"annee": 2012, "url": copie + "bulletin-janvier-2013.pdf#page=2"},
                                  {"annee": 2015, "url": copie + "bulletin-decembre-2015.pdf#page=7"}])
        self.assertEqual(archive.vues, ["bulletin-janvier-2016.pdf", "bulletin-janvier-2014.pdf", "bulletin-janvier-2013.pdf",
                                        "bulletin-decembre-2015.pdf"])

    def test_regles_du_site_de_la_mairie(self):
        lien, ferme = SITE + "/docs/bulletin.pdf", SITE + "/prive/bulletin.pdf"
        regles = (200, "User-agent: *\nDisallow: /prive/\nCrawl-delay: 3")
        with patch.object(pa.lecture_actes, "_destination", return_value="ip"), patch.object(pa.time, "sleep") as pause, \
                patch.object(pa.lecture_actes, "_http", return_value=regles) as demandes, \
                patch.object(pa.lecture_pdfs, "reperer", return_value=2) as lire:
            mairie = pa.Mairie()
            self.assertEqual([mairie.bulletin(url) for url in (lien, ferme, lien, SITE + "/docs/%ff.pdf")], [2, None, 2, None])
            self.assertEqual((demandes.call_count, lire.call_count, pause.call_args.args), (1, 2, (3.0,)))
            for reponse in ((403, ""), OSError("muet"), ValueError("adresse privée")):
                demandes.side_effect = [reponse]
                self.assertIsNone(pa.Mairie().bulletin(lien))
            self.assertEqual(lire.call_count, 2)

    def test_bulletin_recu_puis_lu_a_part(self):
        pdf, limite = b"%PDF-1.4 " + b"x" * 300_000, pa.lecture_pdfs.MAX_PDF
        with patch.object(pa.http.client, "HTTPSConnection") as https, patch.object(pa.time, "sleep"), \
                patch.object(pa, "PARALLELE", 1), patch.object(pa.lecture_pdfs, "reperer_recu", return_value=4) as lire:
            https.return_value.getresponse.side_effect = [
                Reponse(corps=pdf, nature="application/pdf"), Reponse(404), Reponse(corps=pdf, annonce=limite + 1)]
            archive = pa.Archive()
            self.assertEqual([archive.bulletin("20170301000000", SITE + "/bulletin.pdf") for _ in range(3)], [4, None, None])
            lire.assert_called_once_with(pdf)
            # Un document trop gros n'est pas téléchargé. La connexion se renouvelle.
            self.assertEqual((https.call_count, https.return_value.close.call_count, archive.connexions.qsize()), (1, 1, 1))
            https.return_value.getresponse.side_effect = [Reponse(corps=pdf)] * 2
            with patch.object(pa, "DELAI", -1):
                self.assertEqual(archive.demander("/web/a", limite), (None, b""))
            self.assertEqual(archive.demander("/web/a", 1000), (None, b""))

    def test_connexions_partagees_entre_les_visites(self):
        actives, sommet, verrou = [], [], threading.Lock()

        def repondre():
            with verrou:
                actives.append(1)
                sommet.append(len(actives))
            threading.Event().wait(0.01)
            with verrou:
                actives.pop()
            return Reponse()

        with patch.object(pa.http.client, "HTTPSConnection") as https, patch.object(pa, "PAUSE", 0):
            https.return_value.getresponse.side_effect = repondre
            archive = pa.Archive()
            with ThreadPoolExecutor(pa.VISITES) as pool:
                self.assertEqual(len(list(pool.map(lambda rang: archive.demander(f"/web/{rang}", 10), range(30)))), 30)
        self.assertEqual((max(sommet), https.call_count), (pa.PARALLELE, pa.PARALLELE))

    def test_connexion_gardee_et_reprise(self):
        prise = "20190110000000", COLIS, "text/html", "A", "900"
        liste = json.dumps([["timestamp", "original", "mimetype", "digest", "length"], prise]).encode()
        with patch.object(pa.http.client, "HTTPSConnection") as https, patch.object(pa.time, "sleep") as attentes, \
                patch.object(pa, "PARALLELE", 1):
            connexion = https.return_value
            connexion.getresponse.side_effect = [
                Reponse(503), Reponse(corps=b"2\n"), Reponse(corps=gzip.compress(liste)), Reponse(corps=b"[]"),
                Reponse(403), Reponse(corps=b"1"), Reponse(corps=page("Remis.")), Reponse(404),
                ConnectionResetError, *(Reponse(429) for _ in range(5)), Reponse(corps=b"tronqu"), Reponse(504), TimeoutError,
                Reponse(500), ConnectionResetError, Reponse(corps=b"900")]
            archive = pa.Archive()
            # La liste d'un site se demande par morceaux.
            morceaux = archive.questions("village.fr", pa.MOTIF)
            self.assertEqual([archive.prises(m) for m in morceaux], [[prise], []])
            compte, *listes = [a.args[1] for a in connexion.request.call_args_list[1:]]
            self.assertIn("showNumPages=true", compte)
            self.assertNotIn("filter", compte)
            for rang, demande in enumerate(listes):
                self.assertIn("filter=statuscode%3A200&filter=urlkey%3A", demande)
                self.assertTrue(demande.endswith(f"matchType=host&pageSize={pa.BLOCS}&page={rang}"))
            self.assertEqual(connexion.request.call_args.kwargs["headers"]["User-Agent"], pa.AGENT)
            self.assertEqual(archive.questions("retire.fr", pa.MOTIF), [])
            self.assertEqual([q["matchType"] for q in archive.questions(DOCS, pa.FICHIERS)], ["prefix"])
            self.assertIn("remis", archive.page("20190110000000", COLIS).texte)
            # Un refus ne coûte pas une nouvelle connexion.
            self.assertEqual(https.call_count, 1)
            self.assertIsNone(archive.page("20190110000000", COLIS))
            # Une page se demande en une fois. Une question trop lourde n'est pas répétée.
            (question,) = archive.questions(COLIS)
            for motif in ("erreur 429", "liste illisible", "délai", "délai", "ConnectionResetError"):
                with self.assertRaisesRegex(pa.Muette, motif):
                    archive.prises(question)
            self.assertEqual([a.args[0] for a in attentes.call_args_list if a.args[0] != pa.PAUSE], [10, 10, 10, 30, 120, 600, 10])
            self.assertEqual(https.call_count, 5)
            self.assertIn("matchType=exact", connexion.request.call_args.args[1])
            self.assertEqual(len(archive.questions("immense.fr", pa.MOTIF)), pa.MORCEAUX)

    def test_archive_surchargee(self):
        """Attendre son tour ne prend pas sur le temps de la visite et ne prolonge pas le passage."""
        heure, duree = [0], sum(pa.ATTENTES)

        def dormir(secondes):
            heure[0] += secondes

        with patch.object(pa.http.client, "HTTPSConnection") as https, patch.object(pa.time, "sleep", dormir), \
                patch.object(pa.time, "monotonic", lambda: heure[0]):
            https.return_value.getresponse.side_effect = lambda: Reponse(503)
            archive = pa.Archive(duree + 200)
            for fin in (duree, duree + sum(pa.ATTENTES[:-1])):
                with self.assertRaisesRegex(pa.Arretee, "503"):
                    archive.demander("/web/1", 10)
                self.assertEqual((heure[0], archive.horloge()), (fin, 0))
            heure[0] = archive.fin + pa.MAX_VISITE + 1
            with self.assertRaisesRegex(pa.Muette, pa.DUREE):
                archive.demander("/web/1", 10)
            self.assertEqual(archive.refus, {"erreur 503": 2 * len(pa.ATTENTES) + 1})
            # Après une si longue attente, la visite ne passe pas à la question suivante.
            demandes = https.return_value.request
            demandes.reset_mock()
            heure[0] = 0
            with patch.object(archive, "questions", return_value=[{}, {}]):
                self.assertEqual(pa.fouiller(archive, (DOCS, pa.FICHIERS), TOUS), ([], "erreur 503"))
            self.assertEqual(demandes.call_count, len(pa.ATTENTES) + 1)


class Releve(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.public = Path(t.name)
        for dossier in ("sites-mairies", "collecte"):
            (self.public / dossier).mkdir()
        self.sortie = self.public / "collecte/pages-archivees.json"
        # Une seule recherche à la fois, pour que leur ordre se vérifie.
        for nom, valeur in (("PUBLIC", self.public), ("RESULTAT", self.sortie), ("VISITES", 1)):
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
        # Le dossier d'un bulletin se cherche sans son année, où qu'elle soit.
        pieces += [("01001", f"https://www.village.fr/{chemin}#page=3") for chemin in (
            "uploads/2022/01/Bulletin-municipal-43.pdf", "uploads/2023/02/Bulletin-municipal-44.pdf", "Infos%202021/mars.pdf")]
        pieces += [("01001", "https://ailleurs.fr/docs/bulletin.pdf"), (None, "https://village.fr/docs/bulletin.pdf")]
        dossiers, connus = pa.dossiers_connus(pieces, hotes)
        self.assertEqual(dossiers, {"01001": {"https://village.fr/uploads/", "https://village.fr/"}, "01002": {"https://bourg.fr/"}})
        self.assertEqual({code: set(noms.values()) for code, noms in connus.items()},
                         {"01001": {frozenset({"bulletin", "municipal"}), frozenset()}, "01002": {frozenset()}})
        self.assertIn("https://village.fr/uploads/2022/01/Bulletin-municipal-43.pdf", connus["01001"])

    def test_reprise_d_un_passage_a_l_autre(self):
        def fouiller(_, question, manquants, connues=(), connus=()):
            self.assertEqual(2025 in manquants, "village" in question[0])
            self.assertEqual(connues, {"bourg.fr": {"https://bourg.fr/seniors"}, "village.fr": {"https://village.fr/ccas"}}
                             .get(question[0], ()))
            dossier = question[0].endswith("/")
            self.assertEqual(question[1:], (pa.FICHIERS,) if dossier else () if "://" in question[0] else (pa.MOTIF,))
            self.assertEqual(connus, {"https://bourg.fr/a.pdf": frozenset()} if dossier else ())
            if question[0] == "muet.fr":
                return [], "délai"
            return [{"annee": 2016, "url": "https://web.archive.org/web/20170101000000/" + question[0]}], None

        vues, releve = self.passer("2026-12-20", fouiller)
        # Les pages et les dossiers connus, ceux du registre en tête, puis les sites entiers dans le même ordre.
        self.assertEqual((sorted(vues[:2]), vues[2]), (["https://bourg.fr/", "https://bourg.fr/seniors"], "https://village.fr/ccas"))
        self.assertEqual((sorted(vues[3:5]), vues[5:]), (["bourg.fr", "muet.fr"], ["village.fr"]))
        self.assertEqual((releve["date"], releve["visites"], releve["echecs"]), ("2026-12-20", {"2026-12-20": [
            "01001", "01002", "https://bourg.fr/", "https://bourg.fr/seniors", "https://village.fr/ccas"]}, {"2026-12-20": ["01008"]}))
        self.assertEqual([(p["code"], p["annee"]) for p in releve["pistes"]], [("01001", 2016)] * 2 + [("01002", 2016)] * 3)
        # Un site muet se reprend deux jours plus tard. Un Noël publié depuis n'attend plus de lecture.
        self.assertEqual(self.passer("2026-12-21", fouiller)[0], [])
        self.ecrire("campagnes", self.fiches + [dict(code="01002", year=2016, sources=[dict(url="https://bourg.fr/ccas/")])])
        self.ecrire("sites-mairies/02", {"02001": ["https://neuf.fr", "fiche"]})
        vues, releve = self.passer("2026-12-22", lambda *_: ([], None))
        # Une page connue depuis se cherche à son tour. Le site muet passe après ceux qui attendent encore.
        self.assertEqual((vues, releve["echecs"]), (["https://bourg.fr/ccas", "neuf.fr", "muet.fr"], {}))
        self.assertEqual([p["code"] for p in releve["pistes"]], ["01001"] * 2)
        self.assertEqual(len(self.passer("2027-07-01", lambda *_: ([], None))[0]), 8)

    def test_reponse_aberrante_sans_perdre_le_passage(self):
        def fouiller(_, question, *__):
            if question[0] == "bourg.fr":
                raise ValueError("adresse invalide")
            return [], None

        vues, releve = self.passer("2026-12-20", fouiller)
        self.assertEqual((len(vues), releve["echecs"]), (6, {"2026-12-20": ["01002"]}))

    def test_ordre_echeance_et_archive_arretee(self):
        self.assertEqual(self.passer("2026-12-20", lambda *_: ([], None), limite=1)[0], ["https://bourg.fr/"])
        self.assertEqual(self.passer("2026-12-20", lambda *_: ([], None), duree=-1)[0], [])
        with patch.object(pa, "PANNE", 1):
            vues, releve = self.passer("2026-12-20", lambda *_: ([], "délai"))
        self.assertEqual((vues, releve["echecs"]), (["https://bourg.fr/seniors"], {"2026-12-20": ["https://bourg.fr/seniors"]}))
        self.assertEqual(releve["visites"], {"2026-12-20": ["https://bourg.fr/"]})


if __name__ == "__main__":
    unittest.main()
