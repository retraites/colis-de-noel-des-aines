"use client";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Globe } from "lucide-react";
import centresJson from "../data/centres-campagnes.json";
import { deptInfo, ficheLink, num } from "../lib/catalogue-format";
import type { RecordBase } from "../lib/catalogue";
import { classerCampagnes } from "../lib/carte-territoires.mjs";
import { vuesCarte, zonesCarte, type VueCarte } from "../lib/carte-contours.mjs";
import { autonome, chemin } from "../lib/chemins.mjs";
import "./carte.css";

const CarteCommunale = lazy(() => import("./carte-communale").then(
  module => ({ default: module.CarteCommunale }),
  () => ({ default: () => <div className="atlas-frame">
    <div className="atlas-loading" />
    <div className="atlas-status" role="alert">Carte interactive indisponible. Vous pouvez consulter la liste.</div>
  </div> }),
));

const attente = (
  <div className="atlas-frame">
    <div className="atlas-loading" role="status">Chargement de la carte…</div>
  </div>
);

const centres: Record<string, number[]> = centresJson;
// React doit retrouver la même référence à chaque rendu, sinon il remplace
// les boutons autonomes pendant que le fond vectoriel est encore en transit.
const contenuDirect = Object.freeze({ __html: "" });
const vide: VueCarte = { points: [], surfaces: [] };
const nomZone = (code: string) =>
  code === "metropole" ? "France métropolitaine" :
  code === "986" ? "Wallis-et-Futuna" : deptInfo[code]?.[0] || code;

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
  const zones = [...zonesCarte].sort((a, b) =>
    Number(b === "metropole") - Number(a === "metropole") ||
    nomZone(a).localeCompare(nomZone(b), "fr"));
  const [choix, setChoix] = useState<{ zone: string; vues: typeof vues } | null>(null);
  const zone = choix && (choix.vues === vues || vues.has(choix.zone))
    ? choix.zone : zones.find(id => vues.has(id)) ?? "metropole";
  const vue = vues.get(zone) ?? vide;
  const cadre = useRef<HTMLDivElement>(null);
  const [proche, initialiser] = useState(false);
  const [ouverte, ouvrir] = useState(false);
  const surOuverture = useCallback(() => {
    const direct = cadre.current?.querySelector(".atlas-direct");
    // Un doigt posé sur un repère doit le retrouver au relâchement, même
    // si le fond et les marqueurs Leaflet finissent de charger entre-temps.
    if (direct?.hasAttribute("data-appui") || direct?.querySelector(":focus-visible")) {
      direct.addEventListener("atlas-libre", () => ouvrir(true), { once: true });
    } else ouvrir(true);
  }, []);
  const apercu = autonome && !ouverte && zone === "metropole" && !cadrerResultats;
  useEffect(() => {
    if (proche || !cadre.current) return;
    if (typeof IntersectionObserver === "undefined") {
      initialiser(true);
      return;
    }
    const observation = new IntersectionObserver(([entree]) => {
      if (entree.isIntersecting) {
        observation.disconnect();
        initialiser(true);
      }
    }, { rootMargin: "80px 0px" });
    observation.observe(cadre.current);
    return () => observation.disconnect();
  }, [proche, vue]);

  const total = [
    vue.points.length && (num(vue.points.length) + (vue.points.length === 1 ? " commune" : " communes")),
    vue.surfaces.length && (num(vue.surfaces.length) + (vue.surfaces.length === 1 ? " territoire" : " territoires")),
  ].filter(Boolean).join(" · ");
  return (
    <div className="atlas">
      {vues.size > 0 ? (
        <figure aria-label="Carte des campagnes de paniers" onFocusCapture={() => initialiser(true)}>
          <div className="atlas-top">
            <label className="atlas-zone">
              <Globe size={16} aria-hidden="true" />
              <select
                aria-label="Territoire affiché sur la carte"
                value={zone}
                onChange={(e) => setChoix({ zone: e.target.value, vues })}
              >
                <option value="metropole">{nomZone("metropole")}</option>
                <optgroup label="Outre-mer">
                  {zones.slice(1).map((id) => (
                    <option value={id} key={id}>{nomZone(id)}</option>
                  ))}
                </optgroup>
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </label>
            <span className="atlas-total" aria-live="polite">
              {total || (cadrerResultats ? "Aucun résultat pour ces filtres" : "Aucune campagne recensée")}
            </span>
          </div>
          <div ref={cadre} className={apercu ? "atlas-apercu" : undefined}>
            {proche ? (
              <Suspense fallback={attente}>
                <CarteCommunale
                  key={zone}
                  zone={zone}
                  points={vue.points}
                  surfaces={vue.surfaces}
                  annee={annee}
                  cadrerResultats={cadrerResultats}
                  surOuverture={apercu ? surOuverture : undefined}
                />
              </Suspense>
            ) : attente}
            {/* Le générateur insère les boutons autonomes avant la première image.
                Cette zone est laissée intacte pendant l’hydratation du registre. */}
            {apercu && <div className="atlas-direct" suppressHydrationWarning dangerouslySetInnerHTML={contenuDirect} />}
            {apercu && <picture>
              <source media="(max-width: 520px)" srcSet={chemin("/visuels/carte-mobile.webp")} />
              <source media="(max-width: 1040px)" srcSet={chemin("/visuels/carte-moyenne.webp")} />
              <img src="/visuels/carte-large.webp" alt={"Aperçu de la carte des campagnes en métropole · " + total}
                width="1584" height="864" fetchPriority="low" decoding="async" />
            </picture>}
            {apercu && <span className="atlas-activation" role="status">Activation de la carte…</span>}
          </div>
          <figcaption className="atlas-caption">
            <div className="atlas-legend" aria-label="Légende de la carte">
              {vue.points.length > 0 && <>
              <span>
                <i className="atlas-dot remise" />
                Remise attestée
              </span>
              <span>
                <i className="atlas-dot autre" />
                Indice ou annonce · remise à établir
              </span>
              {vue.points.length > 8 && <span>
                <i className="atlas-group-key">4</i>Communes regroupées
              </span>}
              </>}
              {vue.surfaces.length > 0 && (
                <span><i className="atlas-zone-cle" />Campagne territoriale</span>
              )}
            </div>
            <p>{total ? <>
              {vue.points.length > 8 && "Sélectionnez un nombre pour voir les communes du groupe, ou un point pour ouvrir ses fiches. "}
              {vue.points.length > 0 && vue.points.length <= 8 && "Sélectionnez un point pour voir les fiches de la commune. "}
              {vue.surfaces.length > 0 && "Le losange violet donne accès aux campagnes du territoire. "}
              Au clavier, déplacez-vous entre les repères avec les flèches et ouvrez-les avec Entrée.
            </> : "Cette carte ne comporte aucune fiche pour la sélection en cours. Cela ne signifie pas qu’il n’y a pas eu de distribution."}</p>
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
              {(vue.surfaces.length > 0 || zone === "978") && <>
                {" · "}<a href={chemin("/donnees/carte/territoires.json")} download>Contours 2026</a>
                {" · "}<a href={chemin("/donnees/carte/territoires-sources.md")}>Sources</a>
                {" · "}<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>
              </>}
            </small>
          </figcaption>
        </figure>
      ) : null}
      {aLocaliser.length > 0 && (
        <details className="atlas-outside" open={!vues.size || undefined}>
          <summary>{num(aLocaliser.length)} {aLocaliser.length === 1
            ? "campagne à localiser" : "campagnes à localiser"}</summary>
          <ul>
            {aLocaliser.map((r) => (
              <li key={r.id}>
                <a href={chemin(ficheLink(r))}>{r.city} · {r.year} · {r.title}</a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
