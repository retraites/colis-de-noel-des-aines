import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/collecte"))
from archives_quotidiennes import QUOTIDIENS, lire_sommaire
from indexer_recherches import articles_municipaux, cle_url
from mairies import doit_repasser, fusionner_passage
from presse import depouiller, piste_article, simple
from lexique import piste_senior, piste_municipale
from flux_presse import articles_flux
from liens_publics import publication
from veille_ouverte import ajouter, LiensCites, requetes
import xml.etree.ElementTree as ET


class CollecteTest(unittest.TestCase):
    def test_reperage_seniors_sans_reproduire_le_resume(self):
        for titre in ("Cabas gourmands pour les anciens", "Ballotins pour les personnes de 80 ans",
                      "Boîtes de chocolats pour les résidents en EHPAD", "Coffrets remis aux gramounes"):
            self.assertTrue(piste_senior(simple(titre)))
            self.assertTrue(piste_municipale(simple(titre)))
        for titre in ("Colis à retirer en mairie", "Colis pour les moins de 68 ans",
                      "Paniers à gagner au loto des seniors", "Repas de nos anciens",
                      "Un retraité et son colis perdu", "Les seniors en haut du panier"):
            self.assertFalse(piste_senior(simple(titre)))
        indice = piste_article("https://exemple.fr/fetes", "2025", {}, "Les fêtes au village",
                               extrait="La mairie remet des cabas gourmands aux retraités.")
        self.assertTrue(indice["signalExtrait"])
        self.assertNotIn("extrait", indice)
        ambigu = piste_article("https://exemple.fr/quarante-colis-pour-les-aines", "2025",
                               {2025: {"quarante": ("34226", "Quarante")}})
        self.assertIsNone(ambigu["codePropose"])

    def test_sommaire_date_dedoublonnage_et_recherche_dans_le_resume(self):
        adresse = "https://www.leprogres.fr/archives/2025/21-12"
        article = """
          <article><a href="/societe/2025/12/21/solidarite">
          <h2>Solidarité au <em>village</em></h2>
          <span class="desc">Les aînés ont reçu un colis de Noël.</span></a></article>"""
        autre = article.replace("/12/21/", "/12/20/")
        externe = article.replace('href="/', 'href="https://ailleurs.fr/')
        lignes = list(lire_sommaire((article * 2 + autre + externe).encode(), adresse, "2025-12-21"))
        self.assertEqual(len(lignes), 1)
        url, titre, date, extrait = lignes[0]
        piste = piste_article(url, date, {2025: {}}, titre, date, extrait)
        self.assertEqual(piste["intitule"], "Solidarité au village")
        self.assertEqual(piste["datePublication"], "2025-12-21")
        self.assertIsNone(piste["codePropose"])
        self.assertNotIn("extrait", piste)
        with self.assertRaises(ValueError):
            lire_sommaire(b"<html>Page indisponible</html>", adresse, date)

    def test_reprise_numero_clos_sans_lecture_reseau(self):
        ed = "Le Progrès"
        index = QUOTIDIENS[ed]
        jour = dt.date(2025, 12, 21)
        options = SimpleNamespace(date=dt.date(2026, 12, 7), depuis=jour, jusquau=jour,
                                  reprendre_erreurs=False)
        edition = {"archives": [{"editeur": ed, "url": index + "/2025/21-12",
                                 "etat": "lu", "date": "2025-12-22"}]}
        with patch("presse.politique", side_effect=AssertionError("requête superflue")):
            with tempfile.TemporaryDirectory() as dossier:
                self.assertEqual(depouiller(ed, index, edition, {}, options, Path(dossier)),
                                 (ed, [], 1, None))

    def test_lien_partage_conserve_son_identifiant_de_document(self):
        def passage(code, url):
            return {"code": code, "site": "https://mairie.fr", "pistes": [
                {"url": url, "titre": "Colis des aînés", "date": "2025-12-23"}]}
        url = "https://mairie.fr/article?id=25"
        resultats = articles_municipaux(
            [passage("01001", url), passage("01002", url + "&utm_source=rss#actu"),
             passage("01001", url.replace("=25", "=26"))],
            {"01001": "A", "01002": "B"},
        )
        self.assertEqual(len(resultats), 2)
        self.assertIsNone(resultats[cle_url(url)]["code"])
        self.assertEqual(resultats[cle_url(url.replace("=25", "=26"))]["commune"], "A")

    def test_panne_transitoire_conserve_la_lecture_et_peut_etre_retentee(self):
        ancien = {"date": "2026-10-05", "etat": "parcouru", "examines": 8,
                  "pistes": [{"url": "https://mairie.fr/noel"}]}
        nouveau = {"date": "2026-12-01", "etat": "indisponible", "examines": 0, "pistes": []}
        passage = fusionner_passage(ancien, nouveau)
        self.assertEqual(passage["pistes"], ancien["pistes"])
        self.assertEqual(passage["etat"], "parcouru")
        self.assertEqual(passage["date"], ancien["date"])
        self.assertFalse(doit_repasser(passage, dt.date(2026, 12, 2), 30))
        self.assertTrue(doit_repasser(passage, dt.date(2026, 12, 3), 30))

    def test_permalien_pour_chaque_reseau_et_profils_exclus(self):
        liens = {
            "x": "https://twitter.com/ville/status/12345",
            "instagram": "https://www.instagram.com/mairie/reel/A1-b/",
            "threads": "https://threads.net/@mairie/post/A1-b",
            "linkedin": "https://fr.linkedin.com/posts/mairie_action-activity-1234567890123456789-abc",
            "reddit": "https://old.reddit.com/r/france/comments/123abc/colis",
            "youtube": "https://youtu.be/01234567890",
            "facebook": "https://m.facebook.com/permalink.php?story_fbid=123&id=456",
            "tiktok": "https://www.tiktok.com/@mairie/video/1234",
            "dailymotion": "https://dai.ly/x12ab",
            "bluesky": "https://bsky.app/profile/mairie.example/post/2abc",
            "mastodon": "https://piaille.fr/@ville/12345",
            "vimeo": "https://vimeo.com/12345",
            "peertube": "https://framatube.org/w/1234567890123456789012",
            "soundcloud": "https://soundcloud.com/radio-ville/colis-des-aines",
            "flickr": "https://www.flickr.com/photos/ville/12345/",
        }
        for reseau, url in liens.items():
            with self.subTest(reseau=reseau):
                self.assertEqual(publication(url)[0], reseau)
        for url in ["https://x.com/ville", "https://instagram.com/ville/", "https://reddit.com/r/ville",
                    "https://www.linkedin.com/company/ville/", "https://mastodon.social/@mairie",
                    "https://facebook.com/sharer/sharer.php?u=article", "https://x.com.example.org/ville/status/123"]:
            self.assertIsNone(publication(url))
        self.assertEqual(cle_url(liens["x"]), cle_url("https://x.com/i/status/12345?utm_source=ville"))
        self.assertEqual(cle_url(liens["threads"]), cle_url("https://www.threads.com/@mairie/post/A1-b/"))
        self.assertEqual(cle_url(liens["facebook"]), cle_url("https://www.facebook.com/456/posts/123"))

    def test_publication_mieux_documentee_et_source_hors_repertoire(self):
        donnees = {}
        index = {"plateforme": "x", "url": "https://twitter.com/ville/status/12345", "titre": "Colis des aînés",
                 "editeur": "Ville", "annee": None, "lecture": "index"}
        ajouter(donnees, index)
        ajouter(donnees, {**index, "url": "https://x.com/ville/status/12345", "reference": "https://mairie.fr/actualite",
                          "date": "2015-12-19", "lecture": "citation"})
        self.assertEqual(len(donnees), 1)
        self.assertEqual(donnees["x/12345"]["url"], index["url"])
        self.assertEqual(donnees["x/12345"]["annee"], 2015)
        self.assertEqual(donnees["x/12345"]["lecture"], "citation")
        media = {"url": "https://titre-inconnu.example/article.pdf", "titre": "La presse à Noël", "editeur": "Journal", "lecture": "index"}
        ajouter(donnees, media)
        self.assertIsNone(donnees[media["url"]]["annee"])
        self.assertEqual(donnees[media["url"]]["canal"], "presse")
        self.assertEqual(list(requetes(["colis"], ["presse"])), [("presse", "colis")])

    def test_flux_atom_historique_et_liens_integres(self):
        doc = ET.fromstring('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Colis des aînés</title>'
                            '<link href="/journal/colis"/><published>1996-12-15T12:00:00Z</published></entry></feed>')
        url, titre, date, extrait = next(articles_flux(doc, "https://editeur.example/atom"))
        p = piste_article(url, None, {}, titre, date, extrait)
        self.assertEqual(p["anneeIndex"], 1996)
        self.assertIsNone(p["codePropose"])
        liens = LiensCites()
        liens.feed('<a href="https://instagram.com/mairie">Profil</a><blockquote data-instgrm-permalink="https://instagram.com/p/ABC/"></blockquote>'
                   '<iframe src="https://www.facebook.com/plugins/post.php?href=https%3A%2F%2Fwww.facebook.com%2Fmairie%2Fposts%2F123"></iframe>')
        self.assertEqual(liens.urls, {"https://instagram.com/p/ABC/", "https://www.facebook.com/mairie/posts/123"})


if __name__ == "__main__":
    unittest.main()
