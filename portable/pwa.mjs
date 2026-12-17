import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";

// Les imports statiques du registre et de la recherche sont publics. Laisser
// les outils de contribution et de relecture, chargés à part, hors du cache.
function ressources(manifeste) {
  const fichiers = new Set();
  function visiter(cle) {
    const module = manifeste[cle];
    if (!module || fichiers.has(module.file) || !/^assets\/[\w-]+\.(js|css)$/.test(module.file)) return;
    fichiers.add(module.file);
    for (const dep of module.imports || []) visiter(dep);
  }
  for (const cle of ["style.css", "registre.tsx", "suggestions.ts", "details.tsx"]) visiter(cle);
  for (const [cle, module] of Object.entries(manifeste)) {
    if (module.name === "carte-communale") visiter(cle);
  }
  return [...fichiers].sort();
}

export async function preparerPWA(sortie) {
  const lire = nom => readFile(new URL(nom, sortie));
  const [modele, lecteur, manifeste, fragments] = await Promise.all([
    readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
    readFile(new URL("lire-fragment.mjs", import.meta.url), "utf8"),
    lire(".vite/manifest.json"),
    readdir(new URL("fiches/", sortie)),
  ]);
  // Même algorithme et mêmes tailles de lots que le lecteur de chaque page.
  const noms = lecteur.split("export function contenuValide")[0].replace("export function", "function");
  if (!noms.includes("function fichierFragment") || noms.includes("export ")) throw Error("Lecteur de dossiers invalide");
  const partage = ["partager.js", "partage.css", "visuel-partage.mjs",
    "qr-partage.js", "visuels/qr-accueil.png",
    "visuels/panier.webp", "visuels/houx.svg", "visuels/neige.svg", "visuels/village.svg"];
  const carte = ["visuels/carte-mobile.webp", "visuels/carte-moyenne.webp", "visuels/carte-large.webp"];
  const modules = [...ressources(JSON.parse(manifeste)), "donnees/communes.json", ...partage, ...carte,
    "donnees/carte/metropole.geojson", "donnees/carte/reperes-metropole.json",
    "fonts/dm-sans.woff2", "fonts/dm-serif.woff2", "fonts/dm-serif-italic.woff2"];
  let code = modele.replace("/* NOM_FRAGMENT */", () => noms)
    .replace("/* MODULES_PUBLICS */ []", () => JSON.stringify(modules));
  const empreinte = createHash("sha256").update(code).update(manifeste);
  const lots = {};
  const fichiers = ["index.html", "commune.html", "fiche.html", "marche.html", "hors-ligne.html",
    "pwa.js", "app.webmanifest", "favicon.svg", "visuels/noel-mobile.avif", "visuels/noel-large.avif", ...partage, ...carte,
    ...fragments.filter(nom => nom.endsWith(".json")).sort().map(nom => "fiches/" + nom)];
  // Les lots ont des noms stables et changent avec les données. Ne pas les
  // recopier dans le worker, ni charger tout le registre en mémoire.
  for (let i = 0; i < fichiers.length; i += 16) {
    const bloc = fichiers.slice(i, i + 16);
    const hachages = await Promise.all(bloc.map(async n => createHash("sha256").update(await lire(n)).digest()));
    hachages.forEach((somme, j) => {
      empreinte.update(bloc[j]).update(somme);
      const m = /^fiches\/(annuel|commune|fiche|marche)-(\d{1,3})\.json$/.exec(bloc[j]);
      // Une entrée compacte par numéro de lot, sans liste de communes ni URL consultée.
      if (m) (lots[m[1]] ??= [])[Number(m[2])] = somme.subarray(0, 16).toString("base64");
    });
  }
  code = code.replace("/* EMPREINTES_LOTS */ {}", () => JSON.stringify(lots));
  const version = empreinte.digest("hex").slice(0, 24);
  await writeFile(new URL("sw.js", sortie), code.replace("__EDITION_PWA__", version));
}
