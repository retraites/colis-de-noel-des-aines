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
        title: nom, zIndexOffset: 1500, riseOnHover: true,
        icon: L.divIcon({
          className: "atlas-repere-zone", html: element("span", ""), iconSize: [32, 32],
        }),
      }).addTo(couche);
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
    return () => {
      couche.remove();
      rendu.remove();
    };
  }, [carte, surfaces, cible, annee]);

  useEffect(() => {
    if (!carte || !points.length) return;
    const lieux = new Map(points.map((p) => [p.code, p]));
    const index = new Supercluster<{ code: string }>({
      radius: 31,
      minPoints: 4,
      maxZoom: 13,
    });
    index.load(
      points.map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: { code: p.code },
      })),
    );
    const marques = new Map<string, L.Marker>();
    function afficher() {
      if (!carte) return;
      const cadre = carte.getBounds().pad(0.06);
      const visibles = new Set<string>();
      const groupes = index.getClusters(
        [cadre.getWest(), cadre.getSouth(), cadre.getEast(), cadre.getNorth()],
        Math.round(carte.getZoom()),
      );
      for (const f of groupes) {
        const [lon, lat] = f.geometry.coordinates;
        const prop = f.properties;
        const groupe = "cluster" in prop && prop.cluster;
        const cle = groupe ? "g" + prop.cluster_id : prop.code;
        visibles.add(cle);
        if (marques.has(cle)) continue;
        const p = groupe ? undefined : lieux.get(prop.code);
        const titre = groupe
          ? "Agrandir le groupe de " + num(prop.point_count) + " communes"
          : p!.nom +
            " · " +
            (p!.remise ? "Remise attestée" : "Remise à établir");
        const signe = element("span", groupe ? num(prop.point_count) : "");
        signe.className = groupe
          ? "atlas-cluster"
          : "atlas-dot " + (p!.remise ? "remise" : "autre");
        const taille = groupe && prop.point_count >= 10 ? 29 : 24;
        const icon = L.divIcon({
          html: signe,
          className: "atlas-marker",
          iconSize: [taille, taille],
        });
        const marque = L.marker([lat, lon], {
          icon,
          title: titre,
          riseOnHover: true,
        }).addTo(carte);
        marque.getElement()?.setAttribute("aria-label", titre);
        if (groupe) {
          marque.on("click", () => {
            carte.setView(
              [lat, lon],
              index.getClusterExpansionZoom(prop.cluster_id),
              { animate: false },
            );
            carte.getContainer().focus({ preventScroll: true });
          });
        } else if (p) {
          marque
            .bindTooltip(element("span", p.nom), {
              direction: "top",
              offset: [0, -6],
            })
            .bindPopup(() => ficheCommune(p, annee), {
              maxWidth: Math.min(290, carte.getSize().x - 64),
              minWidth: 165,
              maxHeight: 195,
              autoPanPadding: [16, 16],
              closeButton: true,
              offset: [0, -3],
            })
            .on("popupopen", () => {
              const fermer = marque
                .getPopup()
                ?.getElement()
                ?.querySelector(".leaflet-popup-close-button");
              fermer?.setAttribute("aria-label", "Fermer la fiche");
              fermer?.setAttribute("title", "Fermer la fiche");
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
    carte.on("moveend zoomend resize", afficher);
    return () => {
      carte.off("moveend zoomend resize", afficher);
      for (const marque of marques.values()) marque.remove();
    };
  }, [carte, points, annee]);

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
