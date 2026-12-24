import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

// Exercer la règle de la page et celle du service sans charger React ni la base.
async function regle(fichier, nom) {
  const source = await readFile(new URL("../" + fichier, import.meta.url), "utf8");
  const bloc = source.match(new RegExp("^function " + nom + "\\([\\s\\S]*?^}", "m"));
  assert.ok(bloc, nom);
  return runInNewContext("(" + (fichier.endsWith(".tsx") ? stripTypeScriptTypes(bloc[0]) : bloc[0]) + ")");
}
const [sensible, texte] = await Promise.all([
  regle("portable/demandes-confidentialite.tsx", "sensible"),
  regle("cloudflare/droits.mjs", "texte"),
]);

// Références fictives. Dix de leurs chiffres ressemblent à un numéro de téléphone.
const references = [
  "06399812-34ab-4cde-8fab-abcdefabcdef", "abcdef06-3998-4123-8abc-defabcdefabc",
  "1fd0e7c6-f2a8-4447-a8aa-0639981234d3", "1fd0e7c6-f2a8-4447-a8aa-ab0639981234",
  "1FD0E7C6-F2A8-4447-A8AA-0639981234D3",
];

test("la page et le service acceptent les références de dépôt sans les modifier", () => {
  for (const reference of references) {
    const message = "Mise à jour de la référence " + reference + ".\nMerci.";
    assert.equal(sensible(message), false, reference);
    assert.equal(texte(message), message);
  }
});

test("la page et le service refusent un numéro de téléphone, même à côté d’une référence", () => {
  for (const numero of ["06 39 98 12 34", "0639981234", "06.39.98.12.34", "+33 6 39 98 12 34", "0033639981234"]) {
    for (const reference of references) {
      for (const message of ["Contact au " + numero, "Référence " + reference + ", contact au " + numero,
        reference + " " + numero, numero + " " + reference, reference + "-" + numero, numero + "-" + reference]) {
        assert.equal(sensible(message), true, message);
        assert.equal(texte(message), null, message);
      }
    }
  }
  // Une référence incomplète ou prolongée reste contrôlée comme un texte ordinaire.
  for (const message of ["Référence f2a8-4447-a8aa-0639981234d3", "Référence 1fd0e7c6-f2a8-4447-a8aa-0639981234d3a"]) {
    assert.equal(sensible(message), true, message);
    assert.equal(texte(message), null, message);
  }
});
