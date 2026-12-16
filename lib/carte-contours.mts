import type { MultiPolygon, Polygon, Position } from "geojson";
import type { PointCommune, Territoire } from "./carte-territoires.mts";
import donnees from "../public/donnees/carte/territoires.json" with { type: "json" };

type Geometrie = Polygon | MultiPolygon;
type Cadre = [sud: number, ouest: number, nord: number, est: number];
const contours = donnees as unknown as Record<string, Geometrie>;

function polygones(geo: Geometrie) {
  return geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates;
}

function emprise(geo: Geometrie): Cadre {
  const cadre: Cadre = [90, 180, -90, -180];
  for (const [anneau] of polygones(geo)) {
    for (const [x, y] of anneau) {
      cadre[0] = Math.min(cadre[0], y);
      cadre[1] = Math.min(cadre[1], x);
      cadre[2] = Math.max(cadre[2], y);
      cadre[3] = Math.max(cadre[3], x);
    }
  }
  return cadre;
}

// Pôles d’inaccessibilité du polygone principal, dans l’ordre latitude, longitude.
// Ces repères représentent un périmètre et ne désignent pas des lieux de retrait.
const ancres: Record<string, [number, number]> = {
  "CD-13": [43.68297, 4.84175],
  "CIAS-262904113": [48.04128, -4.46969],
  "EPCI-200023372": [45.94384, 6.91899],
  "CT-978": [18.08419, -63.04341],
};
const formes = new Map(Object.entries(contours).map(([code, geo]) =>
  [code, { geo, cadre: emprise(geo), ancre: ancres[code] }]));

export type Surface = Territoire & { geo: Geometrie; cadre: Cadre; ancre: [number, number] };
export type VueCarte = { points: PointCommune[]; surfaces: Surface[] };

export function zoneDe(t: Territoire) {
  return /^(97|98)\d$/.test(t.dept) ? t.dept : "metropole";
}

// Les campagnes collectives restent séparées du décompte municipal.
// On ouvre aussi une carte lorsqu'une sélection ne contient que des surfaces.
export function vuesCarte(points: Map<string, PointCommune[]>, lieux: Territoire[]) {
  const vues = new Map<string, VueCarte>();
  for (const [id, liste] of points) vues.set(id, { points: liste, surfaces: [] });
  for (const lieu of lieux) {
    const forme = formes.get(lieu.code);
    if (!forme) continue;
    const zone = zoneDe(lieu);
    if (!vues.has(zone)) vues.set(zone, { points: [], surfaces: [] });
    vues.get(zone)!.surfaces.push({ ...lieu, ...forme });
  }
  return vues;
}

// Miniature de la collectivité ultramarine, tirée du même contour que la carte.
export function miniature({ geo, cadre: [s, o, n, e] }: Surface) {
  const cos = Math.cos((s + n) * Math.PI / 360);
  const k = Math.min(72 / ((e - o) * cos), 36 / (n - s));
  const position = ([x, y]: Position) =>
    (40 + (x - (o + e) / 2) * k * cos).toFixed(2) + "," +
    (21 - (y - (s + n) / 2) * k).toFixed(2);
  return polygones(geo).flatMap(p => p.map(a => "M" + a.map(position).join("L") + "Z")).join("");
}
