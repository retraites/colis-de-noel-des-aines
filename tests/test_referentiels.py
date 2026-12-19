"""Révisions nationales DILA et Insee sur exemples locaux, sans connexion."""
from contextlib import redirect_stdout
from copy import deepcopy
from io import BytesIO, StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from scripts import collecte_nationale as collecte
from scripts import referentiels as r


def mairie(code, site):
    return dict(nom="Mairie - Commune fictive", code_insee_commune=code,
                ancien_code_pivot=f"mairie-{code}-01",
                url_service_public="https://lannuaire.service-public.gouv.fr/region/departement/"
                                   "00000000-0000-0000-0000-0000000" + code,
                site_internet=[{"valeur": site}])


class Dila(unittest.TestCase):
    def test_origine_pivot_et_site_unique(self):
        ligne = mairie("01001", "https://WWW.mairie-fictive.fr/")
        self.assertEqual(r.sites([ligne, ligne], {"01001": "01"}),
                         {"01001": ("https://www.mairie-fictive.fr", ligne["url_service_public"])})
        chaine = dict(ligne, site_internet=json.dumps(ligne["site_internet"]))
        self.assertEqual(r.sites([chaine], {"01001"}), r.sites([ligne], {"01001"}))
        self.assertEqual(r.sites([ligne, mairie("01001", "https://autre.fr")], {"01001"}), {})
        for exemple in [mairie("01002", "https://mairie-fictive.fr"), dict(ligne, ancien_code_pivot="mairie-01002-01"),
                        dict(ligne, url_service_public="https://autre.fr/fiche"), dict(ligne, site_internet=[])]:
            self.assertEqual(r.sites([exemple], {"01001"}), {})

    def test_pas_de_coordonnees_privees_ou_de_lien_partage(self):
        for url in ("http://mairie.fr", "https://mairie.fr/annuaire", "https://mairie.fr?secret=1",
                    "https://compte@mairie.fr", "https://www.facebook.com", "https://site.wordpress.com",
                    "https://intranet.local", "https://127.0.0.1", "https://0123456789.fr"):
            with self.subTest(url=url):
                self.assertEqual(r.sites([mairie("01001", url)], {"01001"}), {})

    def test_ajout_sans_remplacement_ni_domaine_mutualise(self):
        annuaire = [mairie("01001", "https://nouveau.fr"), mairie("01002", "https://unique.fr"),
                    mairie("01003", "https://www.existant.fr"), mairie("01004", "https://partage.fr"),
                    mairie("01005", "https://www.partage.fr")]
        # Atteindre les seuils de contrôle avec des sites déjà renseignés.
        autres = [mairie(str(n), f"https://ville-{n}.fr") for n in range(10000, 22000)]
        donnees = annuaire + autres
        adresses = {v["code_insee_commune"]: [v["site_internet"][0]["valeur"], v["url_service_public"]]
                    for v in autres}
        with TemporaryDirectory() as dossier, patch.object(r, "PUBLIC", Path(dossier)), redirect_stdout(StringIO()):
            sortie = r.PUBLIC / "sites-mairies"
            sortie.mkdir()
            origine = {"01001": ["https://existant.fr", annuaire[0]["url_service_public"]],
                       "01002": ["", annuaire[1]["url_service_public"]]}
            (sortie / "01.json").write_text(json.dumps(origine), encoding="utf-8")
            for dep in sorted({k[:2] for k in adresses}):
                (sortie / (dep + ".json")).write_text(json.dumps(
                    {c: v for c, v in adresses.items() if c.startswith(dep)}), encoding="utf-8")
            meta = r.PUBLIC / "source-sites-mairies.json"
            meta.write_bytes(b"{}")
            codes = [v["code_insee_commune"] for v in donnees]
            (r.PUBLIC / "communes.json").write_text(json.dumps([[c, "Ville", c[:2]] for c in codes]), encoding="utf-8")
            archive = r.PUBLIC / "mairies-dila.json"
            archive.write_text(json.dumps(donnees + [{}] * (34000 - len(donnees))), encoding="utf-8")
            r.dila(r.PUBLIC)
            avant = (sortie / "01.json").read_bytes()
            maj = json.loads(avant)
            self.assertEqual(maj["01001"], origine["01001"])
            self.assertEqual(maj["01002"], ["https://unique.fr", annuaire[1]["url_service_public"]])
            self.assertEqual(set(maj), {"01001", "01002"})
            self.assertEqual(json.loads(meta.read_bytes())["sites"], len(autres) + 2)
            r.dila(r.PUBLIC)
            self.assertEqual((sortie / "01.json").read_bytes(), avant)
            archive.write_bytes(b"[]")
            with self.assertRaises(ValueError):
                r.dila(r.PUBLIC)
            self.assertEqual((sortie / "01.json").read_bytes(), avant)


class Insee(unittest.TestCase):
    def test_reviser_les_empreintes_sans_changer_d_origine(self):
        with TemporaryDirectory() as dossier, patch.object(r.rp, "PUBLIC", Path(dossier)), \
                patch.object(r.rp, "SOURCES", deepcopy(r.rp.SOURCES)):
            meta = r.rp.PUBLIC / "population-65-plus-source.json"
            contenu = deepcopy(r.rp.SOURCES)
            contenu["rp2023"]["sha256"] = "a" * 64
            meta.write_text(json.dumps({"sources": contenu}), encoding="utf-8")
            r.rp.empreintes_publiees()
            self.assertEqual(r.rp.SOURCES["rp2023"]["sha256"], "a" * 64)
            for champ, valeur in (("sha256", "non conforme"), ("archive", "https://autre.fr/base.zip"),
                                  ("table", "autre.csv"), ("champ", "Autre périmètre")):
                copie = deepcopy(contenu)
                copie["rp2023"][champ] = valeur
                meta.write_text(json.dumps({"sources": copie}), encoding="utf-8")
                with self.assertRaises(ValueError):
                    r.rp.empreintes_publiees()

    def test_rupture_ou_changement_de_codes_avant_toute_ecriture(self):
        with TemporaryDirectory() as dossier, patch.object(r, "PUBLIC", Path(dossier)), \
                patch.object(r.rp, "SOURCES", deepcopy(r.rp.SOURCES)), \
                patch.object(r.rp, "preparer") as preparer, redirect_stdout(StringIO()):
            for info in r.rp.SOURCES.values():
                with ZipFile(r.PUBLIC / info["archive"].rsplit("/", 1)[1], "w") as archive:
                    archive.writestr("table.csv", "colonne\n")
            nom = "population-65-plus.json"
            avant = b'{"01001":1000,"01002":12}'
            (r.PUBLIC / nom).write_bytes(avant)
            for contenu in (b'{"01001":1031,"01002":12}', b'{"01001":1000,"01003":12}',
                            b'{"01001":1000,"01002":18}'):
                preparer.return_value = {nom: contenu}
                with self.assertRaises(ValueError):
                    r.insee(r.PUBLIC)
                self.assertEqual((r.PUBLIC / nom).read_bytes(), avant)
            acceptable = b'{"01001":1029,"01002":16}'
            preparer.return_value = {nom: acceptable}
            r.insee(r.PUBLIC)
            self.assertEqual((r.PUBLIC / nom).read_bytes(), acceptable)

    def test_telechargement_ni_redirection_ni_troncature(self):
        url = r.rp.SOURCES["rp2023"]["archive"]
        for cible, statut, data in ((url, 200, b""), (url, 206, b"zip"),
                                     ("https://autre.fr", 200, b"zip"), (url, 200, b"trop long")):
            flux = BytesIO(data)
            flux.geturl = lambda: cible
            flux.status = statut
            with patch.object(r, "urlopen", return_value=flux), self.assertRaises(ValueError):
                r.telecharger(url, maxi=3)


class Perimetre(unittest.TestCase):
    def test_erreurs_qualifiees_sans_texte_de_la_reponse(self):
        for erreur, attendu in [
                (b'urllib.error.HTTPError: HTTP Error 503: secret', 'HTTP 503'),
                (b'urllib.error.HTTPError: HTTP Error 429: token', 'HTTP 429'),
                (b'urllib.error.URLError: inaccessible https://prive.invalid', 'URLError'),
                (b'json.decoder.JSONDecodeError: secret', 'JSONDecodeError'),
                (b'ValueError: variable confidentielle', 'ValueError'),
                (b'secret.Error: inconnu', 'erreur non classée')]:
            self.assertEqual(collecte.motif(b'File "/home/user/scripts/abc.py", line 7\n'+erreur),attendu)

    def test_reprises_apres_les_familles_disponibles_sans_troisieme_essai(self):
        with patch.object(collecte,"COMMANDES",dict.fromkeys(("boamp","actes","dila"))), \
                patch.object(collecte,"relever",side_effect=[False,True,False,True,False]) as lire, \
                patch.object(collecte.time,"monotonic",side_effect=[10,40,41,108]), \
                patch.object(collecte.time,"sleep") as pause:
            self.assertEqual(collecte.deux_passages(),["dila"])
            self.assertEqual([x.args[0] for x in lire.call_args_list],["boamp","actes","dila","boamp","dila"])
            pause.assert_called_once_with(29)

    def test_echec_restaure_immediatement_et_filtre_la_sortie(self):
        with patch.object(collecte,"sauvegarde",return_value={"fichier":b"ancien"}), \
                patch.object(collecte,"restaurer") as retablir, \
                patch.object(collecte.subprocess,"run") as commande, redirect_stdout(StringIO()) as sortie:
            commande.return_value.returncode=1
            commande.return_value.stderr=b'urllib.error.HTTPError: HTTP Error 502: secret'
            self.assertFalse(collecte.relever("dila"))
            retablir.assert_called_once_with({"fichier":b"ancien"})
            self.assertIn("HTTP 502",sortie.getvalue())
            self.assertNotIn("secret",sortie.getvalue())
            self.assertFalse(set(commande.call_args.kwargs["env"])-{"PATH","LANG","HOME"})

    def test_entretiens_limites_aux_exports_attendus(self):
        for chemin in ("data/marches-a-relire.json", "data/actes-a-lire.json", "public/donnees/pistes-scdl-2025.json",
                       "public/donnees/contexte-ccas-2025.json", "public/donnees/sites-mairies/2A.json",
                       "public/donnees/sites-mairies/974.json", "public/donnees/population-65-plus.csv",
                       "public/donnees/population-65-plus-source.json", "public/donnees/population-65-plus.json",
                       "public/donnees/source-sites-mairies.json"):
            self.assertTrue(collecte.AUTORISE.fullmatch(chemin), chemin)
        for chemin in ("data/contrats.json", "data/paiements-valides/01001-2025.json",
                       "public/donnees/campagnes.json", "public/donnees/paiements.json",
                       "public/donnees/marches.json", "public/donnees/territoires.json",
                       "scripts/referentiels.py", ".github/workflows/sources.yml",
                       "public/donnees/sites-mairies/../01.json", "public/donnees/population-65-plus.csv.bak"):
            self.assertFalse(collecte.AUTORISE.fullmatch(chemin), chemin)

    def test_nouveaux_domaines_et_protection_de_l_historique(self):
        codes = {"01001": "01", "02001": "02"}
        domaines = {"ville.fr": {"01001"}}
        ligne = ["https://ville.fr", mairie("01001", "")["url_service_public"]]
        ajout = {"01001": ligne}
        collecte.verifier_sites({}, ajout, "01", codes, domaines)
        collecte.verifier_sites({"01001": ["", ""]}, ajout, "01", codes, domaines)
        for avant, apres, connus in [
                (ajout, {}, domaines),
                ({"01001": ["https://origine.fr", ""]}, ajout, domaines),
                ({}, {"02001": ligne}, domaines), ({}, {"99999": ligne}, domaines),
                ({}, {"01001": [ligne[0], "https://autre.fr"]}, domaines),
                ({}, {"01001": ["https://ville.fr?token=x", ligne[1]]}, domaines),
                ({}, ajout, {"ville.fr": {"01001", "02001"}})]:
            with self.assertRaises(ValueError):
                collecte.verifier_sites(avant, apres, "01", codes, connus)

    def test_echec_restaure_les_resultats_de_la_source_precedente(self):
        nom = "data/marches-a-relire.json"
        avant = {nom: b"decp complet"}
        with patch.object(collecte, "sauvegarde", return_value={nom: b"boamp incomplet"}), \
                patch.object(Path, "is_symlink", return_value=False), patch.object(Path, "write_bytes") as ecrire:
            collecte.restaurer(avant)
            ecrire.assert_called_once_with(b"decp complet")
        with patch.object(collecte, "sauvegarde", return_value={nom: b"ajout incomplet"}):
            with self.assertRaises(ValueError):
                collecte.restaurer({})


if __name__ == "__main__":
    unittest.main()
