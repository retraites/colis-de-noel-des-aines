import test from "node:test";
import assert from "node:assert/strict";
import { habitants65, depenseParHabitant65 } from "../lib/population-seniors.mts";
import communes from "../public/donnees/communes.json" with { type: "json" };
import effectifs from "../public/donnees/population-65-plus.json" with { type: "json" };

const fiche = { code: "25031", city: "Audincourt", year: 2025, amount: 18429.55, amountKind: "depense" };
test("Insee RP 2023 : périmètre, absence et zéro restent distincts", () => {
  assert.equal(habitants65("87116", "Peyrat-de-Bellac"), 343.79376);
  assert.equal(habitants65("02360", "Guignicourt"), null);
  assert.equal(habitants65(null, "Inconnu"), null);
  const vide = communes.find(([code]) => effectifs[code] === 0);
  const absent = communes.find(([code]) => code.startsWith("976"));
  assert.equal(habitants65(...vide), 0);
  assert.equal(habitants65(...absent), null);
  for (const [code, city] of [vide, absent])
    assert.equal(depenseParHabitant65({ ...fiche, code, city }), null);
});
test("Dépense par habitant de 65 ans ou plus calculée sans arrondi intermédiaire", () => {
  assert.equal(depenseParHabitant65(fiche).replace(/\s/g," "), "6,13 €");
  const cas = { ...fiche, code: "87116", city: "Peyrat-de-Bellac", amount: 34379.376 };
  assert.equal(depenseParHabitant65(cas).replace(/\s/g," "), "100,00 €");
  for (const amountKind of ["budget", "commande", "plafond", "estime", null])
    assert.equal(depenseParHabitant65({ ...cas, amountKind }), null);
  for (const amount of [null, -1, NaN, Infinity])
    assert.equal(depenseParHabitant65({ ...cas, amount }), null);
  assert.equal(depenseParHabitant65({ ...cas, year: 2022 }), null);
});
