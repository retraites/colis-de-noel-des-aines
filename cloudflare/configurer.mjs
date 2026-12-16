// Créer la configuration de déploiement locale, exclue du dépôt.
import { readFile, writeFile } from "node:fs/promises";
const id = process.argv[2]?.trim();
if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id || "") || !/[1-9a-f]/i.test(id)) {
  throw Error("Fournir le database_id attribué à la base D1.");
}
const configuration = JSON.parse(await readFile(new URL("wrangler.jsonc", import.meta.url), "utf8"));
configuration.d1_databases[0].database_id = id;
await writeFile(new URL("wrangler.local.jsonc", import.meta.url), JSON.stringify(configuration, null, 2)+"\n", { mode: 0o600 });
console.log("Configuration locale prête.");
