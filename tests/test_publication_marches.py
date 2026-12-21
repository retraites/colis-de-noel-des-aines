"""Le relais ne peut que proposer des références présentes dans le fonds public."""
from copy import deepcopy
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch

from scripts import collecte_nationale
from scripts import editions_marches as edition
from scripts import editions_paiements
from scripts import editions_territoires
from scripts import marches_valides as mv


class PublicationMarches(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fonds = mv.charger(mv.FONDS)
        cls.bron = next(x for x in fonds if x["id"] == "decp-266910231001712025197_15897300")
        cls.auby = next(x for x in fonds if x["id"] == "decp-2159002830014820257gz6h0000000_15000000")
        cls.lyon = ("https://marchespublics.grandlyon.com/avis/index.cfm?IDS=6&fuseaction=pub.affPublication"
                    "&refPub=MPI-pub-2025101008&serveur=MPI")
        cls.journal = "https://auby.fr/sites/default/files/2026-02/Auby%20mag%20n%C2%B046-Janvier%3AFe%CC%81vrier%202026.pdf#page=9"

    @staticmethod
    def decision(m, lien):
        return dict(id=m["id"], empreinte=mv.empreinte(m), sources=[lien])

    def test_notice_fidele_et_publication_repetee(self):
        for m, lien in ((self.auby, self.journal), (self.bron, self.lyon)):
            d = self.decision(m, lien)
            ligne = mv.completer(m, d)
            self.assertEqual(ligne["sources"][-1]["url"], lien)
            self.assertEqual({k:v for k,v in m.items() if k not in ("sources","note","audience")},
                             {k:v for k,v in ligne.items() if k not in ("sources","note","audience")})
            self.assertIn("reste à établir", ligne["note"])
            self.assertTrue(mv.marche_senior(ligne))
            self.assertEqual(mv.selection([m], [d], []), [d])
            self.assertEqual(mv.selection([m], [d], [ligne]), [])
            self.assertEqual(mv.selection([m], [d,d], []), [])
            self.assertEqual(mv.selection([m], [d], [dict(ligne, id="decp-autre")]), [])

    def test_aucun_montant_ou_texte_lu_du_relais(self):
        d = self.decision(self.auby, self.journal)
        for obj in [dict(d, montant=123), dict(d, note="injection"), dict(d, id="../autre"),
                    dict(d, empreinte="0"*64), dict(d, sources=[])]:
            with self.assertRaises(ValueError):
                mv.completer(self.auby, obj)
        for champ in ("amount", "city", "date", "org", "supplier"):
            self.assertEqual(mv.selection([dict(self.auby, **{champ:"différent"})], [d], []), [])

    def test_adresses_non_publiables_et_public_incompatible(self):
        for ref, url in mv.SECTEURS.items():
            mairie = {"code": "13055", "id": ref}
            self.assertEqual(mv.piece(url, mairie)["url"], url)
            self.assertRaises(ValueError, mv.piece, url, self.bron)
        for lien in (self.lyon, self.journal + "#autre", self.journal.split("#")[0] + "?token=123",
                     "https://auby.fr.evil.invalid/noel.pdf", "https://auby.fr/../actes.pdf",
                     "https://auby.fr/p%40x.fr.pdf", "https://auby.fr/secret%252f.pdf",
                     "https://auby.fr:443/noel.pdf", "https://auby.fr/bulletin.pdf#texte",
                     "https://auby.fr/0601020304.pdf", "https://auby.fr/%2fapp.pdf"):
            self.assertRaises(ValueError, mv.piece, lien, self.auby)
        for titre in ("Colis de Pâques pour les seniors", "Colis des agents de la Ville",
                      "Repas du personnel", "Cadeaux de Noël réservés aux enfants"):
            m = dict(self.auby, title=titre)
            self.assertEqual(mv.selection([m], [self.decision(m, self.journal)], []), [])

    def test_limitation_du_lot_et_relecture_sans_ecrasement(self):
        with tempfile.TemporaryDirectory() as temp:
            racine = Path(temp)
            (racine / "marches.json").write_text("[]")
            d = self.decision(self.bron, self.lyon)
            dossier = racine / "marches-valides"
            self.assertEqual(edition.preparer([d], dossier, public=racine), 1)
            apres = mv.appliquer([self.bron], dossier)
            self.assertEqual(len(apres), 1)
            self.assertRaises(FileExistsError, edition.preparer, [d], dossier, public=racine)
            edition.valider_lot([self.bron], [], apres, [d])
            for champ in ("amount", "period", "tax", "note", "sources"):
                altere = deepcopy(apres)
                altere[0][champ] = None
                self.assertRaises(ValueError, edition.valider_lot, [self.bron], [], altere, [d])
            self.assertRaises(ValueError, edition.valider_lot, [self.bron], [], apres + apres, [d])

    def test_retrait_et_changement_avant_fusion(self):
        d = self.decision(self.bron,self.lyon)
        with patch.object(edition,"lire_ajouts",return_value=[d]):
            for renvoi in ([], [dict(d,empreinte="0"*64)], [d,d]):
                with patch.object(edition,"recevoir",return_value=renvoi):
                    self.assertRaises(ValueError,edition.confirmer)
            with patch.object(edition,"recevoir",return_value=[d]):
                edition.confirmer()

    def test_seuls_les_exports_deja_verifies_evitent_le_second_controle_pr(self):
        workflow = (mv.ROOT / ".github/workflows/pages.yml").read_text(encoding="utf-8")
        filtre = workflow.split("  pull_request:\n")[1].split("  workflow_dispatch:")[0]
        self.assertIn("paths-ignore:", filtre)
        self.assertEqual({l.strip()[3:-1] for l in filtre.splitlines() if l.strip().startswith("- '")},
                         {*edition.EXPORTS, *editions_paiements.EXPORTS, *editions_territoires.EXPORTS,
                          "data/marches-valides/*.json", "data/paiements-valides/*.json",
                          "data/territoires-valides/*.json", "data/rectifications-validees/*.json", "data/marches-a-relire.json",
                          "public/donnees/sites-mairies/*.json", "public/donnees/source-sites-mairies.json",
                          "public/donnees/population-65-plus*", "public/donnees/pistes-scdl-2025.json",
                          "public/donnees/contexte-ccas-2025.json", "data/actes-a-lire.json"} -
                         {"public/donnees/campagnes.json", "public/donnees/paiements.json"})
        self.assertIn("push:\n    branches: [main]\n  pull_request:", workflow)
        for action in ("marches.yml","paiements.yml","territoires.yml","pages.yml","sources.yml","rectifications.yml"):
            s = (mv.ROOT / ".github/workflows" / action).read_text(encoding="utf-8")
            for test in ("npm test", "node --test", "unittest discover"):
                self.assertIn(test, s)

    def test_le_lot_national_evite_le_second_controle_pr(self):
        # Sinon le contrôle PR attend une approbation et le lot n'est pas fusionné.
        workflow = (mv.ROOT / ".github/workflows/pages.yml").read_text(encoding="utf-8")
        filtre = workflow.split("  pull_request:\n")[1].split("  workflow_dispatch:")[0]
        motifs = [re.escape(l.strip()[3:-1]).replace(r"\*", "[^/]*")
                  for l in filtre.splitlines() if l.strip().startswith("- '")]
        chemins = (p.relative_to(mv.ROOT).as_posix()
                   for d in ("data", "public/donnees") for p in (mv.ROOT / d).rglob("*"))
        sorties = {c for c in chemins if collecte_nationale.AUTORISE.fullmatch(c)}
        self.assertIn("data/actes-a-lire.json", sorties)
        for sortie in sorties:
            self.assertTrue(any(re.fullmatch(m, sortie) for m in motifs), sortie)

    def test_isoler_decembre_et_bloquer_un_conflit(self):
        fonds = {m["id"]: m for m in mv.charger(mv.FONDS)}
        clamart = fonds["boamp-25-3529"]
        d = self.decision(clamart, "https://www.boamp.fr/pages/avis/?q=idweb:25-3529")
        lot = mv.completer(clamart, d)
        self.assertEqual(clamart["amount"], 470000)
        self.assertEqual(lot["amount"], 260000)
        self.assertIn("Plafond provisoire", lot["amountKind"])
        self.assertEqual(lot["stage"], "consultation")
        bloque = dict(self.bron, relectureSuspendue=True)
        self.assertFalse(mv.selection([bloque], [self.decision(bloque, self.lyon)], []))
