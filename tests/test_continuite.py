"""Contrôle du catalogue sans dépôt Git, réseau, variable secrète ni compilation."""
from contextlib import redirect_stdout
import hashlib
from io import StringIO
import json
from pathlib import Path
import tempfile
from unittest import TestCase
from unittest.mock import patch

from scripts import continuite as c


TETE, BASE, PUBLIE = "a"*40, "b"*40, "c"*40
ANCIEN = dict(id="archive", year=2024)
CAMPAGNE = dict(id="fiche", year=2025, amountKind="commande", amount=600)
DEPENSE = dict(id="reglee", year=2025, amountKind="depense", amount=600, tax=None)
PAIEMENT = dict(code="01001", annee=2025, centimes=10000)
AVANT = c.indicateurs([ANCIEN, CAMPAGNE, DEPENSE], [PAIEMENT])


class Continuité(TestCase):
    @patch.object(c, "verifier_sortie")
    @patch.object(c, "verifier")
    @patch.object(c, "git")
    def test_lot_automatique(self, git, verifier, sortie):
        git.side_effect = [(TETE + "\n").encode(), (BASE + "\n").encode()]
        c.verifier_lot(BASE)
        verifier.assert_called_once_with(dict(GITHUB_SHA=TETE, GITHUB_EVENT_NAME="pull_request",
                                              BASE_CONTINUITE=BASE))
        sortie.assert_called_once_with(TETE)
        for parent in (PUBLIE, "", BASE + " " + PUBLIE):
            git.side_effect = [TETE.encode(), parent.encode()]
            with self.assertRaises(c.Ecart):
                c.verifier_lot(BASE)
        verifier.assert_called_once()
        sortie.assert_called_once()

    def test_lots_verifies_avant_envoi(self):
        for nom in ("territoires", "editions", "paiements", "rectifications"):
            flux = (c.RACINE / ".github/workflows" / (nom + ".yml")).read_text(encoding="utf-8")
            etapes = ["unittest discover", "node --test", "npm test", "git commit -m", "[skip ci]",
                      "scripts/continuite.py --lot", "push origin", "--etat-pr", "merge_method=squash",
                      "gh workflow run pages.yml --ref main"]
            positions = [flux.index(e) for e in etapes]
            self.assertEqual(positions, sorted(positions), nom)
            self.assertEqual(flux.count("[skip ci]"), 1)

    def pertes(self, lignes, paiements=None, anciens=None):
        return c.pertes(AVANT, c.indicateurs(lignes, paiements if paiements is not None else [PAIEMENT]),
                        anciens or {})

    def test_decroissance_et_remplacement_cache(self):
        for ligne, indicateurs in ((ANCIEN, ["campagnes"]), (CAMPAGNE, ["campagnes", "campagnes_2025"]),
                                   (DEPENSE, ["campagnes", "campagnes_2025", "depenses_2025"])):
            autres = [q for q in [ANCIEN, CAMPAGNE, DEPENSE] if q != ligne]
            for lignes in (autres, [*autres, dict(ligne, id="autre")]):
                self.assertEqual(list(self.pertes(lignes).values()), [indicateurs])

    def test_perte_de_millesime_et_perte_de_depense(self):
        r = self.pertes([ANCIEN, dict(CAMPAGNE, year=2024), DEPENSE, dict(CAMPAGNE, id="autre")])
        self.assertEqual(list(r.values()), [["campagnes_2025"]])
        for changement in (dict(amount=None), dict(amountKind="budget"), dict(amountKind="commande")):
            r = self.pertes([ANCIEN, dict(CAMPAGNE, amountKind="depense"), dict(DEPENSE, **changement)])
            self.assertEqual(list(r.values()), [["depenses_2025"]])
        self.assertFalse(self.pertes([ANCIEN, CAMPAGNE, dict(DEPENSE, amount=513.3)]))
        self.assertFalse(self.pertes([ANCIEN, CAMPAGNE, DEPENSE, dict(CAMPAGNE, id="nouvelle")]))

    def test_paiements_separes_des_fiches(self):
        r = self.pertes([ANCIEN, CAMPAGNE, DEPENSE], [dict(PAIEMENT, code="01002")])
        self.assertEqual(list(r.values()), [["paiements_2025"]])
        self.assertFalse(self.pertes([ANCIEN, CAMPAGNE, DEPENSE], [dict(PAIEMENT, centimes=100)]))

    def test_renvoi_valide_et_fusion_masquee(self):
        renvoi = {"reglee": "nouvelle"}
        lignes = [ANCIEN, CAMPAGNE, dict(DEPENSE, id="nouvelle")]
        self.assertFalse(self.pertes(lignes, anciens=renvoi))
        self.assertEqual(list(self.pertes([ANCIEN, CAMPAGNE, dict(CAMPAGNE, id="nouvelle")],
                                          anciens=renvoi).values()), [["depenses_2025"]])
        self.assertTrue(self.pertes([ANCIEN, DEPENSE], anciens={"fiche": "reglee"}))
        self.assertTrue(self.pertes([ANCIEN, lignes[2]], anciens={**renvoi, "fiche": "nouvelle"}))

    def test_exception_ciblee_non_reutilisable_sans_texte_libre(self):
        apres = c.indicateurs([ANCIEN, CAMPAGNE], [PAIEMENT])
        h, noms = next(iter(c.pertes(AVANT, apres, {}).items()))
        aide = dict(empreinte=h, indicateurs=noms, date="2026-12-17", motif="doublon")
        self.assertFalse(c.comparer(AVANT, apres, {}, [], [aide]))
        self.assertTrue(c.comparer(AVANT, apres, {}, [aide], [aide]))
        self.assertEqual(c.comparer(AVANT, apres, {}, [], [dict(aide, indicateurs=noms[:2])]),
                         {h: ["depenses_2025"]})
        self.assertTrue(c.comparer(AVANT, apres, {}, [], [dict(aide, empreinte="0"*64)]))
        with self.assertRaises(ValueError):
            c.comparer(AVANT, apres, {}, [aide], [])
        for champs in (dict(motif="commentaire libre"), dict(auteur="non"), dict(indicateurs=["*"]),
                       dict(date="hier"), dict(empreinte="*")):
            with self.assertRaises(ValueError):
                c.journal([dict(aide, **champs)])

    def test_refus_jeux_ambigus(self):
        for fiches in ([], [CAMPAGNE, CAMPAGNE], [dict(DEPENSE, amount=True)], [dict(DEPENSE, amount=-1)]):
            with self.assertRaises(ValueError):
                c.indicateurs(fiches, [])

    @patch.object(c, "git")
    def test_sha_initial_push_groupe_pr_et_reprise(self, git):
        self.assertEqual(c.bases("pull_request", TETE, BASE, None), [BASE])
        self.assertEqual(c.bases("push", TETE, BASE, PUBLIE), [BASE, PUBLIE])
        self.assertEqual(c.bases("push", TETE, BASE, BASE), [BASE])
        for base in ("main", None, "--all", "0"*40, "f"*41):
            with self.assertRaises(ValueError):
                c.bases("pull_request", TETE, base, None)
        git.assert_not_called()
        git.return_value = (TETE + " " + BASE).encode()
        self.assertEqual(c.bases("workflow_dispatch", TETE, None, PUBLIE), [BASE, PUBLIE])
        git.return_value = TETE.encode()
        self.assertEqual(c.bases("push", TETE, "0"*40, None), [])

    @patch.object(c, "git")
    def test_un_push_suivant_une_regression_precedemment_refusee_ne_la_masque_pas(self, git):
        def simuler(action, *args):
            if action == "rev-parse":
                return TETE.encode()
            if action == "ls-tree":
                return c.CAMPAGNES.encode()
            if action == "cat-file":
                return b""
            self.assertEqual(action, "show")
            sha, chemin = args[0].split(":")
            if chemin == c.CAMPAGNES:
                return json.dumps([CAMPAGNE, DEPENSE] if sha == PUBLIE else [CAMPAGNE]).encode()
            return b"{}" if chemin == c.ALIAS else b"[]"
        git.side_effect = simuler
        sortie = StringIO()
        with redirect_stdout(sortie), self.assertRaises(c.Ecart):
            c.verifier(dict(GITHUB_SHA=TETE, GITHUB_EVENT_NAME="push", BASE_CONTINUITE=BASE,
                            DERNIERE_PUBLICATION=PUBLIE))
        self.assertNotIn(DEPENSE["id"], sortie.getvalue())
        self.assertIn("depenses_2025", sortie.getvalue())

    def test_retrait_d_annee_ou_de_commune_garde_sa_piece(self):
        source = "https://mairie.example.fr/bulletin.pdf"
        fiche = dict(ANCIEN, sources=[dict(url=source + "#page=2"), dict(url="http://127.0.0.1/interne")])
        h = hashlib.sha256(b"campagne:" + ANCIEN["id"].encode()).hexdigest()
        retrait = dict(empreinte=h, indicateurs=["campagnes"], date="2026-12-19", motif="erreur_millesime")
        self.assertEqual(c.pieces_perdues([fiche, CAMPAGNE], [CAMPAGNE], [retrait], set()), {h})
        for gardees in (
            c.pieces_gardees([dict(CAMPAGNE, sources=[dict(url=source + "?utm_source=lettre")])], [], []),
            c.pieces_gardees([CAMPAGNE], [dict(url=source, statut="a_lire")], []),
            c.pieces_gardees([CAMPAGNE], [], [dict(url=source + "#page=2", statut="a_recouper", annee=None)]),
            c.pieces_gardees([CAMPAGNE], [], [dict(url="https://autre.example.fr", complements=[dict(url=source)])]),
        ):
            self.assertEqual(c.pieces_perdues([fiche, CAMPAGNE], [CAMPAGNE], [retrait], gardees), set())
        # Commune erronée : même exigence. Doublon, hors-périmètre ou confidentialité : la pièce peut partir.
        self.assertEqual(c.pieces_perdues([fiche], [], [dict(retrait, motif="erreur_rattachement")], set()), {h})
        for motif in ("doublon", "hors_perimetre", "confidentialite"):
            self.assertEqual(c.pieces_perdues([fiche], [], [dict(retrait, motif=motif)], set()), set())
        # Une fiche toujours présente ou une ligne déjà publiée ne déclenchent rien.
        self.assertEqual(c.pieces_perdues([fiche], [fiche], [retrait], set()), set())
        self.assertEqual(c.pieces_perdues([fiche], [], [], set()), set())
        with self.assertRaises(c.Ecart):
            c.pieces_gardees([CAMPAGNE], {}, [])

    @patch.object(c, "git")
    def test_publication_suspendue_tant_que_la_piece_n_est_pas_gardee(self, git):
        source = "https://mairie.example.fr/colis-des-aines/"
        retiree = dict(ANCIEN, sources=[dict(url=source)])
        h = hashlib.sha256(b"campagne:" + ANCIEN["id"].encode()).hexdigest()
        retrait = dict(empreinte=h, indicateurs=["campagnes"], date="2026-12-19", motif="erreur_millesime")
        examens = []

        def simuler(action, *args):
            if action == "rev-parse":
                return TETE.encode()
            if action == "ls-tree":
                return "\n".join([c.CAMPAGNES, c.JOURNAL]).encode()
            if action == "cat-file":
                return b""
            self.assertEqual(action, "show")
            sha, chemin = args[0].split(":")
            contenus = {c.CAMPAGNES: [CAMPAGNE] if sha == TETE else [retiree, CAMPAGNE],
                        c.JOURNAL: [retrait] if sha == TETE else [], c.ALIAS: {}, c.EXAMENS: examens}
            return json.dumps(contenus.get(chemin, [])).encode()

        git.side_effect = simuler
        env = dict(GITHUB_SHA=TETE, GITHUB_EVENT_NAME="pull_request", BASE_CONTINUITE=BASE)
        sortie = StringIO()
        with redirect_stdout(sortie), self.assertRaises(c.Ecart):
            c.verifier(env)
        self.assertIn("Pièce à recouper absente · " + h, sortie.getvalue())
        for texte in ("mairie.example.fr", ANCIEN["id"]):
            self.assertNotIn(texte, sortie.getvalue())
        examens.append(dict(url=source, statut="a_recouper", annee=None))
        with redirect_stdout(StringIO()):
            c.verifier(env)

    @patch.object(c, "git", return_value=b"[]")
    def test_sortie_meme_revision(self, git):
        with tempfile.TemporaryDirectory() as temporaire, patch.object(c, "RACINE", Path(temporaire)):
            donnees = c.RACINE / "out" / "donnees"
            donnees.mkdir(parents=True)
            for fichier in ("campagnes.json", "paiements.json"):
                (donnees / fichier).write_bytes(b"[]")
            c.verifier_sortie(TETE)
            (donnees / "campagnes.json").write_bytes(b"[1]")
            with self.assertRaises(c.Ecart):
                c.verifier_sortie(TETE)
