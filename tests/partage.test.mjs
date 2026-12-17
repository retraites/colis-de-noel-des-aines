import test from "node:test";
import assert from "node:assert/strict";
import { donneesPartage, volumePartage } from "../lib/partage.mts";

const num = new Intl.NumberFormat("fr-FR").format;
const fiche = {
  city: "Amilly", year: 2025, q: 2500, approx: true,
  sources: [{ publisher: "Ville d’Amilly", url: "https://exemple.invalid/bilan" }],
};
const relire = r => JSON.parse(JSON.stringify(donneesPartage(r)));

test("Une borne garde sa mention dans la fiche, la carte PNG et le texte partagé", () => {
  const record = relire(fiche);
  assert.equal(record.approx, true);
  assert.deepEqual(record.sources, [{ publisher: "Ville d’Amilly" }]);
  const volume = volumePartage(record, num);
  assert.equal(volume.valeur, num(2500) + "*");
  assert.equal(volume.precision, " · borne ou arrondi");
  assert.equal(volume.texte, num(2500) + " unités · borne ou arrondi");
  assert.deepEqual(volume, volumePartage(donneesPartage(fiche), num));
});

test("Une quantité exacte, une quantité absente et un tarif restent distincts", () => {
  const exacte = relire({ ...fiche, q: 120, approx: false, unit: 24 });
  assert.deepEqual(volumePartage(exacte, num), { valeur: "120", precision: "", texte: "120 unités" });
  const sansVolume = relire({ ...fiche, q: null, amount: 3000, amountKind: "budget", tax: "TTC" });
  assert.equal(volumePartage(sansVolume, num), null);
  assert.equal(sansVolume.amount, 3000);
  assert.equal(sansVolume.amountKind, "budget");
  assert.equal(sansVolume.tax, "TTC");
});

test("Le partage d’un marché conserve la portée de la quantité annoncée", () => {
  const marche = relire({ q: 930, unit: "unités envisagées (environ, opération complète)", sources: [] });
  assert.equal(volumePartage(marche, num).texte, "930 unités envisagées (environ, opération complète)");
});
