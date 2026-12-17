import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliserPreuves } from "../lib/preuves.mjs";
import { preuvesColis } from "../portable/preuves.mjs";

const source = {url: "https://presse.example.org/edition.pdf#page=19", date: "2025-12"};
const fiche = {fiche: "f1", code: "01001", annee: 2025, perimetre: "commune",
  nature: "campagne", etat: "annonce", references: [source]};
const montant = {nature: "depense", centimes: 61230, taxe: null};
const lire = (...fiches) => normaliserPreuves("transport-scolaire", fiches).preuves;

test("Noyau réutilisable, identifiants stables, page, date partielle et tiers", () => {
  const b = {...fiche, fiche: "f2", references: [{url: "https://presse.example.org/edition.pdf?utm_source=x#page=33"}]};
  const [un, deux] = lire(fiche, b);
  assert.deepEqual(lire(b, fiche), [un, deux]);
  assert.equal(un.id, "transport-scolaire:campagne:f1");
  assert.equal(un.code, "01001");
  assert.equal(un.references[0].page, 19);
  assert.equal(un.references[0].date, "2025-12");
  assert.equal(un.references[0].document, deux.references[0].document);
  assert.equal(lire({...fiche, etat: "distribue"})[0].id, un.id);
  assert.throws(() => lire(fiche, fiche), /unicité/);
});

test("Aucune note libre, coordonnée, URL de connexion ou donnée privée dans la projection", () => {
  const prive = "contenu-confidentiel";
  const urls = ["https://mairie.example.org/?token=", "https://mairie.example.org/?key=",
    "https://mairie.example.org/#access_token=", "https://mairie.example.org/?mail=" + prive + "%40",
    "https://localhost/", "https://127.0.0.1/", "http://mairie.example.org/", "javascript:"];
  const [ligne] = lire({...fiche, note: prive, auteur: prive, references:
    [...urls.map(u => ({url: u + prive})), {...source, publisher: prive, locator: prive, title: prive}]});
  assert.equal(JSON.stringify(ligne).includes(prive), false);
  assert.equal(ligne.references.filter(r => r.url).length, 1);
  assert.throws(() => lire({...fiche, montant, references: [{url: "https://localhost/"}]}), /justificatif/);
});

test("Aucun montant payé déduit des commandes, budgets, estimations, plafonds ou marchés", () => {
  for (const nature of ["budget", "commande", "estimation", "plafond", "devis", "valeur"]) {
    const [r] = lire({...fiche, etat: "distribue", montant: {...montant, nature}});
    assert.equal(r.depense, null);
    assert.deepEqual(r.indication, {...montant, nature});
  }
  assert.equal(lire({...fiche, prix: 10, quantite: 34})[0].depense, null);
  assert.throws(() => lire({...fiche, nature: "marche", etat: "execution", montant}), /nature/);
  assert.throws(() => lire({...fiche, montant: {...montant, centimes: 12.5}}), /montant/);
  assert.deepEqual(lire({...fiche, montant})[0].depense, {centimes: 61230, taxe: null});
});

const campagne = {id: "00101-colis", code: "00101", year: 2025, stage: "distribue", sources: [source],
  amountKind: "depense", amount: 612.30, tax: null};
const lot = {campagnes: [campagne], marches: [], paiements: [], journal: []};

test("Un paiement public reproduit sur une fiche reste compté une seule fois", () => {
  const paiement = {code: "00101", annee: 2025, centimes: 61230, taxe: null,
    source: "https://presse.example.org/edition.pdf", page: 19};
  const {preuves} = preuvesColis({...lot, paiements: [paiement],
    marches: [{...campagne, id: "lot", amount: 90000, stage: "attribution", code: null}]});
  assert.equal(preuves.filter(r => r.depense).length, 1);
  assert.equal(preuves[0].paiement, preuves[2].id);
  assert.equal(preuves[1].perimetre, "non_precise");
  assert.equal(preuves[1].indication.nature, "marche");
  assert.throws(() => preuvesColis({...lot, paiements: [{...paiement, page: 20}]}), /recouper/);
});

test("Historique vérifiable d’une fiche renommée, révisée et rectifiée, sans note libre", () => {
  const label = "Rectification de la dépense de Noël 2025";
  const c = {...campagne, sources: [{...source, title: label}],
    observations: [{label, sourceIndex: 0, value: "Le total payé passe de 1 800,00 € à 612,30 €."}]};
  const {preuves: [r]} = preuvesColis({...lot, campagnes: [c], anciennes: {ancien: c.id}, revisions: {[c.id]: c}});
  assert.deepEqual(r.corrections, [{type: "identifiant", ancien: "ancien"}, {type: "revision"},
    {type: "depense", avant: 180000, apres: 61230, source: 0}]);
  assert.throws(() => preuvesColis({...lot, campagnes: [{...c, amount: 20}]}), /rectification/);
});
