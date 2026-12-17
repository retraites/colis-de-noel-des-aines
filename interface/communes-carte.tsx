"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Search, X } from "lucide-react";
import type { PointCommune } from "../lib/carte-territoires.mjs";
import { deptInfo, norm, num } from "../lib/catalogue-format";
import { chemin } from "../lib/chemins.mjs";
import { pageCommune } from "../lib/couverture";
import "./communes-carte.css";

const tranche = 30;
const ordre = new Intl.Collator("fr", { sensitivity: "base" });

function entree(p: PointCommune) {
  const departement = deptInfo[p.dept]?.[0] || p.dept;
  // Une ancienne commune peut partager le point de la commune nouvelle.
  // Ses pièces renvoient toujours à son code et à son millésime d’origine.
  const archives = new Map<string, string>();
  const noms = [p.nom, p.code, departement];
  for (const f of p.fiches) {
    if (!f.code || f.code === p.code) continue;
    noms.push(f.city, f.code);
    archives.set(chemin(pageCommune(f.code, String(f.year))), f.city + " · " + f.year);
  }
  return { p, departement, archives, recherche: norm(noms.join(" ")) };
}

export function CommunesCarte({ points, situer, fermer, annee, clavier }: {
  points: PointCommune[];
  situer: (p: PointCommune) => void;
  fermer: () => void;
  annee: string;
  clavier: boolean;
}) {
  const [saisie, saisir] = useState("");
  const [limite, afficher] = useState(tranche);
  const champ = useRef<HTMLInputElement>(null);
  const liste = useRef<HTMLDivElement>(null);
  const communes = useMemo(() => [...points]
    .sort((a, b) => ordre.compare(a.nom, b.nom) || a.code.localeCompare(b.code))
    .map(entree), [points]);
  const mots = norm(saisie).split(" ").filter(Boolean);
  const resultat = mots.length
    ? communes.filter(c => mots.every(m => c.recherche.includes(m)))
    : communes;

  function filtrer(texte: string) {
    saisir(texte);
    afficher(tranche);
    if (liste.current) liste.current.scrollTop = 0;
  }

  useEffect(() => {
    filtrer("");
    if (!clavier) return;
    const premier = liste.current?.querySelector<HTMLButtonElement>(".atlas-situer");
    const tactile = window.matchMedia("(max-width: 700px), (pointer: coarse)").matches;
    (tactile ? premier : champ.current ?? premier)?.focus({ preventScroll: true });
  }, [points, clavier]);

  return (
    <section className="atlas-communes" aria-label="Communes du groupe"
      onKeyDown={e => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          fermer();
        }
      }}>
      <div className="atlas-entete">
        <h3 aria-live="polite" aria-atomic="true">
          {num(resultat.length)} {resultat.length === 1 ? "commune" : "communes"}
          {mots.length > 0 && <small> sur {num(points.length)}</small>}
        </h3>
        <button type="button" onClick={fermer} aria-label="Fermer la liste des communes">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {points.length > 4 && (
        <label className="atlas-filtre">
          <Search size={16} aria-hidden="true" />
          <input ref={champ} type="search" value={saisie} placeholder="Nom ou code Insee"
            aria-label="Filtrer les communes du groupe par nom ou code Insee"
            onChange={e => filtrer(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown" && resultat.length) {
                e.preventDefault();
                liste.current?.querySelector<HTMLButtonElement>(".atlas-situer")?.focus();
              }
              if (e.key === "Enter" && resultat.length === 1) {
                e.preventDefault();
                situer(resultat[0].p);
              }
            }} />
        </label>
      )}
      <div className="atlas-resultats" ref={liste}>
        {!resultat.length && <p>Aucune commune de ce groupe ne correspond.</p>}
        <ul>
          {resultat.slice(0, limite).map(({ p, departement, archives }) => (
            <li key={p.code}>
              <button type="button" className="atlas-situer" onClick={() => situer(p)}
                title={"Situer " + p.nom + " sur la carte"}>
                <i className={"atlas-dot " + (p.remise ? "remise" : "autre")} aria-hidden="true" />
                <span>
                  {p.nom}
                  <small>{departement} · {p.code}</small>
                  <span className="visually-hidden">
                    {p.remise ? "Remise attestée" : "Remise à établir"} · Situer sur la carte
                  </span>
                </span>
              </button>
              <a href={chemin(pageCommune(p.code, annee))}
                aria-label={"Dossier de " + p.nom + " (" + p.code + ")"}>
                Dossier <ChevronRight size={14} aria-hidden="true" />
              </a>
              {[...archives].map(([href, nom]) => (
                <a key={href} href={href} className="atlas-archive">Dossier de {nom}</a>
              ))}
            </li>
          ))}
        </ul>
        {resultat.length > limite && (
          <button type="button" className="atlas-suite" onClick={e => {
            afficher(limite + tranche);
            if (e.detail === 0) requestAnimationFrame(() =>
              liste.current?.querySelectorAll<HTMLButtonElement>(".atlas-situer")[limite]?.focus());
          }}>
            Voir plus · {num(limite)} sur {num(resultat.length)}
          </button>
        )}
      </div>
    </section>
  );
}
