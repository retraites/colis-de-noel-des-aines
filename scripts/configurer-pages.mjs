// Configurer uniquement le répertoire publié, après les tests.
import { readFile,writeFile } from "node:fs/promises";
import { lireIndex } from "../cloudflare/references.mjs";
const depot = (process.env.DEPOT_PUBLIC || "").trim();
if (depot && !/^https:\/\/colis-contributions\.[a-z0-9-]+\.workers\.dev\/api\/propositions$/.test(depot)) {
  throw Error("Adresse de réception invalide. Vérifiez la variable DEPOT_PUBLIC.");
}
const chemin = new URL("../out/configuration.json",import.meta.url);
const actuel = JSON.parse(await readFile(chemin,"utf8"));
await writeFile(chemin, JSON.stringify({...actuel,depot},null,2)+"\n");
console.log(depot ? "Formulaire en ligne activé." : "Propositions téléchargeables uniquement.");

// Seules les références déjà publiées passent dans l'index. Les pistes
// nationales brutes et les informations du dépôt privé en restent exclues.
const [campagnes,marches,pistes] = await Promise.all(
  ["public/donnees/campagnes.json","public/donnees/marches.json","data/marches-a-relire.json"]
    .map(async fichier=>JSON.parse(await readFile(new URL("../"+fichier, import.meta.url),"utf8"))));
const nationaux = new Set(pistes.map(m=>m.id));
const lignes = [...campagnes.filter(c=>c.code && c.id===c.code.toLowerCase()+"-2025-colis-de-noel-des-aines"),
                ...marches.filter(m=>nationaux.has(m.id))].map(({id,code,city,year,dept})=>[id,code,city,year,dept]);
const doc={version:1,lignes};
lireIndex(doc);
await writeFile(new URL("../out/donnees/references-collecte.json",import.meta.url), JSON.stringify(doc)+"\n");
console.log("Références complémentaires publiées",lignes.length);
