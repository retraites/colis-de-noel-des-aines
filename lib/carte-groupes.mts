import Supercluster from "supercluster";
import type { PointCommune } from "./carte-territoires.mts";

type Position = { x: number; y: number };
type Groupe<T> = {
  cle: string;
  pos: T;
  nombre: number;
  villes: PointCommune[];
  grappes: number[];
};

// L'ordre de tri du registre ne doit pas influencer le regroupement spatial.
export function indexCommunes(points: PointCommune[]) {
  const lieux = new Map(points.map(p => [p.code, p]));
  const index = new Supercluster<{ code: string }>({
    extent: 256, radius: 15, minPoints: 2, maxZoom: 13,
  });
  index.load([...points].sort((a,b) => a.code.localeCompare(b.code)).map(p => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    properties: { code: p.code },
  })));

  // Deux centroïdes voisins peuvent se recouvrir après la projection. Conserver
  // tous les identifiants réunis à l'écran pour restituer la liste exacte au clic.
  function groupes<T extends Position>(bbox: [number, number, number, number], zoom: number,
    projeter: (lat: number, lon: number) => T, espacement: number) {
    const resultat: Groupe<T>[] = [];
    const candidats = index.getClusters(bbox, Math.round(zoom));
    const taille = ({ properties: p }: typeof candidats[number]) =>
      "point_count" in p ? p.point_count : 1;
    // Fixer les groupes les plus denses, puis rattacher leurs voisins au
    // centre le plus proche. Un carré masquerait des pastilles en diagonale.
    candidats.sort((a,b) => taille(b) - taille(a));
    for (const f of candidats) {
      const [lon,lat] = f.geometry.coordinates;
      const pos = projeter(lat, lon);
      const prop = f.properties;
      let courant: Groupe<T> | undefined;
      let distance = espacement ** 2;
      for (const g of resultat) {
        const d = (g.pos.x - pos.x) ** 2 + (g.pos.y - pos.y) ** 2;
        if (d < distance) {
          distance = d;
          courant = g;
        }
      }
      if (!courant) {
        courant = { cle: "", pos, nombre: 0, villes: [], grappes: [] };
        resultat.push(courant);
      }
      if ("cluster" in prop && prop.cluster) {
        courant.grappes.push(prop.cluster_id);
        courant.cle += "/g" + prop.cluster_id;
        courant.nombre += prop.point_count;
      } else {
        courant.villes.push(lieux.get(prop.code)!);
        courant.cle += "/" + prop.code;
        courant.nombre++;
      }
    }
    return resultat;
  }

  function membres(g: Groupe<Position>) {
    return g.villes.concat(g.grappes.flatMap(id =>
      index.getLeaves(id, Infinity).map(f => lieux.get(f.properties.code)!)));
  }
  return { groupes, membres };
}
