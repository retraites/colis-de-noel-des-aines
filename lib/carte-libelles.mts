export type Ville = [lon: number, lat: number, nom: string, zoom: number];
type Genre = "ville" | "mer" | "pays";
type Repere = [lon: number, lat: number, nom: string, genre: Genre];
const contexte: Record<string, Repere[]> = {
  metropole: [
    [-1.6, 50.3, "La Manche", "mer"], [-4, 45.55, "Golfe de Gascogne", "mer"],
    [5.0, 42.25, "Mer Méditerranée", "mer"], [-0.75, 41.75, "Espagne", "pays"],
    [9.75, 45.0, "Italie", "pays"], [8.32, 46.73, "Suisse", "pays"],
    [9.8, 49.25, "Allemagne", "pays"], [4.77, 50.78, "Belgique", "pays"],
  ],
  "973": [[-55.4, 4.2, "Suriname", "pays"], [-51.4, 2.8, "Brésil", "pays"]],
  "978": [[-63.062, 18.030, "Sint Maarten", "pays"]],
};

export type Rect = { x: number; y: number; w: number; h: number };
function chevauche(a: Rect, b: Rect) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
type Point = { x: number; y: number };

// Même placement sur le fond pré-rendu et pendant la navigation Leaflet.
export function etiquettes(zone: string, villes: Ville[], campagnes: Ville[], zoom: number,
  taille: Point, zones: Rect[], projeter: (lat: number, lon: number) => Point,
  mesurer: (nom: string, genre: Genre) => number) {
  const resultat: {nom:string; genre:Genre; x:number; y:number; w:number; ancre?:Point}[] = [];
  const noms = new Set<string>();
  function afficher(lon: number, lat: number, nom: string, genre: Genre, prioritaire = false) {
    const p = projeter(lat, lon);
    if (p.x < 0 || p.y < 0 || p.x > taille.x || p.y > taille.y) return;
    const identifiant = nom + ":" + lon.toFixed(3) + ":" + lat.toFixed(3);
    if (noms.has(identifiant)) return;
    const ville = genre === "ville";
    const w = Math.ceil(mesurer(genre === "pays" ? nom.toUpperCase() : nom, genre))
      + (genre === "pays" ? 2 * nom.length : 5);
    const h = 18;
    const positions = ville
      ? [[6,-9],[-w-6,-9],[-w/2,-24],[-w/2,6],[17,-9],[-w-17,-9],[-w/2,-35],[-w/2,17],
         [12,-28],[-w-12,-28],[12,10],[-w-12,10]]
      : [[-w/2,-9]];
    // Sur la vue d'ensemble, exploiter aussi les espaces libres entre
    // pastilles pour les grandes villes. Le point d'ancrage ne bouge pas.
    if (prioritaire) {
      for (const ecart of [17, 22, 27]) {
        for (const delta of [0, -6, 6, -12, 12, -18, 18]) {
          positions.push([ecart, delta - 9], [-w - ecart, delta - 9],
            [delta - w/2, -h - ecart], [delta - w/2, ecart]);
        }
      }
    }
    for (const [dx,dy] of positions) {
      const x = Math.round(p.x + dx), y = Math.round(p.y + dy);
      if (x < 4 || y < 4 || x + w > taille.x - 4 || y + h > taille.y - 4) continue;
      const encre = { x, y:y+2, w, h:h-4 };
      if (zones.some(r => chevauche(encre, r))) continue;
      const ancre = ville && !zones.some(r => chevauche({x:p.x-3,y:p.y-3,w:6,h:6}, r)) ? p : undefined;
      resultat.push({nom, genre, x, y, w, ancre});
      if (ancre) zones.push({ x:p.x-4, y:p.y-4, w:8, h:8 });
      zones.push({ x:x-4, y:y-3, w:w+8, h:h+6 });
      noms.add(identifiant);
      return;
    }
  }
  for (const [lon,lat,nom,z] of villes) {
    if (z > zoom) break;
    afficher(lon,lat,nom,"ville",z === 3);
  }
  if (zoom >= 9 || campagnes.length < 6) {
    for (const [lon,lat,nom] of campagnes) afficher(lon,lat,nom,"ville");
  }
  for (const r of contexte[zone] ?? []) afficher(...r);
  return resultat;
}
