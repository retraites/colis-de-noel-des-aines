import test from "node:test";
import assert from "node:assert/strict";
import { sansCoordonnees } from "../lib/source-publique.mts";

// Références fictives. Dix de leurs chiffres ressemblent à un numéro de téléphone.
const references = [
  "ab063998-1234-4cde-8fab-abcdefabcdef", "abcdef06-3998-4123-8abc-defabcdefabc",
  "1fd0e7c6-ab06-4998-8123-abcdefabcdef", "1fd0e7c6-f2a8-4447-a8aa-ab0639981234",
  "1FD0E7C6-F2A8-4447-A8AA-AB0639981234",
];

test("une référence de dépôt, de fiche ou de marché et un SIRET restent dans le texte", () => {
  for (const numero of [...references, "60288-2025-43-colis-de-fin-dannee-remis-aux-aines",
    "epci-200023372-2023-paniers-de-noel-des-aines-de-la-vallee", "decp-2694000990001724-1043178_15897300",
    "SIRET 21590386500016"]) {
    for (const texte of [numero, "Complète " + numero + ".\nMerci.", "Doublon (" + numero + "), page 9"])
      assert.equal(sansCoordonnees(texte), texte);
  }
  // Un nombre placé avant une référence ne forme pas un numéro avec elle.
  const texte = "Pièce 06 39981234-ab12-4cde-8fab-abcdefabcdef";
  assert.equal(sansCoordonnees(texte), texte);
});

test("un numéro de téléphone est retiré, même à côté d’une référence ou d’un SIRET", () => {
  const retire = "[téléphone retiré]";
  for (const numero of ["06 39 98 12 34", "0639981234", "06.39.98.12.34", "06-39-98-12-34",
    "+33 6 39 98 12 34", "+33639981234", "+33(0)639981234", "+330639981234", "0033 6 39 98 12 34",
    "0033639981234", "00330639981234"]) {
    for (const voisin of ["Mairie", "SIRET 21590386500016", ...references]) {
      for (const [avant, apres] of [["", ""], ["Contact au ", ", merci"], [voisin + " ", ""],
        [voisin + ",", "."], [voisin + "-", ""], ["", " " + voisin], ["", "-" + voisin]])
        assert.equal(sansCoordonnees(avant + numero + apres), avant + retire + apres);
    }
  }
  // Une référence incomplète ou prolongée reste contrôlée comme un texte ordinaire.
  for (const suite of ["Référence f2a8-4447-a8aa-ab", "Référence a1fd0e7c6-f2a8-4447-a8aa-ab"])
    assert.equal(sansCoordonnees(suite + "0639981234"), suite + retire);
  assert.equal(sansCoordonnees("Écrire à nom@example.org"), "Écrire à [courriel retiré]");
});
