import { test } from "node:test";
import assert from "node:assert/strict";
import { validerFormulaire, empreinteDepot } from "../lib/depot.mts";
import { anneeCourante, validerProposition } from "../lib/contribution-ia.mts";
import { ouvrir, deposer, exporter, importer, decider } from "../portable/redaction.mjs";
import campagnes from "../public/donnees/campagnes.json" with { type: "json" };

const source = "https://mairie.example/bulletin.pdf#page=11";
const piste = { commune: "Peyrat-de-Bellac", source };
const valider = champs => validerFormulaire(champs, id => campagnes.find(c => c.id === id));
const connue = campagnes.find(c => c.code === "87116" && c.year === 2021);

test("Une commune et un lien public suffisent pour apporter une piste sans date ni commentaire", async () => {
  const proposition = valider(piste);
  assert.equal(proposition.code, "87116");
  assert.equal(proposition.annee, null);
  assert.equal(proposition.observations, "");
  const empreinte = await empreinteDepot(proposition);
  for (const annee of ["", null]) {
    const p = valider({ ...piste, annee, observations: " ", code_insee: "87116", reference: crypto.randomUUID() });
    assert.equal(p.annee, null);
    assert.equal(await empreinteDepot(p), empreinte);
  }
  const datee = valider({ ...piste, annee: "2021" });
  assert.equal(datee.annee, 2021);
  assert.notEqual(await empreinteDepot(datee), empreinte);
  assert.equal(valider({ ...piste, observations: "p. 11" }).observations, "p. 11");
  assert.equal(valider({ ...piste, commune: "Saint-Denis", code_insee: "93066" }).code, "93066");
});

test("Une piste incomplète doit toujours avoir un lieu non ambigu et un lien public", () => {
  for (const champs of [
    { source: "" }, { source: "http://mairie.example" }, { source: "https://mairie.example/?token=prive" },
    { commune: "" }, { commune: "Saint-Denis" }, { code_insee: "75056" }, { reference: "prive" },
    { observations: "x".repeat(3501) }, { observations: 3 }, { organisme: "x".repeat(221) },
    { inconnu: "Champ non prévu" }, { fiche: "introuvable" },
    ...[0, 2003, anneeCourante() + 1, 2025.5, "12", "inconnue", false, {}, []].map(annee => ({ annee })),
  ]) assert.equal(typeof valider({ ...piste, ...champs }), "string", JSON.stringify(champs).slice(0,100));
  // La saisie simplifiée ne relâche pas les exigences d'une preuve structurée.
  assert.equal(validerProposition({ code_insee: "87116", url_source: source }), null);
});

test("Un complément garde le rattachement et l’année vérifiés de sa fiche", () => {
  const cible = { ...piste, fiche: connue.id, annee: null };
  assert.equal(valider(cible).annee, 2021);
  assert.equal(valider({ ...cible, annee: 2021 }).fiche, connue.id);
  for (const champs of [{ annee: 2022 }, { commune: "Brunoy" }, { code_insee: "91114" }])
    assert.equal(typeof valider({ ...cible, ...champs }), "string");
});

test("Une année non renseignée reste absente du reçu et des exports après dédoublonnage et réimport", async t => {
  const db = ouvrir(":memory:"), copie = ouvrir(":memory:");
  t.after(() => { db.close(); copie.close(); });
  const recu = await deposer(db, { ...piste, annee: null });
  assert.equal(recu.status, 201);
  assert.equal(recu.body.annee, null);
  assert.equal(recu.body.etat, "a_verifier");
  assert.equal((await deposer(db, piste)).status, 200);
  const original = JSON.parse(JSON.stringify(exporter(db)));
  assert.equal(original.propositions.length, 1);
  assert.equal(original.propositions[0].annee, null);
  assert.deepEqual(await importer(copie, original), { ajouts: 1, historique: 0 });
  assert.deepEqual(await importer(copie, original), { ajouts: 0, historique: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(exporter(copie))), original);
  assert.deepEqual(await importer(copie, {
    format: "panier-public/proposition", version: 1, proposition: piste,
  }), { ajouts: 0 });
  const autre = campagnes.find(c => c.code && c.code !== connue.code);
  assert.throws(() => decider(copie, recu.body.id, "integree", "Mauvaise commune", autre.id));
  const datee = await deposer(copie, { ...piste, annee: 2020 });
  assert.throws(() => decider(copie, datee.body.id, "integree", "Mauvaise année", connue.id));
  decider(copie, recu.body.id, "integree", "Année vérifiée en relecture", connue.id);
  assert.equal(exporter(copie).decisions[0].fiche, connue.id);
});
