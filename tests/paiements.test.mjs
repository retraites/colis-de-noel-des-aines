import test from "node:test";
import assert from "node:assert/strict";
import { indexerPaiements } from "../lib/paiements.mts";
import { relatif } from "../lib/chemins.mts";

const code = "87116", ville = "Peyrat-de-Bellac";
const paiement = {
  code, annee: 2025, centimes: 123456, taxe: "TTC", source: "https://mairie.example/rapport.pdf",
  page: 11, marches: ["decp-1", "boamp-2"], payeur: "ccas",
};
const campagne = { id: "fiche-a", code, city: ville, year: 2025, amount: 1234.56, amountKind: "depense", tax: "TTC" };
const marche = { id: "decp-1", code, city: ville, year: 2024, amount: 10000, amountKind: "Accord-cadre" };
const compact = texte => texte.replace(/\s+/g, " ");

test("Un paiement total pour plusieurs marchés, avec lien direct à la page de preuve", () => {
  const index = indexerPaiements([paiement]);
  const dossier = index.dossier(code, ville, "", []);
  assert.equal(dossier.length, 1);
  const [p] = dossier;
  assert.equal(p.avecMarche, true);
  assert.equal(p.montant, 1234.56);
  assert.equal(p.taxe, "TTC");
  assert.equal(p.payeur, "le CCAS");
  assert.equal(p.preuve, "https://mairie.example/rapport.pdf#page=11");
  assert.equal(compact(p.ratio), "3,59 €");
  for (const id of paiement.marches) {
    const liens = index.marche({ ...marche, id });
    assert.deepEqual(liens, [{ annee: 2025, lien: "/commune/87116?annee=2025#" + p.ancre }]);
    assert.equal(relatif(liens[0].lien), "./commune.html?code=87116&annee=2025#paiement-2025");
  }
  assert.deepEqual(index.marche({ ...marche, id: "decp-autre" }), []);
  assert.deepEqual(index.marche({ ...marche, code: "01001" }), []);
  assert.equal(marche.amount, 10000);
});

test("Un paiement sans marché reste rattaché à sa campagne et ne crée aucun lien vers un contrat", () => {
  const direct = { ...paiement, marches: [] };
  const index = indexerPaiements([direct]);
  const [p] = index.dossier(code, ville, "", [campagne]);
  assert.equal(p.avecMarche, false);
  assert.equal(p.fiche, campagne.id);
  assert.equal(p.montant, null);
  assert.equal(p.ratio, null);
  assert.equal(p.preuve, paiement.source + "#page=11");
  assert.deepEqual(index.marche({ ...marche, year: 2025 }), []);
  const budget = { ...campagne, amountKind: "budget", amount: 1500 };
  const [separe] = index.dossier(code, ville, "2025", [budget]);
  assert.equal(separe.montant, 1234.56);
  assert.equal(compact(separe.ratio), "3,59 €");
  assert.equal(separe.fiche, undefined);
  assert.equal(separe.avecMarche, false);
  for (const rows of [[], [{ ...campagne, year: 2024 }], [{ ...campagne, code: "01001" }],
                      [{ ...campagne, city: "Autre commune" }]]) {
    assert.deepEqual(index.dossier(code, ville, "", rows), []);
  }
  assert.throws(() => indexerPaiements([direct, paiement]));
});

test("La preuve accompagne la dépense déjà publiée sans doubler le montant ni le ratio", () => {
  const index = indexerPaiements([paiement]);
  const [p] = index.dossier(code, ville, "2025", [campagne]);
  assert.equal(p.fiche, campagne.id);
  assert.equal(p.montant, null);
  assert.equal(p.ratio, null);
  assert.equal(p.taxe, undefined);
  assert.equal(p.preuve, paiement.source + "#page=11");
  assert.equal(p.payeur, "le CCAS");
  for (const amountKind of ["budget", "commande", "devis", "inconnu"]) {
    const r = { ...campagne, amountKind, amount: amountKind === "inconnu" ? null : 1234.56 };
    const [separe] = index.dossier(code, ville, "2025", [r]);
    assert.equal(separe.fiche, undefined);
    assert.equal(separe.montant, 1234.56);
    assert.equal(compact(separe.ratio), "3,59 €");
    assert.equal(r.amountKind, amountKind);
  }
});

test("Le millésime est celui de la campagne, même pour une attribution pluriannuelle", () => {
  const ancien = { ...paiement, annee: 2022, taxe: null, payeur: "commune" };
  const index = indexerPaiements([ancien, paiement, { ...paiement, annee: 2023, taxe: "HT" }]);
  assert.deepEqual(index.marche(marche).map(p => p.annee), [2025, 2023, 2022]);
  assert.deepEqual(index.dossier(code, ville, "2024", []), []);
  const [p] = index.dossier(code, ville, "2022", [campagne]);
  assert.equal(p.payeur, "la commune");
  assert.equal(p.taxe, "Fiscalité non précisée");
  assert.equal(p.montant, 1234.56);
  assert.equal(p.ratio, null);
  assert.equal(index.dossier(code, ville, "2023", [])[0].taxe, "HT");
});

test("Le paiement n’exige pas de population, mais le ratio exige un dénominateur positif", () => {
  for (const [lieu, nom] of [["97601", "Acoua"], ["54310", "Leménil-Mitry"]]) {
    const index = indexerPaiements([{ ...paiement, code: lieu }]);
    const [p] = index.dossier(lieu, nom, "", []);
    assert.equal(p.montant, 1234.56);
    assert.equal(p.ratio, null);
  }
});

test("Aucune attribution à un autre périmètre, même en cas de réutilisation d’un code", () => {
  for (const [lieu, nom] of [["CD-13", "Bouches-du-Rhône"], ["02475", "Menneville"],
                            ["02360", "Guignicourt"], ["02360", "Villeneuve-sur-Aisne"]]) {
    const index = indexerPaiements([{ ...paiement, code: lieu, annee: 2018 }]);
    assert.deepEqual(index.dossier(lieu, nom, "", []), []);
    assert.deepEqual(index.marche({ ...marche, code: lieu, city: nom }), []);
  }
  const actuel = indexerPaiements([{ ...paiement, code: "02360" }]);
  assert.equal(actuel.dossier("02360", "Villeneuve-sur-Aisne", "", []).length, 1);
  assert.deepEqual(actuel.dossier("02360", "Guignicourt", "2018", []), []);
});

test("L’absence de paiement ne change rien, les doubles comptes et les pièces invalides sont refusés", () => {
  const vide = indexerPaiements([]);
  assert.deepEqual(vide.dossier(code, ville, "", [campagne]), []);
  assert.deepEqual(vide.marche(marche), []);
  assert.throws(() => indexerPaiements([paiement, { ...paiement, marches: ["boamp-2"] }]));
  for (const champs of [{ source: "http://mairie.example/rapport.pdf" }, { source: paiement.source + "#page=1" },
                        { source: paiement.source + "?token=prive" }, { page: 0 }, { centimes: 1.5 },
                        { taxe: "inconnue" }, { payeur: "inconnu" }, { marches: null }, { marches: undefined }]) {
    assert.throws(() => indexerPaiements([{ ...paiement, ...champs }]));
  }
});
