import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/collecte"))
from archives_quotidiennes import QUOTIDIENS, lire_sommaire
from indexer_recherches import articles_municipaux, cle_url
import mairies
from mairies import doit_repasser, fusionner_passage
from presse import depouiller, piste_article, simple
from lexique import piste_senior, piste_municipale
import flux_presse
from flux_presse import articles_flux
from liens_publics import RESERVES, publication, reservee
import veille_ouverte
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



    def test_journaux_hors_du_releve_automatique(self):
        self.assertTrue(all(reservee("https://www." + r + "/a") for r in RESERVES))
        self.assertFalse(reservee("https://www.exemple-dna.fr/a"))
        titres = {"https://www.gazette.exemple.fr": "Gazette", **{"https://www." + r: r for r in RESERVES}}
        visites = []
        def lire_titre(titre, *_):
            visites.append(titre["accueil"])
            return {"accueil": titre["accueil"], "date": "2025-12-20"}, {}
        with (tempfile.TemporaryDirectory() as d,
              patch.object(flux_presse, "PUBLIC", Path(d)), patch.object(flux_presse, "ROOT", Path(d)),
              patch.object(flux_presse, "repertoire", return_value=(titres, [])),
              patch.object(flux_presse, "depouiller", side_effect=lire_titre)):
            (Path(d) / "data").mkdir()
            (Path(d) / "data/flux-presse.json").write_text("[]")
            flux_presse.collecter_flux(dt.date(2025, 12, 20), {}, 50, 1, sortie=Path(d) / "flux.json")
        self.assertEqual(visites, ["https://www.gazette.exemple.fr"])
        pistes = {u: {"canal": "presse", "url": u, "titre": "Colis"} for u in titres}
        with tempfile.TemporaryDirectory() as d, patch.object(veille_ouverte, "PUBLIC", Path(d)):
            (Path(d) / "collecte").mkdir()
            (Path(d) / "collecte/mairies.json").write_text("[]")
            self.assertEqual(list(veille_ouverte.sources_citations(pistes)), ["https://www.gazette.exemple.fr"])

    def test_compte_personnel_non_recopie(self):
        message = {"url": "https://piaille.fr/@particulier/12345", "visibility": "public",
                   "content": "<p>La mairie remet les colis de Noël aux aînés</p>",
                   "created_at": "2025-12-20T10:00:00Z", "account": {"acct": "particulier"}}
        with patch.object(veille_ouverte, "lire_public", return_value=json.dumps([message]).encode()):
            (piste,), total = veille_ouverte.mastodon("https://piaille.fr/api")
        self.assertEqual((piste["editeur"], total), ("Auteur à vérifier", 1))
        self.assertNotIn("particulier", piste["titre"])


class MairiesTest(unittest.TestCase):
    """Sites simulés. Aucun accès réseau."""
    SITE = "https://www.village.fr/"
    INDEX = (b'<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
             b"<sitemap><loc>https://www.village.fr/page-sitemap.xml</loc></sitemap>"
             b"<sitemap><loc>https://www.village.fr/author-sitemap.xml</loc></sitemap>"
             b"<sitemap><loc>https://ailleurs.fr/sitemap.xml</loc></sitemap>"
             b"<sitemap><loc>https://www.village.fr/post-sitemap.xml</loc></sitemap></sitemapindex>")
    PLAN = ('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            "<url><loc>https://www.village.fr/actualites/colis-de-no%C3%ABl-des-a%C3%AEn%C3%A9s-2023/</loc><lastmod>2026-02-01</lastmod></url>"
            "<url><loc>https://village.fr/2021/12/colis-du-ccas/15</loc></url>"
            "<url><loc>https://www.village.fr/ccas/colis-de-noel.html</loc></url>"
            "<url><loc>https://www.village.fr/colis-suspect</loc></url>"
            "<url><loc>https://ailleurs.fr/colis-de-noel-des-aines</loc></url>"
            "<url><loc>https://www.village.fr/repas-des-aines</loc></url></urlset>").encode()

    def visiter(self, reponses):
        lus = []

        def lire(url, maximum):
            lus.append(url.partition("?")[0])
            r = reponses.get(lus[-1], mairies.urllib.error.HTTPError(url, 404, "", {}, None))
            if isinstance(r, Exception):
                raise r
            return r, {}, url
        with patch.object(mairies, "lire", side_effect=lire), patch.object(mairies.time, "sleep"):
            return mairies.interroger(("01001", self.SITE)), lus

    def test_plan_du_site_quand_la_recherche_wordpress_est_absente(self):
        robots = "https://www.village.fr/robots.txt"
        r, lus = self.visiter({robots: b"Sitemap: https://www.village.fr/plan.xml",
                               "https://www.village.fr/plan.xml": self.INDEX,
                               "https://www.village.fr/post-sitemap.xml": self.PLAN,
                               "https://www.village.fr/page-sitemap.xml": b"<urlset/>"})
        self.assertEqual((r["etat"], r["examines"]), ("parcouru", 5))
        self.assertEqual([(p["titre"], p["annee"], p["date"]) for p in r["pistes"]],
                         [("colis de noel des aines 2023", 2023, None), ("colis du ccas", 2021, None),
                          ("colis de noel", None, None)])
        # Les actualités passent avant les pages. Ni auteurs, ni autre site.
        self.assertEqual(lus[2:], ["https://www.village.fr/plan.xml", "https://www.village.fr/post-sitemap.xml",
                                   "https://www.village.fr/page-sitemap.xml"])
        file = articles_municipaux([r], {"01001": "Village"})
        self.assertEqual([(a["annee"], a["code"], a["statut"]) for a in file.values()],
                         [(2023, "01001", "a_lire"), (2021, "01001", "a_lire"), (None, "01001", "a_lire")])

    def test_refus_du_site_et_plan_illisible(self):
        robots, plan = "https://www.village.fr/robots.txt", "https://www.village.fr/sitemap.xml"
        erreur = mairies.urllib.error.HTTPError
        r, lus = self.visiter({robots: erreur(robots, 403, "", {}, None), plan: self.PLAN})
        self.assertEqual((r["etat"], lus), ("acces_restreint", [robots]))
        r, lus = self.visiter({robots: b"User-agent: *\nDisallow: /", plan: self.PLAN})
        self.assertEqual((r["etat"], r["pistes"], lus), ("acces_restreint", [], [robots]))
        # La recherche est interdite, le plan ne l'est pas.
        r, _ = self.visiter({robots: b"User-agent: *\nDisallow: /wp-json/", plan: self.PLAN})
        self.assertEqual((r["etat"], len(r["pistes"])), ("parcouru", 3))
        for contenu in (b"<html></html>", b'<!DOCTYPE x [<!ENTITY a "b">]><urlset/>', b"pas du xml"):
            r, _ = self.visiter({robots: b"", plan: contenu})
            self.assertEqual((r["etat"], r["pistes"]), ("format_non_lisible", []))
        recherche = "https://www.village.fr/wp-json/wp/v2/posts"
        r, lus = self.visiter({robots: b"", recherche: erreur(recherche, 503, "", {}, None), plan: self.PLAN})
        self.assertEqual((r["etat"], plan in lus), ("indisponible", False))

    def test_echeance_sans_perdre_les_sites_restants(self):
        with tempfile.TemporaryDirectory() as dossier:
            racine = Path(dossier)
            (racine / "public/donnees/sites-mairies").mkdir(parents=True)
            (racine / "public/donnees/collecte").mkdir()
            for nom in ("campagnes", "marches"):
                (racine / f"public/donnees/{nom}.json").write_text("[]")
            (racine / "public/donnees/sites-mairies/01.json").write_text(
                '{"01001": ["https://a.fr/", ""], "01002": ["https://b.fr/", ""]}')
            sortie = racine / "public/donnees/collecte/mairies.json"
            horloge = iter([0, 1, 100])

            def visite(item):
                raise RuntimeError("réponse aberrante")
            options = SimpleNamespace(limite=10, parallele=1, renouveler_apres=30, duree=60)
            with patch.object(mairies, "ROOT", racine), patch.object(mairies, "RESULTAT", sortie), \
                    patch.object(mairies, "interroger", side_effect=visite), \
                    patch.object(mairies.time, "monotonic", side_effect=lambda: next(horloge)), patch("builtins.print"):
                mairies.collecter(options)
            self.assertEqual([r["etat"] for r in mairies.json.loads(sortie.read_text())], ["format_non_lisible"])


if __name__ == "__main__":
    unittest.main()
