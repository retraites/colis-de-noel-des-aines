// Configurer uniquement le répertoire publié, après les tests.
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { lireIndex } from "../cloudflare/references.mjs";

const publicGitHub = "retraites/colis-de-noel-des-aines";
const racine = new URL("../", import.meta.url);
const executer = promisify(execFile);

async function git(...args) {
  const { stdout } = await executer("git", args, { cwd: racine, timeout: 5000 });
  return stdout.trim();
}

async function revision(env, commande) {
  if (env.GITHUB_ACTIONS !== "true") return null;
  const sha = env.GITHUB_SHA;
  if (env.GITHUB_REPOSITORY !== publicGitHub || env.GITHUB_REF !== "refs/heads/main" ||
      !["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME) ||
      typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    throw Error("Contexte de publication Pages invalide.");
  }
  const [tete, branche, origine] = await Promise.all([
    commande("rev-parse", "HEAD"), commande("branch", "--show-current"),
    commande("config", "--get", "remote.origin.url")
  ]);
  if (tete !== sha || origine.replace(/\.git$/, "") !== "https://github.com/" + publicGitHub ||
      (branche !== "main" && (branche !== "" || await commande("rev-parse", "refs/remotes/origin/main") !== sha))) {
    throw Error("La révision Git ne correspond pas à la publication Pages.");
  }
  return sha;
}

export async function configurerPages({ env = process.env, commande = git, lire = readFile, ecrire = writeFile } = {}) {
  const sha = await revision(env, commande);
  const depot = (env.DEPOT_PUBLIC || "").trim();
  if (depot && !/^https:\/\/colis-contributions\.[a-z0-9-]+\.workers\.dev\/api\/propositions$/.test(depot)) {
    throw Error("Adresse de réception invalide. Vérifiez la variable DEPOT_PUBLIC.");
  }
  // Seules les références déjà publiées passent dans l'index. Les pistes
  // nationales brutes et les informations du dépôt privé en restent exclues.
  const configuration = new URL("out/configuration.json", racine);
  const [actuel, campagnes, marches, pistes] = await Promise.all(
    [configuration, "public/donnees/campagnes.json", "public/donnees/marches.json", "data/marches-a-relire.json"]
      .map(async fichier => JSON.parse(await lire(new URL(fichier, racine), "utf8"))));
  const nationaux = new Set(pistes.map(m => m.id));
  const lignes = [...campagnes.filter(c => c.code && c.id === c.code.toLowerCase()+"-2025-colis-de-noel-des-aines"),
                  ...marches.filter(m => nationaux.has(m.id))].map(({id,code,city,year,dept}) => [id,code,city,year,dept]);
  const doc = {version:1, lignes};
  lireIndex(doc);
  await ecrire(configuration, JSON.stringify({...actuel, depot}, null, 2)+"\n");
  await ecrire(new URL("out/donnees/references-collecte.json", racine), JSON.stringify(doc)+"\n");
  // Le chemin change à chaque révision. Marquer l'artefact après les deux
  // écritures, sans inclure le contexte du workflow dans le fichier.
  if (sha) {
    await ecrire(new URL("out/revision-"+sha+".json", racine), JSON.stringify({sha})+"\n", {flag:"wx"});
  }
  console.log(depot ? "Formulaire en ligne activé." : "Propositions téléchargeables uniquement.");
  console.log("Références complémentaires publiées", lignes.length);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await configurerPages();
