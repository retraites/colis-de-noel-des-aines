// Configurer uniquement le répertoire publié, après les tests.
import { readFile,writeFile } from "node:fs/promises";
const depot = (process.env.DEPOT_PUBLIC || "").trim();
if (depot && !/^https:\/\/colis-contributions\.[a-z0-9-]+\.workers\.dev\/api\/propositions$/.test(depot)) {
  throw Error("Adresse de réception invalide. Vérifiez la variable DEPOT_PUBLIC.");
}
const chemin = new URL("../out/configuration.json",import.meta.url);
const actuel = JSON.parse(await readFile(chemin,"utf8"));
await writeFile(chemin, JSON.stringify({...actuel,depot},null,2)+"\n");
console.log(depot ? "Formulaire en ligne activé." : "Propositions téléchargeables uniquement.");
