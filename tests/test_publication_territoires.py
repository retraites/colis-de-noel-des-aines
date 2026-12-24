"""Découverte, lecture de la pièce et changements admissibles du catalogue."""
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch

from scripts import editions_territoires as edition
from scripts import territoires_valides as tv


class PublicationTerritoriale(unittest.TestCase):
    def setUp(self):
        rep = tempfile.TemporaryDirectory()
        self.addCleanup(rep.cleanup)
        self.public = Path(rep.name)
        self.dossier = self.public / "territoires-valides"
        (self.public / "sites-mairies").mkdir()
        self.ecrire("sites-mairies/01", {"01001": ["https://mairie.example/"],
                                         "01002": ["https://commune-nouvelle.example/"]})
        self.ecrire("millesimes-communes", {"2025":{"total":1}, "2026":{"total":1}})
        self.ecrire("communes", [["01002", "Commune nouvelle", "01"]])
        self.ecrire("variations-communes", {"2025":{"supprimer":["01002"], "inscrire":[["01001","Village","01"]]}})
        self.ecrire("campagnes", [])
        self.ecrire("territoires", [])
        self.avis = dict(code="01001", annee=2025, etat="annonce", organisme="ccas",
                         source="https://mairie.example/actualites/colis-de-noel/", page=0)
        self.bilan = dict(self.avis, source="https://mairie.example/medias/MM19.pdf", page=8, etat="remise")
        # Au 1er janvier 2026, le village a laissé place à la commune nouvelle.
        self.nouvelle = dict(self.bilan, code="01002", annee=2026,
                             source="https://commune-nouvelle.example/medias/B1.pdf")

    def ecrire(self, nom, contenu):
        (self.public / (nom + ".json")).write_text(json.dumps(contenu))

    def test_decouverte_avec_un_seul_justificatif_public(self):
        for etat in ("remise", "partielle"):
            c = []
            d = dict(self.bilan, etat=etat)
            self.assertEqual(tv.integrer([d], [], c, self.public), [d])
            self.assertEqual(len(c), 1)
            self.assertEqual(c[0]["stage"], "distribue")
            self.assertEqual(c[0]["city"], "Village")
            self.assertEqual(c[0]["sources"][0]["url"], self.bilan["source"] + "#page=8")
            self.assertEqual("partielle" in c[0]["title"], etat == "partielle")
            self.assertNotIn("alimentaire", c[0]["note"])
            for champ in ("amount", "unit", "tax", "q"):
                self.assertIsNone(c[0][champ])

    def test_annonce_puis_remise_preserve_fiche_et_sources(self):
        c = []
        self.assertEqual(edition.preparer([self.avis], self.dossier, self.public), 1)
        avis = tv.appliquer(c, self.dossier, self.public)
        self.assertEqual(avis, [self.avis])
        self.assertEqual(c[0]["stage"], "annonce")
        self.ecrire("campagnes", c)
        self.ecrire("territoires", avis)
        self.assertEqual(edition.preparer([self.avis], self.dossier, self.public), 0)
        self.assertEqual(edition.preparer([self.bilan], self.dossier, self.public), 1)
        actuelles = []
        nouveaux = tv.appliquer(actuelles, self.dossier, self.public)
        self.assertEqual(nouveaux, [self.bilan])
        self.assertEqual(len(actuelles), 1)
        self.assertEqual(actuelles[0]["id"], c[0]["id"])
        self.assertEqual(actuelles[0]["stage"], "distribue")
        self.assertEqual(len(actuelles[0]["sources"]), 2)
        self.assertEqual(edition.selection([self.avis], nouveaux, actuelles, self.public), [])
        self.assertEqual(edition.selection([self.bilan], nouveaux, actuelles, self.public), [])
        self.assertEqual(tv.valider(self.bilan, actuelles, self.public), self.bilan)

    def test_precision_relue_identique_apres_ajout_ou_reconstruction(self):
        # Le robot ajoute au registre publié. La reconstruction repart des constats.
        # Un écart entre les deux bloquerait toutes ses publications.
        renvoi = dict(url="https://mairie.example/medias/MM18.pdf#page=4", title="Bulletin municipal",
                      publisher="Ville de Village", date=None, locator="Page 4.")
        relue = dict(eligibility="Habitants de 75 ans et plus.", note="Retrait le 12 décembre.", sources=[renvoi])
        with patch.object(tv, "precisions", return_value={"01001-2025-colis-de-noel-des-aines": relue}):
            publiees = []
            avis = tv.integrer([self.avis], [], publiees, self.public)
            fiche = publiees[0]
            self.assertEqual((fiche["stage"], fiche["eligibility"], fiche["note"]),
                             ("annonce", relue["eligibility"], relue["note"]))
            self.assertEqual([s["url"] for s in fiche["sources"]], [self.avis["source"], renvoi["url"]])
            self.assertEqual(edition.preparer([self.avis], self.dossier, self.public), 1)
            self.ecrire("campagnes", publiees)
            self.ecrire("territoires", avis)
            self.assertEqual(edition.preparer([self.bilan], self.dossier, self.public), 1)
            constats = tv.integrer([self.bilan], avis, publiees, self.public)
            reconstruites = []
            self.assertEqual(tv.appliquer(reconstruites, self.dossier, self.public), constats)
        self.assertEqual(reconstruites, publiees)
        self.assertEqual((fiche["stage"], fiche["eligibility"]), ("distribue", relue["eligibility"]))
        self.assertTrue(fiche["note"].startswith(tv.NOTES["remise"]))
        self.assertIn(relue["note"], fiche["note"])
        self.assertEqual(len(fiche["sources"]), 3)
        self.assertEqual(relue["sources"], [renvoi])

    def test_precisions_non_conformes_refusees(self):
        for p in ({}, {"amount": 10}, {"note": "Total sur plusieurs saisons."}, {"sources": [{"url": "https://a.example/"}]}):
            with (self.subTest(p), patch.object(tv, "lire", return_value={"01001-2025-colis-de-noel-des-aines": p}),
                  self.assertRaises(ValueError)):
                tv.precisions.__wrapped__()

    def test_precisions_reprises_par_le_registre_publie(self):
        fiches = {c["id"]: c for c in tv.lire(tv.PUBLIC / "campagnes.json")}
        for identifiant, p in tv.precisions().items():
            with self.subTest(identifiant):
                fiche = fiches[identifiant]
                self.assertEqual(fiche["eligibility"], p.get("eligibility"))
                self.assertIn(p.get("note", ""), fiche["note"])
                self.assertLessEqual({s["url"] for s in p.get("sources", [])}, {s["url"] for s in fiche["sources"]})

    def test_piece_ecartee_a_la_relecture(self):
        # La fiche corrigée ne cite plus la pièce. Le robot la croirait nouvelle.
        article = dict(self.avis, etat="remise", source="https://journal-local.fr/village/services-aux-seniors/")
        with patch.object(tv, "ecartees", return_value={("01001", 2025, tv._adresse(article["source"]))}):
            for lien in (article["source"], "https://www.journal-local.fr/village/services-aux-seniors",
                         "https://web.archive.org/web/20251216101500/" + article["source"]):
                with self.subTest(lien=lien), self.assertRaisesRegex(ValueError, "écartée"):
                    tv.valider(dict(article, source=lien), [], self.public)
            c = []
            connus = tv.integrer([self.avis], [], c, self.public)
            self.assertEqual(edition.selection([article], connus, c, self.public), [])
            # Une autre pièce, ou la même pour un autre Noël, reste admise.
            self.assertEqual(edition.selection([self.bilan], connus, c, self.public), [self.bilan])
            suivant = dict(article, annee=2024)
            self.assertEqual(edition.selection([suivant], connus, c, self.public), [suivant])

    def test_piece_ecartee_pour_plusieurs_noels(self):
        # Le bulletin raconte Noël 2022. Il avait été lu pour 2021, puis pour 2023.
        examen = dict(code="01001", annee=2021, anneesEcartees=[2023], statut="ecarte",
                      url="https://www.mairie.example/medias/B32.pdf")
        self.ecrire("examens", [examen, dict(examen, annee=2019, statut="a_recouper")])
        with patch.object(tv, "EXAMENS", self.public / "examens.json"):
            self.assertEqual(tv.ecartees.__wrapped__(),
                             {("01001", annee, "mairie.example/medias/B32.pdf") for annee in (2021, 2023)})

    def test_aucune_fiche_publiee_ne_cite_une_piece_ecartee(self):
        citees = {(c["code"], c["year"], tv._adresse(s["url"]))
                  for c in tv.lire(tv.PUBLIC / "campagnes.json") for s in c["sources"]}
        self.assertTrue(tv.ecartees())
        self.assertEqual(tv.ecartees() & citees, set())

    def test_indice_public_non_municipal_puis_remise(self):
        piste = dict(self.avis, etat="indice", source="https://presse-regionale.fr/reportages/decembre-2025")
        c = []
        avant = tv.integrer([piste], [], c, self.public)
        self.assertEqual(c[0]["stage"], "indice")
        self.assertEqual(c[0]["sources"][0]["publisher"], "presse-regionale.fr")
        self.assertIsNone(c[0]["amount"])
        self.assertIsNone(c[0]["q"])
        self.assertEqual(edition.selection([piste], avant, c, self.public), [])
        for lien in ["https://127.0.0.1/indice", "https://service.local/indice",
                     "https://bit.ly/serie", "https://exemple.fr/archive.zip", "https://exemple.fr/secret",
                     "https://journal.fr/avis?contact=a@b.fr", "https://journal.fr/"]:
            self.assertEqual(edition.selection([dict(piste,source=lien)], [], [], self.public), [])
        apres = tv.integrer([self.bilan], avant, c, self.public)
        self.assertEqual((len(c), c[0]["stage"], len(c[0]["sources"])), (1, "distribue", 2))
        self.assertEqual(edition.selection([piste], apres, c, self.public), [])

    def test_presse_et_tiers_pour_tous_les_etats(self):
        presse = dict(self.avis, source="https://presse-regionale.fr/village/les-aines-recoivent-leur-colis_1234")
        for etat, stage in (("annonce", "annonce"), ("partielle", "distribue"), ("remise", "distribue")):
            for d in (dict(presse, etat=etat),
                      dict(presse, etat=etat, source="https://presse-regionale.fr/pdf/edition-locale.pdf", page=12)):
                c = []
                with self.subTest(d=d):
                    self.assertEqual(tv.integrer([d], [], c, self.public), [d])
                    source = c[0]["sources"][0]
                    self.assertEqual((c[0]["stage"], source["publisher"]), (stage, "presse-regionale.fr"))
                    self.assertEqual(source["locator"], "Page 12." if d["page"] else "Publication en ligne.")
        # Le site de la commune garde son nom. Celui d'une autre commune reste écarté.
        c = []
        tv.integrer([dict(self.avis, etat="remise")], [], c, self.public)
        self.assertEqual([c[0]["sources"][0][k] for k in ("publisher", "locator")],
                         ["Ville de Village", "Publication municipale."])
        for lien in ("https://commune-nouvelle.example/actualites/colis/", "https://bit.ly/serie",
                     "https://journal.fr/archive.zip", "https://journal.fr/fiche.json", "https://journal.fr/",
                     "https://journal.fr/s/partage", "https://journal.fr/" + "a1" * 16,
                     "https://journal.fr/session/bearer-1", "https://journal.fr/01%2023%2045%2067%2089",
                     "https://journal.fr/colis%E2%80%8Dde-noel", "https://journal.fr/colis%EF%BC%9Fde-noel"):
            for etat in ("annonce", "remise"):
                with self.subTest(lien=lien), self.assertRaises(ValueError):
                    tv.valider(dict(presse, etat=etat, source=lien), [], self.public)

    def test_copie_archivee_d_une_page_disparue(self):
        """L'adresse d'origine suit les règles habituelles. La fiche donne la date de la copie."""
        archive, page = "https://web.archive.org/web/20260114093000", self.avis["source"]
        for d, source, editeur, repere in (
                (self.avis, archive + "/" + page, "Ville de Village",
                 "Publication municipale. Copie archivée du 14 janvier 2026."),
                (self.bilan, archive + "if_/" + self.bilan["source"], "Ville de Village",
                 "Page 8. Copie archivée du 14 janvier 2026."),
                (dict(self.avis, etat="indice"), "https://web.archive.org/web/20251201000000/https://presse-regionale.fr/colis?id=12",
                 "presse-regionale.fr", "Publication en ligne. Copie archivée du 1er décembre 2025.")):
            d, c = dict(d, source=source), []
            with self.subTest(source=source):
                self.assertEqual(tv.integrer([d], [], c, self.public), [d])
                self.assertEqual([c[0]["sources"][0][k] for k in ("url", "publisher", "locator")],
                                 [tv.lien(d), editeur, repere])
        # Ni le site d'une autre commune, ni une date approchée, ni une archive qui cache l'adresse d'origine.
        for source in (archive + "/https://commune-nouvelle.example/actualites/colis/", archive + "/https://mairie.example/",
                       archive + "/https://mairie.example/secret/colis/", archive + "/mairie.example/actualites/colis/",
                       archive + "/http://mairie.example/actualites/colis/", archive + "/" + archive + "/" + page,
                       archive + "id_/" + page, "https://web.archive.org/web/2026/" + page,
                       "https://web.archive.org/web/20261301093000/" + page, "https://web.archive.org/web/20241231235959/" + page,
                       "https://web.archive.org/save/mairie.example/actualites/colis/", "https://archive.ph/AbCd1",
                       archive + "/https://data.megalis.bretagne.bzh/OpenData/210100019/Deliberation/2025/1/" + "a" * 64 + ".pdf"):
            for d in (self.avis, dict(self.avis, etat="indice"), self.bilan):
                with self.subTest(source=source), self.assertRaises(ValueError):
                    tv.valider(dict(d, source=source), [], self.public)

    def test_page_designee_par_un_parametre(self):
        for lien in ("https://panneaux.fr/ville/1234-village?panneau=56789", "https://mairie.example/spip.php?article123",
                     "https://mairie.example/?p=123", "https://mairie.example/lire?file=files/vie-locale/colis",
                     "https://mairie.example/index.php?option=com_content&view=article&id=12%3Acolis-des-a%C3%AEn%C3%A9s",
                     "https://mairie.example/actualites?uid=12&cHash=" + "a1" * 16):
            d, c = dict(self.avis, source=lien, etat="remise"), []
            with self.subTest(lien=lien):
                self.assertEqual(tv.integrer([d], [], c, self.public), [d])
                self.assertEqual(c[0]["sources"][0]["url"], lien)
        for suite in ("", "page=2", "a=1&start=20", "utm_source=lettre", "fbclid=1", "token=1", "cle=" + "a1" * 16,
                      "mail=a@b.fr", "mail=a%40b.fr", "tel=0601020304", "tel=06.01.02%2003%2004", "url=https://a.fr",
                      "url=https%3A%2F%2Fa.fr", "a=<b>", "a=%3Cb%3E", "a=../b", "a=%2e%2e", "a=%0A", "a=%25C3", "a=%E9",
                      "1=a", "a=1&&b=2", "session=1", "%61=1", "a=" + "b" * 201):
            with self.subTest(suite=suite), self.assertRaises(ValueError):
                tv.valider(dict(self.avis, source="https://panneaux.fr/ville/village?" + suite), [], self.public)
        # Un fichier se cite sans paramètre.
        with self.assertRaises(ValueError):
            tv.valider(dict(self.bilan, source=self.bilan["source"] + "?v=2"), [], self.public)

    def test_une_campagne_preparee_ou_commune_au_ccas_devient_une_remise(self):
        for stage in ("indice", "annonce", "prepare", "achete", "inconnu"):
            for org in ("Ville de Village", "CCAS de Village", "Ville et CCAS de Village",
                        "Commission d’action sociale de Village", "Conseil municipal de Village"):
                c = []
                tv.integrer([self.avis], [], c, self.public)
                c[0].update(stage=stage, org=org, note="Délibération de décembre.")
                with self.subTest(stage=stage, org=org):
                    self.assertEqual(tv.integrer([self.bilan], [], c, self.public), [self.bilan])
                    self.assertEqual((len(c), c[0]["stage"], c[0]["org"]), (1, "distribue", org))
                    self.assertIn("Délibération de décembre.", c[0]["note"])
        for modification in (dict(stage="distribue"), dict(org="Amicale de Village"), dict(org=None),
                             dict(family="solidaire"), dict(note="Total sur plusieurs saisons")):
            c = []
            tv.integrer([self.avis], [], c, self.public)
            c[0].update(modification)
            with self.subTest(modification=modification), self.assertRaises(ValueError):
                tv.valider(self.bilan, c, self.public)
        # Une annonce du CCAS, puis une remise relatée par la mairie.
        self.assertTrue(tv.progression(self.avis, dict(self.bilan, organisme="commune")))
        self.assertFalse(tv.progression(self.avis, dict(self.bilan, organisme="autre")))

    def test_proteger_le_budget_et_les_quantites_annoncees(self):
        c = []
        tv.integrer([self.avis], [], c, self.public)
        c[0].update(amount=3500, amountKind="budget", tax="HT")
        for autre in ([dict(c[0], q=100)], [dict(c[0], org="Comité des fêtes de Village")], c * 2):
            avant = deepcopy(autre)
            self.assertEqual(edition.selection([self.bilan], [], autre, self.public), [])
            self.assertEqual(autre, avant)
        tv.integrer([self.bilan], [], c, self.public)
        self.assertEqual((c[0]["amount"], c[0]["amountKind"], c[0]["tax"]), (3500,"budget","HT"))

    def test_ambiguite_et_liens_non_admissibles(self):
        self.assertEqual(edition.selection([self.bilan, self.avis], [], [], self.public), [])
        for delta in (dict(code="01002"), dict(annee=2003), dict(annee=2025.0), dict(page=True),
                      dict(page=0), dict(page=10000), dict(etat="absence"), dict(etat="attendre"),
                      dict(montant=150), dict(auteur="privé"), dict(organisme="association"),
                      dict(source="https://tiers.example/bulletin.pdf"), dict(source="https://127.0.0.1/p.pdf"),
                      dict(source="https://mairie.example/../secret.pdf"),
                      dict(source="https://mairie.example/secret.pdf?token=test"),
                      dict(source="https://mairie.example/nom%40exemple.fr.pdf"),
                      dict(source="https://mairie.example/0601020304.pdf")):
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                tv.valider(dict(self.bilan, **delta), [], self.public)

    def test_toutes_les_annees_de_noel(self):
        for d in (dict(self.bilan, annee=2004), dict(self.bilan, annee=2023), self.nouvelle):
            self.assertEqual(tv.valider(d, [], self.public), d)
        prochaine = datetime.now(timezone.utc).year + 1
        for d in (dict(self.bilan, annee=2003), dict(self.nouvelle, annee=prochaine)):
            with self.subTest(d=d), self.assertRaises(ValueError):
                tv.valider(d, [], self.public)
        # La borne suit l'horloge UTC, sans millésime figé dans le code.
        with patch.object(tv, "datetime") as horloge:
            horloge.now.return_value = datetime(2025, 12, 31, tzinfo=timezone.utc)
            with self.assertRaises(ValueError):
                tv.valider(self.nouvelle, [], self.public)
            self.assertEqual(tv.valider(self.bilan, [], self.public), self.bilan)
            horloge.now.assert_called_with(timezone.utc)

    def test_commune_au_millesime_de_son_noel(self):
        for annee, codes in ((2004, ["01001"]), (2025, ["01001"]), (2026, ["01002"]), (2099, ["01002"])):
            self.assertEqual(list(tv.communes(self.public, annee)), codes)
        for d in (dict(self.bilan, annee=2026), dict(self.nouvelle, annee=2025)):
            with self.subTest(d=d), self.assertRaises(ValueError):
                tv.valider(d, [], self.public)
        c = []
        self.assertEqual(tv.integrer([self.nouvelle, self.bilan], [], c, self.public), [self.bilan, self.nouvelle])
        self.assertEqual([(f["id"], f["city"], f["year"]) for f in c],
                         [("01002-2026-colis-de-noel-des-aines", "Commune nouvelle", 2026),
                          ("01001-2025-colis-de-noel-des-aines", "Village", 2025)])

    def test_millesime_incomplet(self):
        self.ecrire("millesimes-communes", {"2025":{"total":2}, "2026":{"total":1}})
        for annee in (2004, 2025):
            with self.subTest(annee=annee), self.assertRaisesRegex(ValueError, "Millésime communal incomplet"):
                tv.valider(dict(self.bilan, annee=annee), [], self.public)
        self.assertEqual(tv.valider(self.nouvelle, [], self.public), self.nouvelle)
        # Au-delà du dernier millésime, son total reste contrôlé.
        self.ecrire("millesimes-communes", {"2025":{"total":1}, "2026":{"total":2}})
        with self.assertRaisesRegex(ValueError, "Millésime communal incomplet"):
            tv.communes(self.public, 2099)

    def test_deux_noels_d_une_meme_commune_coexistent(self):
        ancien = dict(self.bilan, annee=2023, source="https://mairie.example/medias/MM11.pdf")
        avis = dict(self.avis, annee=2024)
        self.assertEqual(edition.selection([self.bilan, avis, ancien], [], [], self.public), [ancien, avis, self.bilan])
        c = []
        connus = tv.integrer([self.bilan, avis, ancien], [], c, self.public)
        self.assertEqual(connus, [ancien, avis, self.bilan])
        self.assertEqual([tv.valider(d, c, self.public) for d in connus], connus)
        self.assertEqual([(f["id"], f["year"], f["stage"], f["sources"][0]["title"]) for f in c],
                         [("01001-2025-colis-de-noel-des-aines", 2025, "distribue", "Remise documentée · Noël 2025"),
                          ("01001-2024-colis-de-noel-des-aines", 2024, "annonce", "Distribution annoncée · Noël 2024"),
                          ("01001-2023-colis-de-noel-des-aines", 2023, "distribue", "Remise documentée · Noël 2023")])
        # Une remise ne prolonge que l'annonce du même Noël.
        suite = dict(self.bilan, annee=2024, source="https://mairie.example/medias/MM15.pdf")
        self.assertTrue(tv.progression(avis, suite))
        self.assertFalse(tv.progression(avis, self.bilan))
        self.assertEqual(edition.selection([suite, self.bilan, ancien], connus, c, self.public), [suite])
        self.assertEqual(tv.integrer([suite], connus, c, self.public), [ancien, suite, self.bilan])
        self.assertEqual([(f["year"], f["stage"], len(f["sources"])) for f in c],
                         [(2025, "distribue", 1), (2024, "distribue", 2), (2023, "distribue", 1)])

    def test_homonymes_dans_un_ordre_unique(self):
        """Le registre ne dépend pas du lot où deux communes de même nom sont arrivées."""
        self.ecrire("communes", [["01002", "Commune nouvelle", "01"], ["01003", "Village", "01"]])
        self.ecrire("millesimes-communes", {"2025":{"total":2}, "2026":{"total":2}})
        homonyme = dict(self.avis, code="01003", source="https://journal-local.fr/colis")
        ensemble, par_lots = [], []
        connus = tv.integrer([self.avis, homonyme], [], ensemble, self.public)
        self.assertEqual([f["code"] for f in ensemble], ["01001", "01003"])
        self.assertEqual(tv.integrer([self.avis], tv.integrer([homonyme], [], par_lots, self.public), par_lots, self.public), connus)
        self.assertEqual(par_lots, ensemble)

    def test_un_seul_constat_par_noel(self):
        autre = dict(self.bilan, source="https://mairie.example/medias/MM20.pdf")
        for lignes, connus in (([self.bilan, autre], []), ([autre], [self.bilan]), ([self.bilan], [self.bilan])):
            with self.subTest(lignes=lignes, connus=connus), self.assertRaises(ValueError):
                tv.integrer(lignes, connus, [], self.public)
        with self.assertRaisesRegex(ValueError, "Plusieurs constats pour le même Noël"):
            tv.integrer([], [self.bilan, autre], [], self.public)
        with self.assertRaises(ValueError):
            edition.selection([], [self.bilan, autre], [], self.public)
        self.assertEqual(edition.selection([self.bilan, autre], [], [], self.public), [])
        self.assertEqual(edition.selection([self.bilan, dict(autre, annee=2024)], [], [], self.public),
                         [dict(autre, annee=2024), self.bilan])
        illisibles = [None, [], "01001", {"code": "01001"}, dict(self.bilan, annee=[2025]),
                      dict(self.bilan, annee="2025")]
        self.assertEqual(edition.selection(illisibles, [], [], self.public), [])

    def test_page_officielle_sans_mot_cle_dans_l_adresse(self):
        page = dict(self.bilan, source="https://mairie.example/actualites/vie-locale/", page=0)
        for etat in ("remise", "partielle", "annonce"):
            self.assertEqual(tv.valider(dict(page, etat=etat), [], self.public), dict(page, etat=etat))
        c = []
        self.assertEqual(tv.integrer([page], [], c, self.public), [page])
        self.assertEqual((c[0]["stage"], c[0]["sources"][0]["url"]), ("distribue", page["source"]))
        # L'hygiène de l'adresse et l'appartenance de l'hôte restent exigées.
        for lien in ("https://mairie.example/", "https://tiers.example/actualites/colis-de-noel/",
                     "https://mairie.example/actualites/vie-locale.zip", "https://mairie.example/actualites/secret/",
                     "https://mairie.example/actualites//vie-locale/", "https://mairie.example/actualites/0601020304/",
                     "https://mairie.example/actualites/vie-locale/?page=2"):
            with self.subTest(lien=lien), self.assertRaises(ValueError):
                tv.valider(dict(page, source=lien), [], self.public)

    def test_lot_de_deux_cents_ajouts(self):
        codes = [f"01{i}" for i in range(101, 111)]
        self.ecrire("communes", [[code, "Bourg " + code, "01"] for code in codes])
        self.ecrire("millesimes-communes", {"2026":{"total":len(codes)}})
        self.ecrire("variations-communes", {})
        self.ecrire("sites-mairies/01", {code: [f"https://mairie-{code}.example/"] for code in codes})
        decisions = [dict(code=code, annee=annee, etat="remise", organisme="commune",
                          source=f"https://mairie-{code}.example/bulletins/{annee}.pdf", page=2)
                     for code in codes for annee in range(2004, 2027)]
        self.assertEqual(edition.TAILLE, 200)
        self.assertEqual(edition.preparer(decisions[:150], self.dossier, self.public), 150)
        c = []
        self.assertEqual(tv.appliquer(c, self.dossier, self.public), decisions[:150])
        self.assertEqual(len({f["id"] for f in c}), 150)
        reste = self.public / "suite"
        self.assertEqual(edition.preparer(decisions, reste, self.public), 200)
        self.assertEqual(sorted(f.name for f in reste.iterdir()), [tv.nom(d) for d in decisions[:200]])

        def depot(lot):
            fichiers = {"data/territoires-valides/" + tv.nom(d): d for d in lot}
            def git(*args):
                if args[0] == "show":
                    return json.dumps(fichiers[args[1][1:]]).encode()
                noms = fichiers if "--diff-filter=A" in args else [*fichiers, *edition.EXPORTS]
                return "".join(n + "\0" for n in noms).encode()
            return patch.object(edition, "git", side_effect=git)
        for n in (150, 200):
            with depot(decisions[:n]):
                self.assertEqual(edition.lire_ajouts(), decisions[:n])
        with depot(decisions[:201]), self.assertRaises(ValueError):
            edition.lire_ajouts()

    def test_l_action_verse_tous_les_exports_que_le_catalogue_regenere(self):
        # Une annonce de Noël 2026 change aussi le suivi des marchés de la commune.
        self.assertIn("public/donnees/controle-marches-2026.csv", edition.EXPORTS)
        action = (tv.ROOT / ".github/workflows/territoires.yml").read_text(encoding="utf-8")
        verses, = re.findall(r"git add -- (.+)", action)
        dossier, noms = re.search(r"(\S+)\{(.+)\}", verses).groups()
        self.assertEqual({*verses.split()[:-1], *(dossier + n for n in noms.split(","))},
                         {"data/territoires-valides/*.json", *edition.EXPORTS})

    def test_retrait_et_changement_hors_perimetre(self):
        with patch.object(edition, "recevoir", return_value=[]), patch.object(edition, "export", return_value=[]), \
                patch.object(edition, "lire_ajouts", return_value=[self.bilan]), self.assertRaises(ValueError):
            edition.confirmer()
        with patch.object(edition, "git", side_effect=[b"app/page.tsx\0", b""]), self.assertRaises(ValueError):
            edition.lire_ajouts()
        self.assertNotIn("public/donnees/paiements.json", edition.EXPORTS)
        self.assertNotIn("public/donnees/marches.json", edition.EXPORTS)
