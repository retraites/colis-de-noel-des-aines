"use client";
import { chemin } from "../lib/chemins.mjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { Scan } from "lucide-react";
import * as L from "leaflet";
import Supercluster from "supercluster";
import type { FeatureCollection } from "geojson";
import {
  deptInfo,
  ficheLink,
  fieldLabel,
  num,
  stageNames,
} from "../lib/catalogue-format";
import type { PointCommune } from "../lib/carte-territoires.mjs";
import type { Surface } from "../lib/carte-contours.mjs";
import { pageCommune } from "../lib/couverture";
import "leaflet/dist/leaflet.css";

const cadreMetropole: L.LatLngBoundsExpression = [
  [41.3, -5.15],
  [51.1, 9.56],
];
const reperes: [number, number, string, string][] = [
  [50.3, -1.6, "La Manche", "mer"],
  [45.55, -3.6, "Golfe de Gascogne", "mer"],
  [42.25, 5.0, "Mer Méditerranée", "mer"],
  [41.75, -0.75, "Espagne", "pays"],
  [45.0, 9.75, "Italie", "pays"],
  [46.73, 8.32, "Suisse", "pays"],
  [49.25, 9.48, "Allemagne", "pays"],
  [50.78, 4.77, "Belgique", "pays"],
  [48.86, 2.35, "Paris", "ville"],
  [45.76, 4.84, "Lyon", "ville"],
  [44.84, -0.58, "Bordeaux", "ville"],
  [47.22, -1.55, "Nantes", "ville"],
  [43.6, 1.44, "Toulouse", "ville"],
  [43.3, 5.37, "Marseille", "ville"],
  [48.58, 7.75, "Strasbourg", "ville"],
  [50.63, 3.06, "Lille", "ville"],
];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, texte: string) {
  const node = document.createElement(tag);
  node.textContent = texte;
  return node;
}

function ficheCommune(p: PointCommune, annee: string) {
  const contenu = document.createElement("article");
  contenu.className = "atlas-popup";
  contenu.appendChild(
    element("small", (deptInfo[p.dept]?.[0] || p.dept) + " · " + p.code),
  );
  contenu.appendChild(element("h3", p.nom));
  const fiches = document.createElement("ul");
  for (const r of p.fiches) {
    const ligne = document.createElement("li");
    const origine = r.code !== p.code ? r.city + " · " : "";
    const lien = element("a", r.year + " · " + origine + r.title);
    lien.href = chemin(ficheLink(r));
    ligne.appendChild(lien);
    ligne.appendChild(element("small", fieldLabel(r.stage, stageNames)));
    fiches.appendChild(ligne);
  }
  contenu.appendChild(fiches);
  const dossiers = new Set<string>();
  for (const r of p.fiches) {
    if (!r.code) continue;
    const actuel = p.code === r.code;
    const url = pageCommune(r.code, actuel ? annee : String(r.year));
    if (dossiers.has(url)) continue;
    dossiers.add(url);
    const dossier = element("a", actuel ? "Ouvrir le dossier communal" :
      "Dossier de " + r.city + " en " + r.year);
    dossier.className = "atlas-dossier";
    dossier.href = chemin(url);
    contenu.appendChild(dossier);
  }
  return contenu;
}

function ficheTerritoire(t: Surface, annee: string) {
  const article = element("article", "");
  article.className = "atlas-popup atlas-fiche-zone";
  const nom = element("h3", t.nom);
  const annees = element("div", "");
  annees.className = "atlas-annees";
  for (const f of t.fiches) {
    const lien = element("a", String(f.year));
    lien.href = chemin(ficheLink(f));
    lien.title = f.title + " · " + fieldLabel(f.stage, stageNames);
    lien.setAttribute("aria-label", t.nom + " · " + f.year + " · " + lien.title);
    annees.appendChild(lien);
  }
  const dossier = element("a", "Ouvrir le dossier du territoire");
  dossier.href = chemin(pageCommune(t.code, annee));
  dossier.className = "atlas-dossier";
  for (const enfant of [element("small", t.type), nom, annees, dossier]) article.appendChild(enfant);
  return article;
}

function limitesDe(t: Surface) {
  const [s, o, n, e] = t.cadre;
  return L.latLngBounds([s, o], [n, e]);
}

const styles: Record<string, L.PathOptions> = {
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

const ciblePx = 48;
const espacement = ciblePx + 2;
type Obstacle = { gauche: number; haut: number; droite: number; bas: number };

// Réserver aussi les commandes flottantes et les losanges des territoires.
// Le point géographique sert toujours au zoom et à l’ouverture de la fiche.
function obstacles(carte: L.Map) {
  const cadre = carte.getContainer();
  const origine = cadre.getBoundingClientRect();
  const commandes = cadre.parentElement!.querySelectorAll(
    ".leaflet-control-zoom, .atlas-recentrer, .atlas-encart",
  );
  return Array.from(commandes, el => {
    const rect = el.getBoundingClientRect();
    const marge = ciblePx / 2 + 3;
    return {
      gauche: Math.floor(rect.left - origine.left - marge),
      haut: Math.floor(rect.top - origine.top - marge),
      droite: Math.ceil(rect.right - origine.left + marge),
      bas: Math.ceil(rect.bottom - origine.top + marge),
    };
  });
}

function positionLibre(p: L.Point, taille: L.Point, interdits: Obstacle[]) {
  const marge = ciblePx / 2;
  const x = Math.max(marge, Math.min(taille.x - marge, p.x));
  const y = Math.max(marge, Math.min(taille.y - marge, p.y));
  const libre = (x: number, y: number) => !interdits.some(r =>
    x > r.gauche && x < r.droite && y > r.haut && y < r.bas);
  if (libre(x, y)) return L.point(x, y);
  // L’emplacement admissible le plus proche se trouve sur le bord d’un obstacle.
  let distance = Infinity;
  let resultat = L.point(x, y);
  for (const a of [x, ...interdits.flatMap(r => [r.gauche, r.droite])]) {
    if (a < marge || a > taille.x - marge) continue;
    for (const b of [y, ...interdits.flatMap(r => [r.haut, r.bas])]) {
      if (b < marge || b > taille.y - marge || !libre(a, b)) continue;
      const d = (a - x) ** 2 + (b - y) ** 2;
      if (d < distance) {
        distance = d;
        resultat = L.point(a, b);
      }
    }
  }
  return resultat;
}

function positionTerritoire(carte: L.Map, t: Surface, interdits: Obstacle[]) {
  const taille = carte.getSize();
  const p = carte.latLngToContainerPoint(t.ancre);
  if (p.x < 0 || p.y < 0 || p.x > taille.x || p.y > taille.y) return null;
  const pos = positionLibre(p, taille, interdits);
  interdits.push({
    gauche: pos.x - espacement, haut: pos.y - espacement,
    droite: pos.x + espacement, bas: pos.y + espacement,
  });
  return pos;
}

// Un arrêt de tabulation pour l’ensemble des repères. Les flèches restent
// disponibles pour déplacer le fond lorsque la carte elle-même a le focus.
function navigationClavier(carte: L.Map) {
  const cadre = carte.getContainer();
  const selecteur = ".atlas-marker, .atlas-repere-zone";
  let actif: HTMLElement | null = null;
  let retour: HTMLElement | null = null;
  function reperes() {
    return Array.from(cadre.querySelectorAll<HTMLElement>(selecteur));
  }
  function actualiser() {
    const tous = reperes();
    const limites = cadre.getBoundingClientRect();
    const visibles = tous.filter(el => {
      const r = el.getBoundingClientRect();
      return r.right > limites.left && r.left < limites.right &&
        r.bottom > limites.top && r.top < limites.bottom;
    });
    if (!actif || !visibles.includes(actif)) actif = visibles[0] ?? null;
    for (const el of tous) el.tabIndex = el === actif ? 0 : -1;
    return visibles;
  }
  function choisir(e: FocusEvent) {
    const el = e.target;
    if (el instanceof HTMLElement && el.matches(selecteur)) {
      if (actif && actif !== el) actif.tabIndex = -1;
      actif = el;
      el.tabIndex = 0;
    }
  }
  function naviguer(e: KeyboardEvent) {
    const el = e.target;
    if (!(el instanceof HTMLElement) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && el.closest(".leaflet-popup")) {
      e.preventDefault();
      carte.closePopup();
      return;
    }
    if (!el.matches(selecteur)) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) el.click();
      return;
    }
    const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
    const dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const ici = el.getBoundingClientRect();
    let prochain: HTMLElement | undefined;
    let cout = Infinity;
    for (const autre of actualiser()) {
      if (autre === el) continue;
      const r = autre.getBoundingClientRect();
      const x = r.left - ici.left, y = r.top - ici.top;
      const devant = x * dx + y * dy;
      const distance = devant + 2 * Math.abs(x * dy - y * dx);
      if (devant > 0 && distance < cout) {
        cout = distance;
        prochain = autre;
      }
    }
    prochain?.focus({ preventScroll: true });
  }
  function ouvrir(e: L.PopupEvent) {
    const popup = e.popup.getElement();
    if (!popup) return;
    const titre = popup.querySelector("h3")?.textContent || "Fiches de campagne";
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-label", titre);
    const fermer = popup.querySelector<HTMLElement>(".leaflet-popup-close-button");
    fermer?.setAttribute("aria-label", "Fermer la fiche");
    fermer?.setAttribute("title", "Fermer la fiche");
    const focus = document.activeElement;
    if (focus instanceof HTMLElement && focus.matches(selecteur)) {
      retour = focus;
      (popup.querySelector<HTMLElement>(".atlas-popup a") ?? fermer)?.focus({ preventScroll: true });
    }
  }
  function fermer() {
    if (retour) (retour.isConnected ? retour : cadre).focus({ preventScroll: true });
    retour = null;
  }
  cadre.addEventListener("keydown", naviguer, true);
  cadre.addEventListener("focusin", choisir);
  carte.on("popupopen", ouvrir).on("popupclose", fermer);
  carte.on("moveend resize", actualiser);
  actualiser();
  return () => {
    cadre.removeEventListener("keydown", naviguer, true);
    cadre.removeEventListener("focusin", choisir);
    carte.off("popupopen", ouvrir).off("popupclose", fermer);
    carte.off("moveend resize", actualiser);
  };
}

export function CarteCommunale({
  zone,
  points,
  surfaces,
  cible,
  encart,
  annee,
  cadrerResultats,
}: {
  zone: string;
  points: PointCommune[];
  surfaces: Surface[];
  cible: { lieu: Surface } | null;
  encart: React.ReactNode;
  annee: string;
  cadrerResultats: boolean;
}) {
  const conteneur = useRef<HTMLDivElement>(null);
  const [carte, setCarte] = useState<L.Map | null>(null);
  const [etatFond, setEtatFond] = useState<"chargement" | "pret" | "erreur">(
    "chargement",
  );
  const [essai, setEssai] = useState(0);

  useEffect(() => {
    const cible = conteneur.current!;
    const m = L.map(cible, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      minZoom: 3,
      maxZoom: 14,
      zoomSnap: 0.25,
      zoomDelta: 1,
      zoomAnimation: false,
      markerZoomAnimation: false,
      preferCanvas: true,
      maxBoundsViscosity: 0.9,
    }).setView([46.5, 2.3], 5);
    // Au-dessus du fond chargé en différé, sous les points communaux.
    m.createPane("campagnes-territoriales").style.zIndex = "420";
    L.control
      .zoom({
        position: "topright",
        zoomInTitle: "Zoomer",
        zoomOutTitle: "Dézoomer",
      })
      .addTo(m);
    L.control.scale({ position: "bottomleft", imperial: false }).addTo(m);
    const dimensions = new ResizeObserver(() =>
      m.invalidateSize({ pan: false }),
    );
    dimensions.observe(cible);
    setCarte(m);
    return () => {
      dimensions.disconnect();
      m.remove();
    };
  }, []);

  const recadrer = useCallback(() => {
    if (!carte) return;
    carte.closePopup();
    const cadre = L.latLngBounds(points.map((p): [number, number] => [p.lat, p.lon]));
    for (const t of surfaces) cadre.extend(limitesDe(t));
    if (zone === "metropole" && !cadrerResultats && points.length) cadre.extend(cadreMetropole);
    if (!cadre.isValid()) return;
    carte.fitBounds(cadre, {
      padding: [30, 30],
      maxZoom: points.length === 1 && !surfaces.length ? 10 : 11,
      animate: false,
    });
  }, [carte, zone, points, surfaces, cadrerResultats]);
  useEffect(recadrer, [recadrer]);

  useEffect(() => {
    if (!carte) return;
    const annulation = new AbortController();
    const fond = L.layerGroup().addTo(carte);
    const details = L.layerGroup();
    const ajuster = () => {
      if (carte.getZoom() >= 7) details.addTo(fond);
      else fond.removeLayer(details);
    };
    setEtatFond("chargement");
    fetch(chemin("/donnees/carte/" + zone + ".geojson"), { signal: annulation.signal })
      .then(async (reponse) => {
        if (!reponse.ok) throw Error();
        const geo: FeatureCollection = await reponse.json();
        if (annulation.signal.aborted) return;
        for (const f of geo.features) {
          const nature = f.properties?.nature;
          L.geoJSON(f, { style: styles[nature], interactive: false }).addTo(
            nature === "limite" ? details : fond,
          );
        }
        if (zone === "metropole") {
          for (const [lat, lon, texte, genre] of reperes) {
            const icon = L.divIcon({
              className: "atlas-label " + genre,
              html: element("span", texte),
              iconSize: [0, 0],
            });
            L.marker([lat, lon], {
              icon,
              interactive: false,
              keyboard: false,
              pane: "shadowPane",
            }).addTo(genre === "ville" ? details : fond);
          }
        }
        if (geo.bbox) {
          const [w, s, e, n] = geo.bbox;
          const limites = L.latLngBounds([s, w], [n, e]);
          carte.setMaxBounds(limites);
          carte.setMinZoom(
            Math.min(carte.getZoom(), carte.getBoundsZoom(limites, true)),
          );
        }
        ajuster();
        setEtatFond("pret");
      })
      .catch(() => {
        if (!annulation.signal.aborted) setEtatFond("erreur");
      });
    carte.on("zoomend", ajuster);
    return () => {
      annulation.abort();
      carte.off("zoomend", ajuster);
      fond.remove();
    };
  }, [carte, zone, essai]);

  useEffect(() => {
    if (!carte) return;
    if (!surfaces.length) return;
    const couche = L.layerGroup().addTo(carte);
    const rendu = L.svg({ pane: "campagnes-territoriales" }).addTo(carte);
    const reperes = new Map<Surface, L.Marker>();
    function placer() {
      if (!carte) return;
      const interdits = obstacles(carte);
      for (const [t, repere] of reperes) {
        const pos = positionTerritoire(carte, t, interdits);
        const el = repere.getElement();
        if (el) el.hidden = !pos;
        if (pos) repere.setLatLng(carte.containerPointToLatLng(pos));
      }
    }
    for (const t of surfaces) {
      const nom = t.nom + " · " + num(t.fiches.length) +
        (t.fiches.length === 1 ? " campagne" : " campagnes");
      const zoneGeo = L.geoJSON(t.geo, {
        pane: "campagnes-territoriales",
        style: {
          renderer: rendu, color: "#633993", weight: 2, opacity: 0.95,
          fillColor: "#9560cf", fillOpacity: 0.26, className: "atlas-perimetre",
        },
        bubblingMouseEvents: false,
      }).addTo(couche);
      const repere = L.marker(t.ancre, {
        title: nom, zIndexOffset: 1500, riseOnHover: true, autoPanOnFocus: false,
        icon: L.divIcon({
          className: "atlas-repere-zone", html: element("span", ""), iconSize: [ciblePx, ciblePx],
        }),
      }).addTo(couche);
      reperes.set(t, repere);
      const bouton = repere.getElement();
      bouton?.setAttribute("aria-label", nom);
      bouton?.setAttribute("aria-haspopup", "dialog");
      function ouvrir() {
        if (!carte) return;
        carte.closePopup();
        const largeur = carte.getSize().x;
        carte.fitBounds(limitesDe(t), {
          paddingTopLeft: [28, 114], paddingBottomRight: [46, 26],
          maxZoom: 11, animate: false,
        });
        const popup = L.popup({
          minWidth: Math.min(185, largeur - 78),
          maxWidth: Math.min(288, largeur - 72),
          maxHeight: Math.min(202, carte.getSize().y - 86),
          autoPanPadding: [12, 12], offset: [0, -9],
        }).setLatLng(t.ancre).setContent(ficheTerritoire(t, annee)).openOn(carte);
        const fermer = popup.getElement()?.querySelector(".leaflet-popup-close-button");
        fermer?.setAttribute("aria-label", "Fermer la fiche");
        fermer?.setAttribute("title", "Fermer la fiche");
      }
      zoneGeo.bindTooltip(element("span", nom), { sticky: true }).on("click", ouvrir);
      repere.bindTooltip(element("span", nom), { direction: "top", offset: [0, -8] })
        .on("click", ouvrir);
      if (t === cible?.lieu) {
        carte.getContainer().scrollIntoView({ block: "center", behavior: "instant" });
        bouton?.focus({ preventScroll: true });
        ouvrir();
      }
    }
    placer();
    carte.on("moveend resize", placer);
    return () => {
      carte.off("moveend resize", placer);
      couche.remove();
      rendu.remove();
    };
  }, [carte, surfaces, cible, annee]);

  useEffect(() => {
    if (!carte || !points.length) return;
    const lieux = new Map(points.map((p) => [p.code, p]));
    const index = new Supercluster<{ code: string }>({
      // Leaflet projette une tuile sur 256 pixels. Les paires comptent aussi.
      extent: 256, radius: espacement, minPoints: 2, maxZoom: 13,
    });
    index.load(points.map(p => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      properties: { code: p.code },
    })));
    const marques = new Map<string, L.Marker>();
    function afficher() {
      if (!carte) return;
      const taille = carte.getSize();
      const cadre = carte.getBounds();
      const zoom = Math.floor(carte.getZoom());
      const interdits = obstacles(carte);
      for (const t of surfaces) positionTerritoire(carte, t, interdits);
      const candidats = index.getClusters(
        [cadre.getWest(), cadre.getSouth(), cadre.getEast(), cadre.getNorth()], zoom,
      );
      type Groupe = {
        cle: string; pos: L.Point; point: L.LatLng; nombre: number;
        expansion: number; communes: PointCommune[];
      };
      // Deux centroïdes voisins peuvent se recouvrir après la projection,
      // même si le rayon de regroupement est suffisant. Les réunir sur écran.
      const groupes: Groupe[] = [];
      for (const f of candidats) {
        const [lon, lat] = f.geometry.coordinates;
        const point = L.latLng(lat, lon);
        const pos = positionLibre(carte.latLngToContainerPoint(point), taille, interdits);
        const prop = f.properties;
        const groupe = "cluster" in prop && prop.cluster;
        const cle = groupe ? "g" + prop.cluster_id : prop.code;
        const voisin = groupes.find(g =>
          Math.abs(g.pos.x - pos.x) < espacement && Math.abs(g.pos.y - pos.y) < espacement);
        const courant: Groupe = voisin ?? {
          cle: "", pos, point, nombre: 0, communes: [],
          expansion: groupe ? index.getClusterExpansionZoom(prop.cluster_id) : zoom + 1,
        };
        if (voisin) courant.expansion = zoom + 1;
        courant.cle += "/" + cle;
        courant.nombre += groupe ? prop.point_count : 1;
        if (!groupe) courant.communes.push(lieux.get(prop.code)!);
        if (!voisin) groupes.push(courant);
      }
      const visibles = new Set<string>();
      for (const g of groupes) {
        const groupe = g.nombre > 1;
        const zoomer = groupe && zoom < carte.getMaxZoom();
        const p = g.communes[0];
        const cle = (zoomer ? "z" : "f") + g.cle;
        visibles.add(cle);
        const position = carte.containerPointToLatLng(g.pos);
        const existante = marques.get(cle);
        if (existante) {
          if (!existante.getLatLng().equals(position)) existante.setLatLng(position);
          continue;
        }
        const titre = groupe
          ? (zoomer ? "Agrandir le groupe de " : "Consulter les fiches de ") + num(g.nombre) + " communes"
          : p.nom + " · " + (p.remise ? "Remise attestée" : "Remise à établir");
        const signe = element("span", groupe ? num(g.nombre) : "");
        signe.className = groupe ? "atlas-cluster" : "atlas-dot " + (p.remise ? "remise" : "autre");
        const marque = L.marker(position, {
          icon: L.divIcon({ html: signe, className: "atlas-marker", iconSize: [ciblePx, ciblePx] }),
          title: titre, riseOnHover: true, autoPanOnFocus: false,
        }).addTo(carte);
        marque.getElement()?.setAttribute("aria-label", titre);
        if (zoomer) {
          marque.on("click", () => {
            carte.closePopup();
            carte.setView(g.point, g.expansion, { animate: false });
            carte.getContainer().focus({ preventScroll: true });
          });
        } else {
          marque.getElement()?.setAttribute("aria-haspopup", "dialog");
          if (!groupe) marque.bindTooltip(element("span", p.nom), {
            direction: "top", offset: [0, -6],
          });
          // À l’échelle maximale, des points confondus restent tous consultables.
          marque.bindPopup(() => {
            if (!groupe) return ficheCommune(p, annee);
            const liste = element("section", "");
            for (const commune of g.communes) liste.appendChild(ficheCommune(commune, annee));
            return liste;
          }, {
            maxWidth: Math.min(290, carte.getSize().x - 64),
            minWidth: 165, maxHeight: 195, autoPanPadding: [16, 16],
            closeButton: true, offset: [0, -3],
          });
        }
        marques.set(cle, marque);
      }
      for (const [cle, marque] of marques) {
        if (!visibles.has(cle)) {
          marque.remove();
          marques.delete(cle);
        }
      }
    }
    afficher();
    carte.on("moveend resize", afficher);
    return () => {
      carte.off("moveend resize", afficher);
      for (const marque of marques.values()) marque.remove();
    };
  }, [carte, points, surfaces, annee]);

  useEffect(() => {
    if (carte) return navigationClavier(carte);
  }, [carte, points, surfaces, annee, cible]);

  return (
    <div className="atlas-frame">
      <div
        className="atlas-map"
        ref={conteneur}
        role="region"
        aria-label="Carte interactive des communes et territoires"
      />
      {encart}
      {carte && (
        <button
          className="atlas-recentrer"
          type="button"
          onClick={recadrer}
          title="Recentrer la carte"
          aria-label="Recentrer la carte"
        >
          <Scan size={18} />
        </button>
      )}
      {etatFond === "chargement" && (
        <span className="atlas-status" role="status">
          Chargement du fond…
        </span>
      )}
      {etatFond === "erreur" && (
        <div className="atlas-status" role="alert">
          Fond de carte indisponible.{" "}
          <button onClick={() => setEssai(essai + 1)}>Réessayer</button>
        </div>
      )}
    </div>
  );
}