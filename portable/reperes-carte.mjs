import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

// Ces noms orientent le lecteur, indépendamment des campagnes et de leurs filtres.
// Les deux îles de Wallis-et-Futuna et les collectivités 977 et 978 ne figurent
// pas dans l’annuaire communal. On réutilise leurs centres géographiques.
const horsCommunes = [
  ["97701", "Saint-Barthélemy"], ["97801", "Saint-Martin"],
  ["98611", "Futuna"], ["98613", "Wallis"],
];
const principaux = {
  metropole: [
    "75056", "13055", "69123", "33063", "31555", "44109", "59350",
    "67482", "29019", "06088", "63113", "87085", "2A004", "21231",
    "14118", "51454", "37261", "34172", "64445", "35238", "57463",
  ],
  971: ["97120", "97105", "97112", "97110", "97131"],
  972: ["97209", "97225", "97217", "97230"],
  973: ["97302", "97311", "97304", "97308", "97353"],
  974: ["97411", "97416", "97415", "97410"],
  976: ["97611", "97608", "97612", "97609"],
  987: ["98735", "98731", "98719", "98753", "98740", "98714", "98720", "98741", "98723"],
  988: ["98818", "98811", "98814", "98815", "98820", "98809", "98801"],
};

// Intersections d’une ligne horizontale avec les contours, trous compris.
function intersections(polygone, lat) {
  const x = [];
  for (const anneau of polygone) {
    for (let i = 1; i < anneau.length; i++) {
      const [x0, y0] = anneau[i - 1], [x1, y1] = anneau[i];
      if ((y0 > lat) !== (y1 > lat)) x.push(x0 + (lat - y0) * (x1 - x0) / (y1 - y0));
    }
  }
  return x.sort((a, b) => a - b);
}

const polygones = ({ geometry: g }) => g.type === "Polygon" ? [g.coordinates] : g.coordinates;
const contient = (formes, [lon, lat]) =>
  formes.some(p => intersections(p, lat).filter(x => x > lon).length % 2 === 1);

// Le centre de l’emprise d’une commune insulaire tombe parfois en mer.
// Dans ce cas, placer son nom au milieu du plus large segment terrestre sondé.
function ancrage(formes, centre) {
  if (contient(formes, centre)) return centre;
  let largeur = 0, point;
  for (const p of formes) {
    const y = p[0].map(([, lat]) => lat);
    const sud = Math.min(...y), nord = Math.max(...y);
    for (let i = 1; i < 10; i++) {
      const lat = sud + (nord - sud) * i / 10;
      const x = intersections(p, lat);
      for (let j = 1; j < x.length; j += 2) {
        if (x[j] - x[j - 1] <= largeur) continue;
        largeur = x[j] - x[j - 1];
        point = [Number(((x[j] + x[j - 1]) / 2).toFixed(5)), Number(lat.toFixed(5))];
      }
    }
  }
  if (!point || !contient(formes, point)) throw Error("Repère terrestre introuvable.");
  return point;
}

// Après un repère par département, ne garder que le premier nom par maille.
// Les mailles se resserrent au zoom et évitent de concentrer les noms en ville.
function niveauxMetropole(villes, centres) {
  const niveaux = new Map(principaux.metropole.map(code => [code, 3]));
  for (const [zoom, pas] of [[6, 0], [7, 2.5], [8, 4], [9, 6], [10, 7.5]]) {
    const vus = new Set();
    for (const [code, , dept] of villes) {
      const [lon, lat] = centres[code];
      const maille = pas ? Math.floor(lon * 0.7 * pas) + "/" + Math.floor(lat * pas) : dept;
      if (vus.has(maille)) continue;
      vus.add(maille);
      if (!niveaux.has(code)) niveaux.set(code, zoom);
    }
  }
  for (const [code] of villes.slice(0, 200)) if (!niveaux.has(code)) niveaux.set(code, 10);
  return niveaux;
}

const lire = nom => readFile(new URL("../" + nom, import.meta.url));
export async function genererReperes(sortie) {
  const [communes, effectifs, centres] = await Promise.all([
    lire("public/donnees/communes.json").then(JSON.parse),
    lire("public/donnees/population-65-plus.json").then(JSON.parse),
    lire("data/centres-communes.json.gz").then(gunzipSync).then(JSON.parse),
  ]);
  const dossier = new URL("donnees/carte/", sortie);
  await mkdir(dossier, { recursive: true });
  const zones = Map.groupBy([...communes, ...horsCommunes],
    ([code]) => /^(97|98)/.test(code) ? code.slice(0, 3) : "metropole");
  await Promise.all([...zones].map(async ([zone, villes]) => {
    const { features } = JSON.parse(await lire("public/donnees/carte/" + zone + ".geojson"));
    const priorite = principaux[zone] ?? [];
    const rang = code => priorite.includes(code) ? priorite.indexOf(code) : priorite.length;
    // L’effectif des 65 ans et plus donne un ordre de grandeur là où il existe.
    villes.sort(([a], [b]) => rang(a) - rang(b) || (effectifs[b] ?? 0) - (effectifs[a] ?? 0));
    const lignes = [];
    if (zone === "metropole") {
      const niveaux = niveauxMetropole(villes, centres);
      const terre = features.filter(f => f.properties.nature === "territoire").flatMap(polygones);
      for (const [code, nom] of villes) {
        if (niveaux.has(code) && contient(terre, centres[code])) {
          lignes.push([...centres[code], nom, niveaux.get(code)]);
        }
      }
    } else {
      // Dans les fonds ultramarins, les limites sont rangées par code Insee.
      const limites = features.filter(f => f.properties.nature === "limite").map(polygones);
      const codes = Object.keys(centres).filter(code => code.startsWith(zone)).sort();
      if (codes.length !== limites.length) throw Error("Limites à vérifier pour " + zone);
      for (const [code, nom] of villes) {
        const point = ancrage(limites[codes.indexOf(code)], centres[code]);
        const zoom = !priorite.length || priorite.includes(code) ? 3 : 6;
        lignes.push([...point, nom, zoom]);
      }
    }
    lignes.sort((a, b) => a[3] - b[3]);
    await writeFile(new URL("reperes-" + zone + ".json", dossier), JSON.stringify(lignes));
  }));
}
