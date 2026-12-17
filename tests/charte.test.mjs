import test from "node:test";
import assert from "node:assert/strict";
import edition from "../data/edition.json" with {type:"json"};
import { pages, descriptions } from "../portable/pages.mjs";
import { attribution, noticeLicence } from "../portable/licence.mjs";
import { cleBrouillon, remarqueDepot, signalCorrection } from "../lib/brouillon-contribution.mts";
import { validerFormulaire, empreinteDepot } from "../lib/depot.mts";
import { demande } from "../cloudflare/automate.mjs";

test("La notice suit l’édition du catalogue et précise les limites de la licence", () => {
  assert.ok(pages.charte && descriptions.charte);
  assert.match(attribution, /Collectif « Les colis de Noël des aînés »/);
  assert.ok(attribution.includes("https://colisnoelretraites.fr/") && attribution.includes(edition.date));
  assert.ok(noticeLicence.includes(attribution));
  for (const mention of ["https://www.data.gouv.fr/pages/legal/licences/etalab-2-0", "seules données",
    "habilité", "documents sources", "marques", "visuels", "code", "données de tiers"]) {
    assert.ok(noticeLicence.includes(mention), mention);
  }
});

test("Une contestation utilise le dépôt existant sans écraser un brouillon ni masquer une nouvelle pièce", async () => {
  const cible = {commune:"Peyrat-de-Bellac", annee:"2025", fiche:""};
  assert.notEqual(cleBrouillon(cible), cleBrouillon(cible, true));
  const deposer = (texte, correction) => validerFormulaire({
    ...cible, source:"https://mairie.example/bilan.pdf", observations:remarqueDepot(texte, correction),
  }, () => undefined);
  for (const remarque of ["", "Page 2, le bilan porte sur les colis remis.", "a".repeat(3500 - signalCorrection.length)]) {
    const simple = deposer(remarque, false), contestation = deposer(remarque, true);
    assert.equal(simple.observations, remarque);
    assert.equal(demande(simple.observations), false);
    assert.equal(demande(contestation.observations), true);
    assert.ok(contestation.observations.includes(remarque));
    assert.notEqual(await empreinteDepot(simple), await empreinteDepot(contestation));
  }
});
