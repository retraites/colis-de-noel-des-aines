// Même règle pour l'édition du registre, les fiches et les téléchargements.
import { readFileSync } from "node:fs";
import { campagneNoel, marcheNoel, partDeNoel } from "../lib/noel.mts";

const { campagnes, marches } = JSON.parse(readFileSync(0, "utf8"));
const retenues = campagnes.filter(campagneNoel).map(partDeNoel);
if (retenues.some(c => !campagneNoel(c))) throw Error("Fiche de Noël incohérente");
process.stdout.write(JSON.stringify({
  campagnes: retenues,
  marches: marches.filter(marcheNoel),
}));
