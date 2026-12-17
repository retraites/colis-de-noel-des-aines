export const stylesCarte = {
  voisin: { color: "#c5cabb", fillColor: "#e9e9de", weight: 1, fillOpacity: 1 },
  territoire: {
    color: "#abbba9",
    fillColor: "#faf9eb",
    weight: 1.25,
    fillOpacity: 1,
  },
  limite: { color: "#c7cfbc", fill: false, weight: 0.9 },
  eau: { color: "#a9c7cd", weight: 1.25, fill: false },
};

// La zone cliquable reste plus large que le cercle dessiné.
export const ciblePx = 32;
export const espacement = ciblePx + 3;
export type Obstacle = { gauche: number; haut: number; droite: number; bas: number };
type Position = { x: number; y: number };

export function margesCarte(largeur: number, zone: string) {
  const mobile = largeur <= 520;
  return { gauche: mobile ? 14 : 32, haut: 24,
    droite: zone !== "metropole" ? 70 : mobile ? 42 : 54, bas: 28 };
}

export function ecartGroupes(largeur: number, zoom: number, separer: boolean) {
  return separer ? 0 : largeur < 520 ? ciblePx : zoom < 6 ? 40 : espacement;
}

export function emplacement(p: Position, taille: Position, interdits: Obstacle[]) {
  const marge = ciblePx / 2;
  const x = Math.max(marge, Math.min(taille.x - marge, p.x));
  const y = Math.max(marge, Math.min(taille.y - marge, p.y));
  const libre = (x: number, y: number) => !interdits.some(r =>
    x > r.gauche && x < r.droite && y > r.haut && y < r.bas);
  if (libre(x, y)) return {x, y};
  // L’emplacement admissible le plus proche se trouve sur le bord d’un obstacle.
  let distance = Infinity;
  let resultat = {x, y};
  for (const a of [x, ...interdits.flatMap(r => [r.gauche, r.droite])]) {
    if (a < marge || a > taille.x - marge) continue;
    for (const b of [y, ...interdits.flatMap(r => [r.haut, r.bas])]) {
      if (b < marge || b > taille.y - marge || !libre(a, b)) continue;
      const d = (a - x) ** 2 + (b - y) ** 2;
      if (d < distance) {
        distance = d;
        resultat = {x:a, y:b};
      }
    }
  }
  return resultat;
}
