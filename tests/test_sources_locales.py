"""Tests hors réseau des comptes et des délibérations, sur données synthétiques."""
import unittest
from unittest.mock import patch

from scripts import sources_locales as s


class Comptes(unittest.TestCase):
    def test_siren_non_ambigu_et_millesime(self):
        dila = (b"siret;code_insee_commune\n26000000100012;01001\n26000000100013;01001\n"
                b"26000000200010;01001\n26000000200020;01002\n26000000300001;99999\n")
        self.assertEqual(s.centres(dila, {"01001", "01002"}), {"260000001": "01001"})

    def test_arrondis_et_precision(self):
        self.assertEqual(s.centimes("4057.96000000001"), 405796)
        self.assertEqual(s.centimes("89,93"), 8993)
        with self.assertRaises(ValueError):
            s.centimes("1.234")

    def test_agrégat_unique_hors_cias(self):
        def export(*specifications):
            lignes = ["siren;ident;exer;agregat;montant;type;code_dep"]
            for numero, type_centre in specifications:
                siren = f"26000000{numero}"
                lignes.append(f"{siren};{siren}00015;2025;{s.AGREGAT};12.34;{type_centre};01")
            return "\n".join(lignes).encode()
        annuaire = {"260000001": "01001", "260000002": "01002", "260000003": "01001"}
        data = export((1, "CCAS"), (2, "CIAS"), (4, "CCAS"))
        rapport = s.comptes(data, annuaire, data)
        self.assertEqual(rapport["communes"], [{"code": "01001", "siren": "260000001",
                                              "achatsChargesExternesCentimes": 1234}])
        self.assertEqual(rapport["exclus"]["horsCCAS"], 1)
        self.assertFalse(s.comptes(export((1, "CCAS"), (1, "CCAS")), annuaire)["communes"])
        self.assertFalse(s.comptes(export((1, "CCAS"), (3, "CCAS")), annuaire)["communes"])
        with self.assertRaises(ValueError):
            s.comptes(data, annuaire, data.replace(b"12.34", b"12.35"))


class Actes(unittest.TestCase):
    def test_libelles_francais_et_recoupement_de_l_emetteur_recia(self):
        url = "https://publication-actes.fr/OpenData/200057255/Deliberation/2025/56084/" + "a" * 64 + ".pdf"
        texte = ("Code SIRET de la collectivité;Date d'adoption de la délibération;Objet de la délibération;"
                 "Lien vers le document de la délibération\n"
                 "20005725500230;23/06/2025;Repas des aînés et distribution de colis;" + url)
        liens = {"200057255": ("45191", "commune")}
        _, pistes = s.extraire(texte.encode("cp1252"), s.RECIA, liens)
        self.assertEqual(pistes[0]["url"], url)
        self.assertEqual(pistes[0]["code"], "45191")
        self.assertIn("perimetreMixte", pistes[0]["indices"])
        self.assertNotIn("noel", pistes[0]["indices"])
        for lien in (url + "?token=1", url.replace("200057255", "200057250")):
            _, pistes = s.extraire(texte.replace(url, lien).encode(), s.RECIA, liens)
            self.assertEqual(pistes[0]["url"], pistes[0]["source"])

    def test_identifiant_annuel_sans_invention_de_date(self):
        texte = ("coll_siret,delib_id,delib_date,delib_objet\n"
                 "21420218600018,2025.00123,,Colis des seniors pour Noël\n"
                 "21420218600018,2024.00123,,Colis des seniors pour Noël\n"
                 "21420218600018,2025.00124,2024-12-01,Colis des seniors pour Noël\n")
        _, pistes = s.extraire(texte.encode(), "a"*24, {"214202186": ("42218", "commune")})
        self.assertEqual(len(pistes), 1)
        self.assertIsNone(pistes[0]["date"])
        self.assertIn("anneeIdentifiant", pistes[0]["indices"])

    def test_siret_arrondi_sans_reconstitution_ni_confusion_de_portail(self):
        texte = ('coll_siret;delib_date;delib_objet\n2,64401E+13;2025-11-15;Colis des seniors pour Noël\n').encode()
        refs = {"264400516": ("44069", "ccas"), "214402109": ("44210", "commune")}
        self.assertFalse(s.extraire(texte, "a"*24, refs)[1])
        self.assertFalse(s.extraire(texte, "a"*24, refs, "214402109")[1])
        self.assertEqual(s.extraire(texte, "a"*24, refs, "264400516")[1][0]["code"], "44069")
        self.assertFalse(s.extraire(texte.replace(b"2,64401E+13", b"21440210900018"), "a"*24, refs, "264400516")[1])

    def test_catalogue_inclut_toutes_les_pages_et_ne_duplique_pas_les_ressources(self):
        url = "https://data.haute-garonne.fr/api/explore/v2.1/catalog/datasets/exemple/exports/csv"
        def reponse(lien):
            numero = int(lien.rsplit("page=", 1)[1])
            jeu = dict(id=s.scdl.MEGALIS if numero == 1 else "a"*24, resources=[
                dict(format="csv", id="a"*36, url=url + "?use_labels=true", title="Délibérations de 2025")])
            return s.brut(dict(total=2, data=[jeu], next_page="suite" if numero == 1 else None))
        with patch.object(s, "lire", side_effect=reponse) as lire:
            fichiers, requetes = s.catalogue()
        self.assertEqual(lire.call_count, len(s.REQUETES)*2)
        self.assertEqual(len(fichiers), 1)
        self.assertEqual(fichiers["a"*36][1]["url"], url)
        self.assertTrue(all(q["jeux"] == 2 for q in requetes))

    def test_recuperer_un_jeu_cache_par_un_chevauchement_de_pages(self):
        def reponse(lien):
            numero = int(lien.rsplit("page=", 1)[1])
            second = "sort=-created" in lien
            jeu = dict(id="a"*24 if second else s.scdl.MEGALIS, resources=[
                dict(format="csv", id=("a" if second else "b") * 36,
                     url="https://static.data.gouv.fr/test.csv", title="Délibérations de 2025")])
            return s.brut(dict(total=2, data=[jeu], next_page="suite" if numero == 1 and not second else None))
        with patch.object(s, "lire", side_effect=reponse) as lire, patch.object(s, "REQUETES", [{"q":"essai"}]):
            fichiers, requetes = s.catalogue()
        self.assertEqual(lire.call_count, 3)
        self.assertEqual(len(fichiers), 2)
        self.assertEqual(requetes[0]["jeux"], 2)

    def test_perimetre(self):
        texte = "Choix du prestataire pour les colis de Noël des aînés"
        self.assertIn("achat", s.indices(texte, 2025))
        for objet in (texte + " du personnel", "Repas des aînés", "Colis de Pâques aux aînés"):
            self.assertFalse(s.indices(objet, 2025))
        for seance, objet, noel in ((2026, texte, 2026), (2026, texte + " 2025", 2025), (2026, texte + " 2025-2026", 2025),
                                    (2025, texte + " 2024", 2024), (2027, texte + " 2026", 2026), (2025, texte, 2025)):
            self.assertEqual(s.noel_vise(objet, seance), noel)
            self.assertEqual("anneeExplicite" in s.indices(objet, noel), objet != texte)
        self.assertFalse(s.indices(texte + " 2027", s.noel_vise(texte + " 2027", 2026)))

    def test_actes_de_toute_annee_sans_texte_libre(self):
        def acte(n, an=2026, **champs):
            url = f"https://data.megalis.bretagne.bzh/OpenData/260000001/Deliberation/{an}/{n}/" + "a" * 64 + ".pdf"
            return dict(dict(id=str(n), code="22001", annee=an, date=f"{an}-11-0{n}", organisme="ccas", url=url), **champs)
        ancien = dict(code="22001", year=2021, organisme="CCAS", titre="Colis", url=acte(1, 2021)["url"], date="2021-10-01", numero="4")
        cite = [dict(sources=[dict(url=acte(5)["url"] + "#page=2")])]
        suite = s.completer([ancien], [acte(3), acte(2, titre="prénom confidentiel"), acte(1, 2021), acte(5), acte(3),
                                       acte(4, date=None), acte(6, url="https://www.data.gouv.fr/datasets/essai")], cite)
        self.assertEqual([(a["year"], a["date"]) for a in suite], [(2021, "2021-10-01"), (2026, "2026-11-02"), (2026, "2026-11-03")])
        self.assertNotIn("confidentiel", str(suite))
        s.verifier_releve([ancien], suite)
        for apres in (suite[1:], [ancien, dict(suite[1], titre="Autre")], [ancien, suite[1], suite[1]],
                      [ancien, dict(suite[1], year=2027)], [ancien, dict(suite[1], note="libre")]):
            with self.assertRaises((ValueError, KeyError)):
                s.verifier_releve([ancien], apres)

    def test_limitation_des_champs_et_des_liens(self):
        piece = "https://data.megalis.bretagne.bzh/OpenData/260000001/Deliberation/2025/77/" + "a" * 64 + ".pdf"
        texte = ("COLL_SIRET;DELIB_ID;DELIB_DATE;DELIB_OBJET;DELIB_URL\n"
                 "26000000100012;ABC;2025-11-02;Colis Noël des aînés, prénom confidentiel 500 €;" + piece)
        mapping = {"260000001": ("01001", "ccas")}
        meta, pistes = s.extraire(texte.encode(), "a" * 24, mapping)
        self.assertEqual(meta["rattachees"], 1)
        self.assertEqual(pistes[0]["url"], piece)
        for valeur in ("prénom", "500 €", "ABC", "confidentiel"):
            self.assertNotIn(valeur, str(pistes))
        _, autre = s.extraire((texte + "?token=secret").encode(), "a" * 24, mapping)
        self.assertEqual(autre[0]["url"], autre[0]["source"])
        self.assertNotIn("secret", str(autre))
        self.assertFalse(s.extraire(texte.encode(), "a" * 24, {})[1])

    def test_reprise_et_doublons(self):
        depot = dict(url="https://static.data.gouv.fr/test.csv", last_modified="2026-03-01")
        sources = {"a": (s.scdl.MEGALIS, depot)}
        with patch.object(s, "lire", return_value=b"test") as lire, patch.object(
                s, "extraire", side_effect=lambda *a: ({"etat": "lu", "rattachees": 10001},
                                                     [dict(code="01001", id="acte")])):
            initial = s.importer(sources, {}, {})
            self.assertEqual(s.importer(sources, {}, initial), initial)
            self.assertEqual(lire.call_count, 1)
            sources["b"] = (s.scdl.MEGALIS, depot)
            ajout = s.importer(sources, {}, initial)
            self.assertEqual(lire.call_count, 2)
            self.assertEqual(len(ajout["pistes"]), 1)
            self.assertEqual(ajout["ressources"][1]["doublons"], 1)
            s.importer(sources, {"260000001": ("01001", "ccas")}, ajout)
            self.assertEqual(lire.call_count, 4)

    def test_jamais_de_contact_avec_un_hote_inconnu(self):
        with patch.object(s, "build_opener") as ouvrir:
            with self.assertRaises(ValueError):
                s.lire("https://exemple.fr/jeu.csv")
            ouvrir.assert_not_called()

    def test_panne_megalis_conserve_les_pistes_et_les_autres_regions_avancent(self):
        ressources = {"a": (s.scdl.MEGALIS, dict(url="https://static.data.gouv.fr/a", last_modified="v1"))}

        def extraire(data, *args):
            breton = data == b"bretagne"
            return ({"etat": "lu", "rattachees": 13000},
                    [dict(code="22001" if breton else "45191", id="acte-" + data.decode())])

        with patch.object(s, "extraire", side_effect=extraire):
            with patch.object(s, "lire", return_value=b"bretagne"):
                initial = s.importer(ressources, {}, {})
            ressources["a"][1]["last_modified"] = "v2"
            ressources["b"] = (s.RECIA, dict(url="https://static.data.gouv.fr/b", last_modified="v1"))

            def panne(url):
                if url.endswith("/a"):
                    raise TimeoutError()
                return b"loiret"

            with patch.object(s, "lire", side_effect=panne):
                reprise = s.importer(ressources, {}, initial)
                self.assertEqual({p["code"] for p in reprise["pistes"]}, {"22001", "45191"})
                sauvegarde = reprise["ressources"][0]
                self.assertEqual(sauvegarde["sha256"], initial["ressources"][0]["sha256"])
                self.assertEqual(sauvegarde["revision"], initial["ressources"][0]["revision"])
                self.assertEqual(sauvegarde["reemploi"], "indisponibiliteTemporaire")
                self.assertEqual(s.importer(ressources, {}, reprise), reprise)
                with self.assertRaises(ValueError):
                    s.importer(ressources, {}, {})
                with self.assertRaises(ValueError):
                    s.importer({"b": ressources["b"]}, {}, initial)
            with patch.object(s, "lire", return_value=b"bretagne") as acces:
                retabli = s.importer(ressources, {}, reprise)
                acces.assert_called_once_with(ressources["a"][1]["url"])
                self.assertNotIn("reemploi", retabli["ressources"][0])
            with patch.object(s, "lire", side_effect=s.HTTPError("url", 404, "absent", None, None)):
                with self.assertRaises(ValueError):
                    s.importer(ressources, {}, initial)

    def test_export_d_une_annee_qui_commence(self):
        ressources = {k: (s.scdl.MEGALIS, dict(url="https://static.data.gouv.fr/" + k, last_modified="v1")) for k in "ab"}
        tailles = {b"a": 13000, b"b": 12}
        with patch.object(s, "lire", side_effect=lambda url: url[-1].encode()), patch.object(
                s, "extraire", side_effect=lambda data, *_: ({"etat": "lu", "rattachees": tailles[data]}, [])):
            initial = s.importer(ressources, {}, {})
            self.assertEqual([r["rattachees"] for r in initial["ressources"]], [13000, 12])
            tailles[b"a"] = 12
            with self.assertRaises(ValueError):
                s.importer(ressources, {}, initial, force=True)


if __name__ == "__main__":
    unittest.main()
