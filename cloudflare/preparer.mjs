// Ne transmettre au Worker que les références de fiches utiles à la validation.
import { readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { construireMissions } from "../scripts/missions.mjs";

const cible = fileURLToPath(new URL("./.gen/", import.meta.url));
const racine = process.argv[2] ? resolve(process.argv[2]) : resolve(cible, "../..");
const donnees = name => readFile(resolve(racine, "public/donnees/" + name + ".json"), "utf8").then(JSON.parse);
const modules = [
  "lib/depot.mts", "lib/contribution-ia.mts", "lib/seniors.mts", "lib/noel.mts",
  "lib/recherche.mts", "lib/source-publique.mts", "data/lexique-seniors.json",
  "public/donnees/communes.json"
];
const [campagnes, marches, pieces, paiements, brut] = await Promise.all([
  donnees("campagnes"), donnees("marches"), donnees("collecte/file-documentaire"), donnees("paiements"),
  readFile(resolve(racine, "data/contrats.json"), "utf8").then(JSON.parse),
  ...modules.map(async path => {
    const destination = resolve(cible, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(resolve(racine, path), destination);
  })
]);
const fiches = Object.create(null);
for (const { id, city, code, year, dept } of [...campagnes, ...marches]) {
  if (!id || !city || !Number.isInteger(year) || Object.hasOwn(fiches, id)) {
    throw new Error("Fiche absente ou identifiant en double.");
  }
  fiches[id] = { city, code: code || null, year, dept };
}
// Les scripts peuvent publier un marché du registre entre deux déploiements.
// Ces repères supplémentaires sont réservés au formulaire de dépôt.
const contrats = Object.create(null);
for (const { id, city, code, year, dept } of brut) {
  if (Object.hasOwn(fiches,id)) continue;
  if (typeof id!=="string" || id.length>250 || !/^(?:boamp|decp)-[a-zA-Z0-9_-]+$/.test(id) ||
      !city || !Number.isInteger(year) || Object.hasOwn(contrats,id)) {
    throw new Error("Référence de marché invalide ou en double.");
  }
  contrats[id] = { city, code: code || null, year, dept };
}
// Même filtre et même clé que l'édition publique, y compris sans dossier out/.
const ids = construireMissions(pieces,campagnes,paiements).missions.map(m => m.id);
if (ids.some(id => !/^m[0-9a-f]{16}$/.test(id)) || new Set(ids).size !== ids.length) {
  throw new Error("Liste de missions incohérente.");
}
await Promise.all([
  writeFile(resolve(cible, "fiches.json"), JSON.stringify(fiches)),
  writeFile(resolve(cible, "contrats.json"), JSON.stringify(contrats)),
  writeFile(resolve(cible, "missions.json"), JSON.stringify(ids))
]);
console.log("Index de validation actualisé pour " + Object.keys(fiches).length + " fiches, " +
  Object.keys(contrats).length + " autres marchés et " + ids.length + " missions.");
