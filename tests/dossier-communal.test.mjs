import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anneesDossier, archiveADeplier, chiffresInconnus, depenseConstatee, etatDistribution, missionDepense, noelEnCours,
  nombreColis,
} from "../lib/dossier-communal.mts";
import {
  chercherDansAnnuaire, filtresAvances, lireVue, urlRegistre,
} from "../lib/navigation-registre.mts";

const campagne = { year: 2025, stage: "distribue", title: "Colis des aînés", q: null,
  amount: 1200, amountKind: "commande", tax: "TTC" };

test("Dossier communal, dernier Noël en tête et aucune addition de périmètres différents", () => {
  const etablissement = { ...campagne, title: "Colis en établissement", amountKind: "depense" };
  const paiement = { annee: 2025, montant: 990 };
  const fiches = Object.freeze([{ ...campagne, year: 2026 }, campagne, etablissement, { ...campagne, year: 2023 }]);
  const paiements = [paiement, { ...paiement, annee: 2024 }];
  const bilans = anneesDossier(fiches, paiements, "", true, 2026);
  assert.deepEqual(bilans.map(b => b.annee), [2026, 2025, 2024, 2023]);
  assert.deepEqual(bilans[1], { annee: 2025, campagnes: [campagne, etablissement], paiements: [paiement] });
  assert.deepEqual(bilans[2].campagnes, []);
  assert.deepEqual(anneesDossier(fiches, paiements, "2024", true, 2026), [bilans[2]]);
});

test("Le Noël en cours change en septembre", () => {
  for (const [date, annee] of [["2026-12-22", 2026], ["2027-01-15", 2026], ["2027-08-31", 2026], ["2027-09-01", 2027]]) {
    assert.equal(noelEnCours(date), annee, date);
  }
});

test("Dossier communal, lacune du Noël en cours explicite uniquement pour une commune actuelle", () => {
  const archive = { ...campagne, year: 2011 };
  const bilans = anneesDossier([archive], [], "", true, 2026);
  assert.deepEqual(bilans[0], { annee: 2026, campagnes: [], paiements: [] });
  assert.deepEqual(anneesDossier([archive], [], "", false, 2026), [bilans[1]]);
  assert.deepEqual(anneesDossier([archive], [], "2011", true, 2026), [bilans[1]]);
  // Une fiche du Noël précédent renseigne encore les habitants, une plus ancienne non.
  const annees = enCours => anneesDossier([archive, campagne], [], "", true, enCours).map(b => b.annee);
  assert.deepEqual(annees(2026), [2025, 2011]);
  assert.deepEqual(annees(2027), [2027, 2025, 2011]);
});

test("L'année dépliée comble les lacunes du Noël en tête", () => {
  const annoncee = { ...campagne, year: 2026, stage: "annonce", eligibility: null };
  const muette = { ...campagne, eligibility: null };
  const precise = { ...campagne, year: 2023, eligibility: "Habitants de 75 ans et plus." };
  const rang = (...fiches) => {
    const [principal, ...archives] = anneesDossier(fiches, [], "", true, 2026);
    return archiveADeplier(principal, archives);
  };
  assert.equal(rang(annoncee, muette, precise), 1);
  assert.equal(rang({ ...annoncee, eligibility: "Aînés de 70 ans et plus." }, precise), -1);
  assert.equal(rang(annoncee, muette), -1);
  assert.equal(rang(precise), 0);
  assert.equal(rang(), 0);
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
  for (const q of [null, undefined, 0, -3, 12.5]) assert.equal(nombreColis({ ...campagne, q }), null);
  assert.equal(etatDistribution({ ...campagne, title: "Colis · remise partielle" }), "Remise partielle attestée");
  assert.equal(etatDistribution({ ...campagne, stage: "indice" }), "Indice à vérifier");
  assert.equal(nombreColis({ ...campagne, q: 50, approx: true }), "Environ 50 colis remis");
  assert.equal(nombreColis({ ...campagne, q: 1, stage: "prepare" }), "1 colis préparé");
  assert.equal(nombreColis({ ...campagne, q: 50, stage: "annonce" }), "50 colis annoncés");
  assert.equal(nombreColis({ ...campagne, q: 34, stage: "achete" }), "34 colis commandés");
  // Seuls les chiffres qui manquent sont signalés, en une ligne.
  assert.equal(chiffresInconnus(false, false), "Dépense et nombre de colis inconnus");
  assert.equal(chiffresInconnus(false, true), "Dépense inconnue");
  assert.equal(chiffresInconnus(true, false), "Nombre de colis inconnu");
  assert.equal(chiffresInconnus(true, true), null);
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
