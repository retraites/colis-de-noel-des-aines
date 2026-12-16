import { readFileSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { ouvrir, importer, exporter, decider, repertoire } from "./redaction.mjs";

const [action, ...args] = process.argv.slice(2);
const db = ouvrir();
try {
  if (action === "liste") {
    const lignes = exporter(db).propositions.filter(p => !args[0] || p.etat === args[0]);
    console.log(JSON.stringify(lignes, null, 2));
  } else if (action === "exporter" && args[0]) {
    const chemin = resolve(args[0]);
    if (chemin.startsWith(repertoire + sep)) throw Error("Choisissez une destination privée hors de out.");
    writeFileSync(chemin, JSON.stringify(exporter(db), null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log("Sauvegarde créée.");
  } else if (action === "importer" && args[0]) {
    console.log(await importer(db, JSON.parse(readFileSync(args[0], "utf8"))));
  } else if (action === "decider" && args.length >= 3) {
    console.log(decider(db, ...args));
  } else {
    throw Error("Commandes disponibles — liste [état], importer fichier.json, exporter fichier.json, decider identifiant état motif [fiche]");
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally { db.close(); }
