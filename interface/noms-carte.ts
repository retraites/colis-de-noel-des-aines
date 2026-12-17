import * as L from "leaflet";
import { chemin } from "../lib/chemins.mjs";
import type { PointCommune } from "../lib/carte-territoires.mjs";

type Ville = [lon: number, lat: number, nom: string, zoom: number];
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

type Rect = { x: number; y: number; w: number; h: number };
function chevauche(a: Rect, b: Rect) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Les libellés se déplacent avec le fond. À chaque fin de déplacement, placer
// d’abord les villes principales et essayer plusieurs côtés avant de renoncer.
export function nomsCarte(carte: L.Map, zone: string, points: PointCommune[]) {
  const cadre = carte.getContainer();
  const couche = L.DomUtil.create("div", "atlas-noms", carte.getPane("shadowPane"));
  couche.setAttribute("aria-hidden", "true");
  const mesure = document.createElement("canvas").getContext("2d")!;
  const requete = new AbortController();
  const police = getComputedStyle(cadre).fontFamily;
  const campagnes = points.map((p): Ville => [p.lon, p.lat, p.nom, 9]);
  let villes: Ville[] = [];
  let frame = 0;
  function tracer() {
    frame = 0;
    const origine = cadre.getBoundingClientRect();
    const taille = carte.getSize();
    const zoom = carte.getZoom();
    const limites = carte.getBounds();
    const zones: Rect[] = [];
    const marqueurs = cadre.parentElement!.querySelectorAll(
      ".atlas-marker > span, .atlas-repere-zone > span, .leaflet-control, .atlas-recentrer, .atlas-communes",
    );
    for (const el of marqueurs) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top >= origine.bottom) continue;
      zones.push({ x: r.left - origine.left - 2, y: r.top - origine.top - 2, w: r.width + 4, h: r.height + 4 });
    }
    const frag = document.createDocumentFragment();
    const noms = new Set<string>();
    function afficher(lon: number, lat: number, nom: string, genre: Genre, prioritaire = false) {
      if (!limites.contains([lat, lon])) return;
      const identifiant = nom + ":" + lon.toFixed(3) + ":" + lat.toFixed(3);
      if (noms.has(identifiant)) return;
      const p = carte.latLngToContainerPoint([lat, lon]);
      const ville = genre === "ville";
      mesure.font = ville ? "650 12px " + police : genre === "pays" ? "600 11px " + police : "italic 15px Georgia";
      const w = Math.ceil(mesure.measureText(genre === "pays" ? nom.toUpperCase() : nom).width)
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
        const nomEl = document.createElement("span");
        nomEl.textContent = nom;
        nomEl.className = "atlas-label " + genre;
        nomEl.style.left = x + "px";
        nomEl.style.top = y + "px";
        nomEl.style.width = w + "px";
        frag.appendChild(nomEl);
        if (ville && !zones.some(r => chevauche({x:p.x-3,y:p.y-3,w:6,h:6}, r))) {
          const point = document.createElement("i");
          point.style.left = p.x + "px";
          point.style.top = p.y + "px";
          frag.appendChild(point);
          zones.push({ x:p.x-4, y:p.y-4, w:8, h:8 });
        }
        zones.push({ x:x-4, y:y-3, w:w+8, h:h+6 });
        noms.add(identifiant);
        return;
      }
    }
    for (const [lon,lat,nom,z] of villes) {
      if (z > zoom) break;
      afficher(lon,lat,nom,"ville",z === 3);
    }
    if (zoom >= 9 || points.length < 6) {
      for (const [lon,lat,nom] of campagnes) afficher(lon,lat,nom,"ville");
    }
    for (const r of contexte[zone] ?? []) afficher(...r);
    L.DomUtil.setPosition(couche, carte.containerPointToLayerPoint([0,0]));
    couche.replaceChildren(frag);
  }
  function ajuster() {
    if (!frame && !requete.signal.aborted) frame = requestAnimationFrame(tracer);
  }
  carte.on("moveend resize layeradd layerremove", ajuster);
  ajuster();
  fetch(chemin("/donnees/carte/reperes-" + zone + ".json"), { signal: requete.signal })
    .then(r => r.ok ? r.json() : [])
    .then(liste => { villes = liste; ajuster(); })
    .catch(() => { /* Les points du registre restent utilisables hors connexion. */ });
  return () => {
    requete.abort();
    cancelAnimationFrame(frame);
    carte.off("moveend resize layeradd layerremove", ajuster);
    couche.remove();
  };
}
