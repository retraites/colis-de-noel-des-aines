import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { preparerPWA } from "../portable/pwa.mjs";
import { fichierFragment } from "../portable/lire-fragment.mjs";

const source = nom => new URL("../public/" + nom, import.meta.url);

async function edition(t) {
  const dossier = await mkdtemp(join(tmpdir(), "test-pwa-colis-"));
  t.after(() => rm(dossier, {recursive:true, force:true}));
  const sortie = pathToFileURL(dossier + "/");
  const manifeste = {
    "registre.tsx":{file:"assets/registre-abc.js", imports:["commun"], dynamicImports:["proposer"]},
    commun:{file:"assets/public-123.js"}, proposer:{file:"assets/proposer-prive.js"},
    "../interface/carte-communale.tsx":{file:"assets/carte-communale-abc.js", name:"carte-communale"},
    "style.css":{file:"assets/style-ab.css"},
  };
  const fichiers = {
    ".vite/manifest.json":JSON.stringify(manifeste), "fiches/commune-1.json":"{}",
    "index.html":"Accueil", "commune.html":"Commune", "fiche.html":"Campagne", "marche.html":"Marché",
    "visuels/noel-mobile.avif":"mobile", "visuels/noel-large.avif":"bureau",
    "visuels/carte-mobile.webp":"mobile", "visuels/carte-moyenne.webp":"tablette", "visuels/carte-large.webp":"bureau",
    "partager.js":"partager", "visuel-partage.mjs":"visuel", "partage.css":"styles",
    "qr-partage.js":"qr", "visuels/qr-accueil.png":"affiche",
    "visuels/panier.webp":"panier", "visuels/houx.svg":"houx",
    "visuels/neige.svg":"neige", "visuels/village.svg":"village",
  };
  await Promise.all(Object.entries(fichiers).map(async ([nom, texte]) => {
    const chemin = join(dossier, nom);
    await mkdir(dirname(chemin), {recursive:true});
    await writeFile(chemin, texte);
  }));
  await Promise.all(["hors-ligne.html", "favicon.svg", "app.webmanifest", "pwa.js"].map(nom =>
    copyFile(source(nom), new URL(nom, sortie))));
  await preparerPWA(sortie);
  return sortie;
}

function stockage() {
  const espaces = new Map();
  return {
    espaces,
    async open(nom) {
      if (!espaces.has(nom)) espaces.set(nom, new Map());
      const contenu = espaces.get(nom);
      return {
        async put(cle, r) { contenu.set(cle, r); },
        async keys() { return [...contenu.keys()].map(url => new Request(url)); },
        async delete(cle) { return contenu.delete(cle.url || cle); },
      };
    },
    async match(cle, {cacheName}) { return espaces.get(cacheName)?.get(cle)?.clone(); },
    async keys() { return [...espaces.keys()]; },
    async delete(nom) { return espaces.delete(nom); },
  };
}

async function avecChoix(scope) {
  const caches = stockage();
  const choix = await caches.open("colis-noel:" + scope + ":choix");
  await choix.put(scope + "etat-lecture", new Response("oui"));
  return caches;
}

async function worker(sortie, scope, caches = stockage()) {
  const evenements = {};
  const requetes = [];
  const serveur = new Map();
  const etat = {enLigne:true, requetes, serveur, caches};
  const url = nom => new URL(nom, scope).href;
  const self = {
    registration:{scope}, clients:{claim() {}}, skipWaiting() {},
    addEventListener(type, cb) { evenements[type] = cb; },
  };
  const fetch = async (req, options) => {
    const chemin = (req.url || req).slice(scope.length);
    if (chemin.startsWith("fiches/")) assert.equal(options?.cache, "no-store");
    requetes.push(chemin);
    if (!etat.enLigne) throw new Error("Hors ligne");
    return serveur.get(chemin)?.clone() || new Response(chemin);
  };
  runInNewContext(await readFile(new URL("sw.js", sortie), "utf8"), {self, caches, fetch, URL, Response, crypto, btoa});
  async function envoyer(type, attributs = {}) {
    const attentes = [];
    let reponse;
    evenements[type]({...attributs, waitUntil:p => attentes.push(p), respondWith:p => {reponse = p;}});
    const resultat = await reponse;
    await Promise.all(attentes);
    return resultat;
  }
  await envoyer("install");
  await envoyer("activate");
  etat.requete = (nom, opts) => envoyer("fetch", {request:new Request(url(nom), opts)});
  etat.visite = nom => envoyer("message", {data:"dossier-consulte", source:{url:url(nom)}});
  return etat;
}

test("Manifeste installable sous un préfixe et icônes de formats distincts", async () => {
  const m = JSON.parse(await readFile(source("app.webmanifest"), "utf8"));
  assert.equal(m.display, "standalone");
  for (const nom of ["id", "scope", "start_url"]) assert.equal(m[nom], "./");
  assert.deepEqual(m.icons.map(i => [i.sizes, i.purpose]), [
    ["192x192","any"], ["512x512","any"], ["512x512","maskable"],
  ]);
  assert.ok(m.icons.every(i => i.src.startsWith("./icones/") && i.type === "image/png"));
  await Promise.all([["192",192],["512",512],["apple",180],["maskable",512]].map(async ([nom, cote]) => {
    const png = await readFile(source("icones/" + nom + ".png"));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [cote, cote]);
  }));
  const apercu = await readFile(source("visuels/partage-noel.png"));
  assert.deepEqual([apercu.readUInt32BE(16), apercu.readUInt32BE(20)], [1200, 630]);
});

test("L’installation répond au clic, propose une aide sans invite et reflète le mode installé", async () => {
  const evenements = {};
  const ecouter = (type, cb) => {evenements[type] = cb;};
  const bouton = {disabled:false, closest:s => s === "[data-installer]" ? bouton : null};
  let aide, invitations = 0;
  const document = {
    addEventListener:ecouter, head:{append() {}}, body:{append:el => {aide = el;}},
    querySelector:s => s === "[data-installer]" ? bouton : null, querySelectorAll:() => [bouton], getElementById:() => null,
    createElement:() => ({
      setAttribute(nom, valeur) {this[nom] = valeur;},
      showModal() {this.open = true;}, close() {this.open = false;},
    }),
  };
  runInNewContext(await readFile(source("pwa.js"), "utf8"), {
    document, navigator:{onLine:true}, matchMedia:() => ({matches:false}),
    window:{addEventListener:ecouter, isSecureContext:false},
  });
  const cliquer = () => evenements.click({target:bouton});
  evenements.beforeinstallprompt({preventDefault() {}, prompt() {invitations++;}, userChoice:{outcome:"dismissed"}});
  assert.equal(invitations, 0);
  await cliquer();
  assert.equal(invitations, 1);
  await cliquer();
  assert.equal(aide.open, true);
  assert.equal(aide["aria-labelledby"], "installer-titre");
  for (const support of ["iPhone", "Android", "Ordinateur"]) assert.ok(aide.innerHTML.includes(support));
  evenements.appinstalled();
  assert.equal(aide.open, false);
  assert.equal(bouton.disabled, true);
  assert.equal(bouton.textContent, "Application installée");
});

test("Dossiers communaux, campagne, année précise et marché publics consultables hors connexion", async t => {
  const sortie = await edition(t);
  for (const scope of ["https://exemple.fr/", "https://exemple.fr/mon-site/"]) {
    const app = await worker(sortie, scope, await avecChoix(scope));
    assert.ok(!app.requetes.some(n => n.startsWith("assets/") || n.startsWith("fiches/")));
    for (const [page, param, type, id] of [
      ["commune", "code=87116", "commune", "87116"],
      ["commune", "code=2A004&annee=2025", "annuel", "2A004_2025"],
      ["fiche", "id=87116-2025-ccas", "fiche", "87116-2025-ccas"],
      ["marche", "id=boamp-24-15342", "marche", "boamp-24-15342"],
    ]) {
      const lot = "fiches/" + fichierFragment(type, id);
      const lien = page + ".html?" + param;
      app.serveur.set(lot, Response.json({corps:{[id]:"Le dossier"}}));
      app.enLigne = true;
      if (id === "87116") await app.visite(lien);
      else await app.requete(lot);
      app.enLigne = false;
      assert.equal(await (await app.requete(lien)).text(), page + ".html");
      assert.equal((await (await app.requete(lot)).json()).corps[id], "Le dossier");
    }
    // Une commune sans fiche se lit aussi depuis son lot, jamais à la place d'une autre.
    app.serveur.set("fiches/" + fichierFragment("commune", "43010"), Response.json({corps:{}, modele:"", sansFiche:{"43010":["Arsac-en-Velay"]}}));
    app.enLigne = true;
    await app.visite("commune-43010.html");
    app.enLigne = false;
    assert.equal(await (await app.requete("commune.html?code=43010")).text(), "commune.html");
    assert.equal(await (await app.requete("")).text(), "index.html");
    assert.equal(await (await app.requete("commune.html?code=75056")).text(), "hors-ligne.html");
    for (const contenu of app.caches.espaces.values()) {
      assert.ok([...contenu.keys()].every(k => k.startsWith(scope) && !k.includes("?")));
    }
  }
});

test("Les actions privées, jetons, recherches libres, autres sites et autres préfixes ne passent pas par le cache", async t => {
  const app = await worker(await edition(t), "https://exemple.fr/site/");
  const debut = app.requetes.length;
  for (const chemin of ["https://tiers.fr/site/index.html", "/site-voisin/index.html", "configuration.json",
    "relecture.html", "alertes.html", "contribuer.html", "missions.html", "api/propositions", "prive/dossiers.json",
    "assets/proposer-prive.js", "commune.html?code=87116&token=test", "commune.html?code=87116&code=12345",
    "commune.html?code=87116&annee=2025&cle=test", "marche.html?id=1&secret=a", "fiche.html?id=../x",
    "index.html?q=monadresse", "pwa.js?jeton=x", "fiches/fiche-2.json?session=x"]) {
    assert.equal(await app.requete(chemin), undefined, chemin);
    await app.visite(chemin);
  }
  for (const opts of [{method:"POST"}, {cache:"no-store"}, {headers:{Authorization:"Bearer test"}}, {headers:{Range:"bytes=0-8"}}]) {
    assert.equal(await app.requete("fiches/commune-1.json", opts), undefined);
  }
  assert.equal(app.requetes.length, debut);
  assert.ok(await app.requete("assets/public-123.js"));
  const partage = ["partager.js", "partage.css", "visuel-partage.mjs", "qr-partage.js", "visuels/qr-accueil.png"];
  await Promise.all(partage.map(chemin => app.requete(chemin)));
  app.enLigne = false;
  for (const chemin of partage) assert.equal(await (await app.requete(chemin)).text(), chemin);
});

test("L’aperçu reste visible hors connexion et la carte interactive revient après consultation", async t => {
  const app = await worker(await edition(t), "https://exemple.fr/site/");
  const carte = ["assets/carte-communale-abc.js", "donnees/carte/metropole.geojson", "donnees/carte/reperes-metropole.json"];
  assert.ok(carte.every(chemin => !app.requetes.includes(chemin)));
  await Promise.all(carte.map(chemin => app.requete(chemin)));
  app.enLigne = false;
  for (const taille of ["mobile", "moyenne", "large"]) {
    const chemin = "visuels/carte-" + taille + ".webp";
    assert.equal(await (await app.requete(chemin)).text(), chemin);
  }
  for (const chemin of carte) assert.equal(await (await app.requete(chemin)).text(), chemin);
});

test("Limite des fragments, exclusions des réponses privées et invalidation à chaque changement de données", async t => {
  const sortie = await edition(t);
  const scope = "https://exemple.fr/prefixe/";
  const app = await worker(sortie, scope, await avecChoix(scope));
  for (let i=0; i<27; i++) {
    const nom = "fiches/annuel-" + i + ".json";
    app.serveur.set(nom, Response.json({corps:{}}));
    await app.requete(nom);
  }
  const memoire = [...app.caches.espaces.entries()].find(([k]) => k.endsWith(":dossiers"))[1];
  assert.equal(memoire.size, 24);
  assert.equal(memoire.has(scope + "fiches/annuel-0.json"), false);
  for (const r of [Response.json({}, {headers:{"Cache-Control":"private"}}),
    Response.json({}, {headers:{"Cache-Control":"no-store"}}), Response.json({a:"x".repeat(1024*1024)}),
    new Response("html"), new Response("", {status:404})]) {
    app.serveur.set("fiches/annuel-0.json", r);
    await app.requete("fiches/annuel-0.json");
    assert.ok(!memoire.has(scope + "fiches/annuel-0.json"));
  }
  const avant = await app.caches.keys();
  await app.caches.open("colis-noel:https://exemple.fr/voisin/:autre");
  await writeFile(new URL("fiches/commune-1.json", sortie), '{"edition":2}');
  await preparerPWA(sortie);
  await worker(sortie, scope, app.caches);
  const apres = await app.caches.keys();
  assert.ok(avant.filter(k => !k.endsWith(":choix")).every(k => !apres.includes(k)));
  assert.ok(apres.some(k => k.includes("/voisin/")));
});

test("Une nouvelle édition conserve les lots inchangés sans requête et écarte les corrections et retraits", async t => {
  const sortie = await edition(t);
  const scope = "https://exemple.fr/collectif/";
  const ancien = await worker(sortie, scope, await avecChoix(scope));
  const noms = ["87116","75056","62099"].map(code => "fiches/" + fichierFragment("commune", code));
  assert.equal(new Set(noms).size, 3);
  const initial = {corps:{"87116":"Dossier inchangé"}};
  for (const nom of noms) {
    ancien.serveur.set(nom, Response.json(initial));
    await ancien.requete(nom);
  }
  await Promise.all([
    writeFile(new URL(noms[0], sortie), JSON.stringify(initial)),
    writeFile(new URL(noms[1], sortie), '{"corps":{"75056":"Dossier rectifié"}}'),
    writeFile(new URL("partager.js", sortie), "nouvelle édition"),
  ]);
  await preparerPWA(sortie);
  const nouveau = await worker(sortie, scope, ancien.caches);
  assert.ok(!nouveau.requetes.some(n => n.startsWith("fiches/")));
  const memoire = [...nouveau.caches.espaces.entries()].find(([k]) => k.endsWith(":dossiers"))[1];
  assert.deepEqual([...memoire.keys()], [scope + noms[0]]);
  nouveau.enLigne = false;
  assert.equal(await (await nouveau.requete("commune.html?code=87116")).text(), "commune.html");
  assert.equal(await (await nouveau.requete("commune.html?code=75056")).text(), "hors-ligne.html");
  assert.equal(await (await nouveau.requete("commune.html?code=62099")).text(), "hors-ligne.html");
});

async function preferences(scope, caches, autonome = false) {
  const evenements = {};
  const ecouter = (type, cb) => {evenements[type] = cb;};
  const actif = "[data-activer-local]", effacer = "[data-effacer-local]";
  const statut = {textContent:""};
  const cibles = {[actif]:{}, [effacer]:{}, "[data-etat-local]":statut};
  const document = {
    addEventListener:ecouter, head:{append() {}}, createElement:() => ({}), getElementById:() => null,
    querySelector:s => cibles[s], querySelectorAll:() => [],
  };
  runInNewContext(await readFile(source("pwa.js"), "utf8"), {
    document, navigator:{onLine:true, serviceWorker:{}}, matchMedia:() => ({matches:autonome}),
    window:{addEventListener:ecouter, isSecureContext:true, caches},
    location:{href:scope + "confidentialite.html"}, caches, URL, Response,
  });
  const clic = cible => evenements.click({target:{closest:s => s === cible ? cibles[s] : null}});
  await new Promise(resolve => setImmediate(resolve));
  return {statut, activer:() => clic(actif), effacer:() => clic(effacer), installer:evenements.appinstalled};
}

test("Aucune copie de dossier par défaut, activation volontaire et effacement limité au site", async t => {
  const sortie = await edition(t);
  for (const scope of ["https://exemple.fr/", "https://exemple.fr/site/"]) {
    const app = await worker(sortie, scope);
    const options = await preferences(scope, app.caches);
    const nom = "fiches/" + fichierFragment("commune", "87116");
    const voisin = "colis-noel:" + scope + "voisin/:version:dossiers";
    await app.caches.open(voisin);
    const copies = async () => (await app.caches.keys()).filter(k =>
      k.startsWith("colis-noel:" + scope + ":") && k.endsWith(":dossiers"));
    app.serveur.set(nom, Response.json({corps:{"87116":"Exemple"}}));
    const debut = app.requetes.length;
    await app.visite("commune.html?code=87116");
    assert.equal(app.requetes.length, debut);
    await app.requete(nom);
    assert.deepEqual(await copies(), []);
    assert.match(options.statut.textContent, /désactivée/);
    await options.activer();
    assert.match(options.statut.textContent, /activée/);
    await app.requete(nom);
    assert.equal((await copies()).length, 1);
    await options.effacer();
    assert.match(options.statut.textContent, /effacées/);
    assert.deepEqual(await copies(), []);
    assert.ok((await app.caches.keys()).includes(voisin));
    assert.ok((await app.caches.keys()).some(n => n.endsWith(":pages")));
    const autonome = await preferences(scope, app.caches, true);
    assert.match(autonome.statut.textContent, /désactivée/);
    autonome.installer();
    await new Promise(resolve => setImmediate(resolve));
    await app.requete(nom);
    assert.deepEqual(await copies(), []);
    app.enLigne = false;
    assert.equal(await (await app.requete("commune.html?code=87116")).text(), "hors-ligne.html");
  }
});

test("Le premier démarrage autonome ou l’installation active les lots en l’absence de refus", async () => {
  const scope = "https://exemple.fr/test/";
  for (const autonome of [true,false]) {
    const caches = stockage();
    const options = await preferences(scope, caches, autonome);
    if (!autonome) {
      assert.equal((await caches.keys()).length, 0);
      options.installer();
      await new Promise(resolve => setImmediate(resolve));
    }
    const choix = await caches.match(scope + "etat-lecture", {cacheName:"colis-noel:" + scope + ":choix"});
    assert.equal(await choix.text(), "oui");
    assert.match(options.statut.textContent, /ligne activée/);
  }
});
