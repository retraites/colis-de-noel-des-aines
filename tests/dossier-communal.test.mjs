import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anneesDossier, depenseConstatee, etatDistribution, missionDepense, nombreColis,
} from "../lib/dossier-communal.mts";
import {
  chercherDansAnnuaire, filtresAvances, lireVue, urlRegistre,
} from "../lib/navigation-registre.mts";

const campagne = { year: 2025, stage: "distribue", title: "Colis des aînés", q: null,
  amount: 1200, amountKind: "commande", tax: "TTC" };

test("Dossier communal, Noël 2025 en tête et aucune addition de périmètres différents", () => {
  const etablissement = { ...campagne, title: "Colis en établissement", amountKind: "depense" };
  const paiement = { annee: 2025, montant: 990 };
  const fiches = Object.freeze([{ ...campagne, year: 2026 }, campagne, etablissement, { ...campagne, year: 2023 }]);
  const paiements = [paiement, { ...paiement, annee: 2024 }];
  const bilans = anneesDossier(fiches, paiements, "", true);
  assert.deepEqual(bilans.map(b => b.annee), [2025, 2026, 2024, 2023]);
  assert.deepEqual(bilans[0], { annee: 2025, campagnes: [campagne, etablissement], paiements: [paiement] });
  assert.deepEqual(bilans[2].campagnes, []);
  assert.deepEqual(anneesDossier(fiches, paiements, "2024", true), [bilans[2]]);
});

test("Dossier communal, lacune 2025 explicite uniquement pour une commune actuelle", () => {
  const archive = { ...campagne, year: 2011 };
  const bilans = anneesDossier([archive], [], "", true);
  assert.deepEqual(bilans[0], { annee: 2025, campagnes: [], paiements: [] });
  assert.deepEqual(anneesDossier([archive], [], "", false), [bilans[1]]);
  assert.deepEqual(anneesDossier([archive], [], "2011", true), [bilans[1]]);
});

test("Dépense constatée indépendante de la TVA, du stade et des autres valeurs financières", () => {
  for (const amountKind of ["budget", "commande", "devis", "valeur", "estime", "inconnu", null]) {
    assert.equal(depenseConstatee({ ...campagne, amountKind }), false);
  }
  for (const amount of [null, undefined, NaN, -1, Infinity, "1200"]) {
    assert.equal(depenseConstatee({ amountKind: "depense", amount }), false);
  }
  for (const tax of ["HT", "TTC", null]) {
    assert.equal(depenseConstatee({ ...campagne, amountKind: "depense", tax, stage: "achete" }), true);
  }
  assert.equal(depenseConstatee({ amountKind: "depense", amount: 0 }), true);
});

test("Seules les remises établies de 2025 sans dépense documentée ouvrent la mission", () => {
  assert.equal(missionDepense(campagne), true);
  assert.equal(missionDepense({ ...campagne, amount: null }), true);
  assert.equal(missionDepense(campagne, true), false);
  assert.equal(missionDepense({ ...campagne, amountKind: "depense" }), false);
  for (const year of [2024, 2026]) assert.equal(missionDepense({ ...campagne, year }), false);
  for (const stage of ["indice", "annonce", "prepare", "achete", "inconnu"]) {
    assert.equal(missionDepense({ ...campagne, stage }), false);
  }
});

test("La remise reste qualifiée même sans quantité et les annonces restent des annonces", () => {
  assert.equal(etatDistribution(campagne), "Remise attestée");
  assert.equal(nombreColis(campagne), "Quantité inconnue");
  assert.equal(etatDistribution({ ...campagne, title: "Colis · remise partielle" }), "Remise partielle attestée");
  assert.equal(etatDistribution({ ...campagne, stage: "indice" }), "Indice à vérifier");
  assert.equal(nombreColis({ ...campagne, q: 50, approx: true }), "Environ 50 colis remis");
  assert.equal(nombreColis({ ...campagne, q: 1, stage: "prepare" }), "1 colis préparé");
  assert.equal(nombreColis({ ...campagne, q: 50, stage: "annonce" }), "50 colis annoncés");
  assert.equal(nombreColis({ ...campagne, q: 34, stage: "achete" }), "34 colis commandés");
});

test("Lien de registre partageable, distinction entre dépense constatée et montant publié", () => {
  const lire = q => lireVue(q, [2026, 2025], [2026, 2025]);
  const { tab, vue } = lire("?annee=2025&montant=depense");
  assert.equal(vue.f.money, "depense");
  assert.deepEqual(filtresAvances(vue.f), ["money"]);
  const lien = urlRegistre("https://exemple.fr/collectif/index.html#registre", tab, vue);
  assert.equal(lien.searchParams.get("montant"), "depense");
  assert.deepEqual(lire(lien.search), { tab, vue });
  assert.equal(chercherDansAnnuaire(vue.f, 2026).f.money, false);
  assert.equal(lire("?montant=1").vue.f.money, true);
  assert.equal(lire("?vue=marches&montant=1").vue.f.money, true);
  for (const onglet of ["marches", "communes"]) {
    assert.equal(lire("?vue=" + onglet + "&montant=depense").vue.f.money, false);
    assert.equal(urlRegistre(lien, onglet, vue).searchParams.has("montant"), false);
  }
});
