// Ne transmettre au Worker que les références de fiches utiles à la validation.
import { readFile, mkdir, writeFile, copyFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const cible = fileURLToPath(new URL("./.gen/", import.meta.url));
const racine = process.argv[2] ? resolve(process.argv[2]) : resolve(cible, "../..");
const donnees = name => readFile(resolve(racine, "public/donnees/" + name + ".json"), "utf8").then(JSON.parse);
const modules = [
  "lib/depot.mts", "lib/contribution-ia.mts", "lib/seniors.mts", "lib/noel.mts",
  "lib/recherche.mts", "lib/source-publique.mts", "data/lexique-seniors.json",
  "public/donnees/communes.json"
];
const [campagnes, marches] = await Promise.all([
  donnees("campagnes"), donnees("marches"),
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
await writeFile(resolve(cible, "fiches.json"), JSON.stringify(fiches));
console.log("Index de validation actualisé pour " + Object.keys(fiches).length + " fiches.");
