import Supercluster from "supercluster";
import type { PointCommune } from "./carte-territoires.mts";

type Position = { x: number; y: number };
type Groupe<T> = {
  cle: string;
  pos: T;
  nombre: number;
  villes: PointCommune[];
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

  // Les coordonnées d’une commune décident de sa visibilité, jamais le centre
  // du groupe. Un groupe peut chevaucher un bord du cadre dans les deux sens.
  function groupes<T extends Position>(bbox: [number, number, number, number], zoom: number,
    projeter: (lat: number, lon: number) => T, espacement: number) {
    const [ouest, sud, est, nord] = bbox;
    const visible = (p: PointCommune) =>
      p.lon >= ouest && p.lon <= est && p.lat >= sud && p.lat <= nord;
    const resultat: Groupe<T>[] = [];
    // Au niveau 14, Supercluster rend tous les points séparément. C'est
    // également ce qu'on souhaite pour les petites sélections ultramarines.
    const niveau = espacement === 0 ? 14 : Math.round(zoom);
    const candidats: { villes: PointCommune[]; lon: number; lat: number }[] = [];
    for (const f of index.getClusters([-180, -90, 180, 90], niveau)) {
      const prop = f.properties;
      const bruts = "cluster" in prop && prop.cluster
        ? index.getLeaves(prop.cluster_id, Infinity).map(p => lieux.get(p.properties.code)!)
        : [lieux.get(prop.code)!];
      const villes = bruts.filter(visible);
      if (!villes.length) continue;
      let [lon,lat] = f.geometry.coordinates;
      if (villes.length !== bruts.length) {
        lon = villes.reduce((s,p) => s + p.lon, 0) / villes.length;
        lat = villes.reduce((s,p) => s + p.lat, 0) / villes.length;
      }
      candidats.push({ villes, lon, lat });
    }
    // Fixer les groupes les plus denses, puis rattacher leurs voisins au
    // centre le plus proche. Un carré masquerait des pastilles en diagonale.
    candidats.sort((a,b) => b.villes.length - a.villes.length);
    for (const {villes, lat, lon} of candidats) {
      const pos = projeter(lat, lon);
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
        courant = { cle: "", pos, nombre: 0, villes: [] };
        resultat.push(courant);
      }
      courant.villes.push(...villes);
      courant.nombre += villes.length;
      // Clé liée aux codes présents pour ne jamais réutiliser un ancien
      // gestionnaire de clic quand la composition change au bord de la vue.
      courant.cle += "/" + villes.map(p => p.code).join("/");
    }
    return resultat;
  }

  return { groupes };
}
