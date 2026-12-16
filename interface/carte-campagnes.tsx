"use client";
import { useMemo, useState } from "react";
import { ChevronDown, Globe } from "lucide-react";
import centresJson from "../data/centres-campagnes.json";
import { deptInfo, ficheLink, num } from "../lib/catalogue-format";
import type { RecordBase } from "../lib/catalogue";
import { CarteCommunale } from "./carte-communale";
import { classerCampagnes } from "../lib/carte-territoires.mjs";
import { miniature, vuesCarte, zoneDe, type Surface } from "../lib/carte-contours.mjs";
import { chemin } from "../lib/chemins.mjs";
import "./carte.css";

const centres: Record<string, number[]> = centresJson;
const nomZone = (code: string) =>
  code === "metropole" ? "France métropolitaine" : deptInfo[code]?.[0] || code;

export default function CarteCampagnes({
  lignes,
  annee,
  cadrerResultats,
}: {
  lignes: RecordBase[];
  annee: string;
  cadrerResultats: boolean;
}) {
  const { territoires, collectivites, aLocaliser } = useMemo(
    () => classerCampagnes(lignes, centres, annee),
    [lignes, annee],
  );
  const vues = useMemo(() => vuesCarte(territoires, collectivites), [territoires, collectivites]);
  const zones = [...vues.keys()].sort((a, b) =>
    Number(b === "metropole") - Number(a === "metropole") ||
    nomZone(a).localeCompare(nomZone(b), "fr"));
  const [choix, setChoix] = useState("metropole");
  const [cible, viser] = useState<{ lieu: Surface } | null>(null);
  const zone = vues.has(choix) ? choix : zones[0];
  const vue = vues.get(zone);
  const ile = zone === "metropole" && vues.get("978")?.surfaces.find(t => t.code === "CT-978");
  function montrer(lieu: Surface) {
    setChoix(zoneDe(lieu));
    viser({ lieu });
  }
  const total = vue && [
    vue.points.length && (num(vue.points.length) + (vue.points.length === 1 ? " commune" : " communes")),
    vue.surfaces.length && (num(vue.surfaces.length) + (vue.surfaces.length === 1 ? " territoire" : " territoires")),
  ].filter(Boolean).join(" · ");
  return (
    <div className="atlas">
      {vue ? (
        <figure aria-label="Carte des campagnes de paniers">
          <div className="atlas-top">
            <label className="atlas-zone">
              <Globe size={16} aria-hidden="true" />
              <select
                aria-label="Territoire affiché sur la carte"
                value={zone}
                onChange={(e) => { viser(null); setChoix(e.target.value); }}
              >
                {zones.map((id) => (
                  <option value={id} key={id}>
                    {nomZone(id)}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
            <span className="atlas-total" aria-live="polite">
              {total}
            </span>
          </div>
          <CarteCommunale
            key={zone}
            zone={zone}
            points={vue.points}
            surfaces={vue.surfaces}
            cible={cible && vue.surfaces.includes(cible.lieu) ? cible : null}
            encart={ile ? (
              <button type="button" className="atlas-encart"
                aria-label="Afficher Saint-Martin sur la carte" onClick={() => montrer(ile)}>
                <svg viewBox="0 0 80 42" aria-hidden="true">
                  <path d={miniature(ile)} fillRule="evenodd" />
                </svg>
                Saint-Martin
              </button>
            ) : null}
            annee={annee}
            cadrerResultats={cadrerResultats}
          />
          <figcaption className="atlas-caption">
            <div className="atlas-legend" aria-label="Légende de la carte">
              {vue.points.length > 0 && <>
              <span>
                <i className="atlas-dot remise" />
                Remise attestée
              </span>
              <span>
                <i className="atlas-dot autre" />
                Remise à établir
              </span>
              <span>
                <i className="atlas-group-key">4</i>Communes regroupées
              </span>
              </>}
              {vue.surfaces.length > 0 && (
                <span><i className="atlas-zone-cle" />Campagne territoriale</span>
              )}
            </div>
            <p>{vue.surfaces.length
              ? "Sélectionnez un losange violet ou sa zone pour consulter les campagnes du territoire."
              : "Sélectionnez un point pour lire les fiches de la commune."}</p>
            <small>
              Géographie ·{" "}
              <a href="https://geo.api.gouv.fr/decoupage-administratif/communes">
                API Géo
              </a>
              {" · "}
              <a href="https://www.data.gouv.fr/datasets/contours-administratifs">
                IGN et data.gouv.fr
              </a>
              {" · "}
              <a href="https://www.openstreetmap.org/copyright">
                © OpenStreetMap
              </a>
              {" · "}
              <a href="https://www.naturalearthdata.com/">Natural Earth</a>
              {vue.surfaces.length > 0 && <>
                {" · "}<a href={chemin("/donnees/carte/territoires.json")} download>Contours 2026</a>
                {" · "}<a href={chemin("/donnees/carte/territoires-sources.md")}>Sources</a>
                {" · "}<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>
              </>}
            </small>
          </figcaption>
        </figure>
      ) : null}
      {aLocaliser.length > 0 && (
        <details className="atlas-outside" open={!vue || undefined}>
          <summary>{num(aLocaliser.length)} {aLocaliser.length === 1
            ? "campagne à localiser" : "campagnes à localiser"}</summary>
          <ul>
            {aLocaliser.map((r) => (
              <li key={r.id}>
                <a href={ficheLink(r)}>{r.city} · {r.year} · {r.title}</a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
