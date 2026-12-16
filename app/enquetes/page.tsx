import { autonome } from "../../lib/chemins.mjs";
import { BookOpenCheck, Download } from "lucide-react";
import { num, norm, deptInfo } from "../../lib/catalogue";
import {
  anneesCOG,
  anneeValide,
  dernierCOG,
  libellesEtat,
  pageCommune,
} from "../../lib/couverture";
import { etatsEnquete, cloture } from "../../lib/enquete";
import { decisionsExercice } from "../../lib/enquetes-db";
import { annuaireAnnuel } from "../../lib/geographie-serveur";
import { dossierAnnuel } from "../../lib/suivi-annuel";
import type { Dossier } from "../../lib/suivi-annuel";

import cibles2026 from "../../data/cibles-marches-2026.json";
const premiereEnquete = new Set(cibles2026);
export const metadata = { title: "Enquêtes par commune et par exercice" };
const filtres: Record<string, string> = {
  toutes: "Tous les dossiers",
  lot2026: "98 communes repérées par un marché en 2026",
  marche: "Marché seul",
  campagne: "Campagne repérée, remise à établir",
  remise: "Remise documentée",
  absence_limitee: "Absence limitée à un dispositif",
  depouille: "Fonds d’actes parcouru",
  piste: "Intitulés correspondant à la recherche",
  a_lire: "Actes accessibles en attente de lecture",
  ouverts: "Enquête en cours",
  clos: "Inventaire annuel clos",
  vierge: "À ouvrir",
};
function filtre(d: Dossier, mode: string) {
  switch (mode) {
    case "lot2026":
      return premiereEnquete.has(d.code);
    case "marche":
    case "campagne":
    case "remise":
      return d.piece === mode;
    case "absence_limitee":
      return d.absenceLimitee;
    case "depouille":
      return d.titres > 0;
    case "a_lire":
      return d.aLire.length > 0;
    case "piste":
      return d.candidats > 0;
    case "ouverts":
      return d.etat === "en_cours" || d.etat === "reexaminer";
    case "clos":
      return cloture(d.etat);
    case "vierge":
      return d.etat === "a_ouvrir";
    default:
      return true;
  }
}
function priorite(d: Dossier) {
  if (d.etat === "reexaminer") return 0;
  if (d.lectures.length || d.derniere) return 1;
  if (d.piece === "marche") return 2;
  if (d.candidats) return 3;
  if (d.piece !== "inconnue") return 4;
  return d.titres ? 5 : 6;
}
const alpha = new Intl.Collator("fr");
export default async function Enquetes({
  searchParams,
}: {
  searchParams: Promise<{
    annee?: string;
    q?: string;
    etat?: string;
    page?: string;
  }>;
}) {
  const query = await searchParams;
  const annee = anneeValide(query.annee || "")
    ? Number(query.annee)
    : dernierCOG;
  const mode =
    (query.etat !== "lot2026" || annee === 2026) &&
    Object.hasOwn(filtres, query.etat || "")
      ? String(query.etat)
      : "toutes";
  const q = (query.q || "").slice(0, 180),
    termes = norm(q).split(" ").filter(Boolean);
  const geo = annuaireAnnuel(annee),
    suivi = await decisionsExercice(annee);
  let rapprochements = 0;
  let clos = 0,
    parcourues = 0,
    actes = 0;
  const selection: Dossier[] = [];
  for (const c of geo) {
    const d = dossierAnnuel(c, annee, suivi.parCode);
    if (cloture(d.etat)) clos++;
    if (premiereEnquete.has(d.code) && d.campagnes) rapprochements++;
    if (d.titres) {
      parcourues++;
      actes += d.titres;
    }
    if (!filtre(d, mode)) continue;
    if (termes.length) {
      const texte = norm(
        [c[0], c[1], c[2], ...(deptInfo[c[2]] || [])].join(" "),
      );
      if (!termes.every((t) => texte.includes(t))) continue;
    }
    selection.push(d);
  }
  selection.sort(
    (a, b) =>
      priorite(a) - priorite(b) ||
      alpha.compare(a.nom, b.nom) ||
      a.code.localeCompare(b.code),
  );
  const pages = Math.max(1, Math.ceil(selection.length / 20)),
    page = Math.min(pages, Math.max(1, Math.floor(Number(query.page) || 1))),
    debut = (page - 1) * 20;
  const urlPage = (n: number) =>
    "/enquetes?" +
    new URLSearchParams({
      annee: String(annee),
      etat: mode,
      q,
      page: String(n),
    }) +
    "#resultats";
  return (
    <main className="wrap sub-main" id="contenu">
      <a className="crumb" href="/">
        Accueil
      </a>
      <div className="sub-title">
        <span className="eyebrow rule">
          <BookOpenCheck size={16} /> SUIVI DOCUMENTAIRE
        </span>
        <h1>
          Les <em>enquêtes.</em>
        </h1>
        <p>
          Suivre les pièces disponibles, les recherches déjà menées et les
          dossiers à compléter, commune par commune.
        </p>
      </div>
      <p className="senior-entry">
        <a className="txt-btn" href="/base">Base communale · tous les exercices et toutes les sources</a>{" · "}
        <a className="txt-btn" href="/veille-seniors">
          Carnet des paniers seniors
        </a>
      </p>
      <div className="audit-stats">
        <div>
          <strong>{num(geo.length)}</strong>
          <span>communes en {annee}</span>
        </div>
        <div>
          <strong>{num(parcourues)}</strong>
          <span>communes dont des intitulés ont été examinés</span>
        </div>
        <div>
          <strong>{num(actes)}</strong>
          <span>intitulés d’actes parcourus</span>
        </div>
        <div>
          <strong>{suivi.disponible ? num(clos) : "—"}</strong>
          <span>dossiers annuels clos sur pièce</span>
        </div>
      </div>
      {annee === 2026 && (
        <section className="panel detailpanel audit-lot">
          <h2>Les 98 communes d’abord repérées par un marché</h2>
          <p>
            Une pièce de campagne a été retrouvée pour{" "}
            <strong>{num(rapprochements)} communes</strong>. Pour les{" "}
            {num(premiereEnquete.size - rapprochements)} autres, le marché reste
            la seule pièce établissant un achat prévu ou engagé.
          </p>
          <a
            className="txt-btn"
            href="/enquetes?annee=2026&etat=lot2026#resultats"
          >
            Voir les 98 dossiers
          </a>{" "}
          ·{" "}
          <a className="txt-btn" href="/donnees/controle-marches-2026.csv">
            Télécharger le bilan et ses sources
          </a>
        </section>
      )}
      <div className="panel detailpanel audit-queue" id="resultats">
        <div className="audit-top">
          <h2>Dossiers par commune</h2>
          <a className="btn light" href={"/api/enquetes/" + annee}>
            <Download size={15} /> Exporter l’exercice
          </a>
        </div>
        <form
          method="get"
          action="/enquetes#resultats"
          className="audit-filter"
        >
          <label>
            Commune ou département
            <input
              className="field"
              name="q"
              defaultValue={q}
              placeholder="Nom, département ou code Insee"
            />
          </label>
          <label>
            Exercice
            <select className="field" name="annee" defaultValue={annee}>
              {anneesCOG.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          <label>
            Situation
            <select className="field" name="etat" defaultValue={mode}>
              {Object.entries(filtres)
                .filter(([k]) => k !== "lot2026" || annee === 2026)
                .map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
            </select>
          </label>
          <button className="btn green">Rechercher</button>
        </form>
        <p className="fineprint">
          {num(selection.length)} dossier{selection.length === 1 ? "" : "s"} ·
          Exercice {annee}
          {!suivi.disponible
            ? autonome ? " · Décisions de clôture non incluses dans cette édition" : " · Décisions de clôture momentanément indisponibles"
            : ""}
        </p>
        {selection.length > 0 ? (
          <div className="table-scroll">
            <table className="registry-table">
              <thead>
                <tr>
                  <th>Commune</th>
                  <th>Pièce sur la distribution</th>
                  <th>Enquête</th>
                </tr>
              </thead>
              <tbody>
                {selection.slice(debut, debut + 20).map((d) => (
                  <tr key={d.code}>
                    <td>
                      <a
                        className="city-name"
                        href={pageCommune(d.code, String(annee)) + "#enquete"}
                      >
                        {d.nom}
                      </a>
                      <small>
                        {d.code} · {deptInfo[d.dept]?.[0] || d.dept}
                      </small>
                    </td>
                    <td>
                      {d.piece === "inconnue"
                        ? "Aucune campagne ni marché rattaché"
                        : libellesEtat[d.piece]}
                      {d.absenceLimitee && (
                        <small>Absence documentée sur un dispositif</small>
                      )}
                    </td>
                    <td>
                      {d.aLire.length > 0 && (
                        <small>
                          {num(d.aLire.length)} acte
                          {d.aLire.length > 1 ? "s" : ""} à lire
                        </small>
                      )}
                      {suivi.disponible
                        ? etatsEnquete[d.etat]
                        : "Décisions indisponibles"}
                      <small>
                        {d.lectures.length
                          ? num(d.lectures.length) + " constat(s) sur pièce"
                          : d.titres
                            ? num(d.titres) + " intitulés examinés"
                            : ""}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">
            Aucun dossier ne correspond à cette sélection.
          </p>
        )}
        {pages > 1 && (
          <div className="audit-pager">
            {page > 1 && <a href={urlPage(page - 1)}>Précédent</a>}
            <span>
              Page {num(page)} sur {num(pages)}
            </span>
            {page < pages && <a href={urlPage(page + 1)}>Suivant</a>}
          </div>
        )}
      </div>
      <section className="panel detailpanel audit-note">
        <h2>À quelles conditions clore un dossier&nbsp;?</h2>
        <p>
          Les publications citées doivent couvrir ensemble toute l’année, tous
          les paniers destinés aux personnes âgées ou retraitées et les organismes qui les distribuent ou les financent. Un
          zéro exige la même preuve de périmètre. Une absence limitée au colis
          de Noël reste inscrite sous ce seul dispositif.
        </p>
        <p>
          <a href="/commune/69273?annee=2024#enquete">
            Bilan chiffré de Corbas
          </a>{" "}
          ·{" "}
          <a href="/commune/59301?annee=2025#enquete">
            Périmètre du constat à Hergnies
          </a>{" "}
          ·{" "}
          <a href="/methode#enquete-publique">
            Sources et règles de vérification
          </a>
        </p>
      </section>
    </main>
  );
}
