import * as L from "leaflet";
import { chemin } from "../lib/chemins.mjs";
import type { PointCommune } from "../lib/carte-territoires.mjs";
import { etiquettes, type Ville, type Rect } from "../lib/carte-libelles.mjs";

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
    const noms = etiquettes(zone, villes, campagnes, zoom, taille, zones,
      (lat, lon) => carte.latLngToContainerPoint([lat,lon]), (nom,genre) => {
        mesure.font = genre === "ville" ? "650 12px " + police : genre === "pays" ? "600 11px " + police : "italic 15px Georgia";
        return mesure.measureText(nom).width;
      });
    for (const {nom, genre, x, y, w, ancre} of noms) {
      const nomEl = document.createElement("span");
      nomEl.textContent = nom;
      nomEl.className = "atlas-label " + genre;
      nomEl.style.left = x + "px";
      nomEl.style.top = y + "px";
      nomEl.style.width = w + "px";
      frag.appendChild(nomEl);
      if (ancre) {
        const point = document.createElement("i");
        point.style.left = ancre.x + "px";
        point.style.top = ancre.y + "px";
        frag.appendChild(point);
      }
    }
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
