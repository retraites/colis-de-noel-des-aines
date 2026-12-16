import assert from "node:assert/strict";
import test from "node:test";
import { configurerPages } from "../scripts/configurer-pages.mjs";

const sha = "0123456789abcdef0123456789abcdef01234567";
const depot = "retraites/colis-de-noel-des-aines";
const racine = new URL("../", import.meta.url);
const environnement = {
  GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: depot, GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "push", GITHUB_SHA: sha, GITHUB_ACTOR: "non-publie",
  DEPOT_PUBLIC: "https://colis-contributions.exemple.workers.dev/api/propositions"
};
const git = {
  "rev-parse HEAD": sha, "branch --show-current": "main",
  "config --get remote.origin.url": "https://github.com/" + depot + ".git",
  "rev-parse refs/remotes/origin/main": sha
};

function simulation(env = environnement, commandes = git) {
  const fichiers = new Map();
  const options = {
    env,
    commande: async (...args) => {
      const cle = args.join(" ");
      assert.ok(Object.hasOwn(commandes, cle), "Commande Git inattendue");
      return commandes[cle];
    },
    lire: async fichier => fichier.href === new URL("out/configuration.json", racine).href ? '{"depot":""}' : "[]",
    ecrire: async (fichier, texte, options) => {
      assert.ok(fichier.href.startsWith(new URL("out/", racine).href));
      const chemin = fichier.href.slice(racine.href.length);
      if (chemin.startsWith("out/revision-")) assert.equal(options.flag, "wx");
      fichiers.set(chemin, JSON.parse(texte));
    }
  };
  return { fichiers, options };
}

test("Pages marque uniquement la révision vérifiée, une fois la configuration et l’index écrits", async () => {
  for (const evenement of ["push", "workflow_dispatch"]) {
    const { fichiers, options } = simulation({...environnement, GITHUB_EVENT_NAME:evenement});
    await configurerPages(options);
    const chemin = "out/revision-" + sha + ".json";
    assert.deepEqual([...fichiers.keys()], ["out/configuration.json", "out/donnees/references-collecte.json", chemin]);
    assert.deepEqual(fichiers.get(chemin), {sha});
    assert.equal(fichiers.get("out/configuration.json").depot, environnement.DEPOT_PUBLIC);
  }
});

test("La configuration locale ne dépend pas de Git et ne produit aucun marqueur", async () => {
  const { fichiers, options } = simulation({}, {});
  await configurerPages(options);
  assert.deepEqual([...fichiers.keys()], ["out/configuration.json", "out/donnees/references-collecte.json"]);
  assert.equal(fichiers.get("out/configuration.json").depot, "");
});

test("Dépôt, branche, événement et SHA inattendus interrompent la préparation avant toute écriture", async () => {
  for (const changement of [
    {GITHUB_REPOSITORY: "autre/depot"}, {GITHUB_REF: "refs/heads/essai"},
    {GITHUB_EVENT_NAME:"pull_request"}, {GITHUB_SHA:undefined}, {GITHUB_SHA:sha.toUpperCase()},
    {GITHUB_SHA:"../" + sha}, {GITHUB_SHA:sha.slice(0,39)}
  ]) {
    const { fichiers, options } = simulation({...environnement, ...changement}, {});
    await assert.rejects(configurerPages(options), /Contexte de publication/);
    assert.equal(fichiers.size, 0);
  }
  for (const changement of [
    {"rev-parse HEAD":"a".repeat(40)}, {"branch --show-current":"autre"},
    {"config --get remote.origin.url":"https://github.com/autre/colis-de-noel-des-aines"},
    {"branch --show-current":"", "rev-parse refs/remotes/origin/main":"a".repeat(40)}
  ]) {
    const { fichiers, options } = simulation(environnement, {...git, ...changement});
    await assert.rejects(configurerPages(options), /révision Git/);
    assert.equal(fichiers.size, 0);
  }
});

test("Un HEAD détaché doit correspondre à la référence distante de main", async () => {
  const { fichiers, options } = simulation(environnement, {
    ...git, "branch --show-current":"", "config --get remote.origin.url":"https://github.com/" + depot
  });
  await configurerPages(options);
  assert.deepEqual(fichiers.get("out/revision-" + sha + ".json"), {sha});
});

test("Une préparation incomplète ne laisse aucun marqueur", async () => {
  const { fichiers, options } = simulation();
  const ecrire = options.ecrire;
  options.ecrire = async (fichier, ...args) => {
    if (fichier.href.endsWith("/references-collecte.json")) throw Error("Échec du test");
    await ecrire(fichier, ...args);
  };
  await assert.rejects(configurerPages(options), /Échec du test/);
  assert.deepEqual([...fichiers.keys()], ["out/configuration.json"]);
});
