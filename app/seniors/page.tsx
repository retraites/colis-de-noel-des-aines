import { BookOpen, ClipboardList, FileText, Landmark, Map as MapIcon, Search } from "lucide-react";
import {
  campaigns, deptInfo, edition, ficheLink, isCommune, num, stageNames, townLink,
  type Campaign, type Commune,
} from "../../lib/catalogue";
import { dernierCOG } from "../../lib/couverture";
import { noelEnCours } from "../../lib/dossier-communal.mjs";
import { parametresContribution } from "../../lib/liens-contribution.mjs";
import { ActionsCommune } from "../../interface/alertes";
import { pistesSeniors } from "../../lib/documents";
import { annuaireAnnuel } from "../../lib/geographie-serveur";
import { cleLieu, trouverCommunes } from "../../lib/seniors.mjs";
import { codePostal, libelleCode, localiser, postalRegistre } from "../../lib/postal.mjs";
import { RechercheSeniors } from "../../interface/recherche-seniors";
import { PaysageNoel } from "../../interface/paysage-noel";
import { SiteMairie } from "../../interface/site-mairie";
import "./seniors.css";

export const metadata = {
  title: "Trouver les colis de Noël des aînés dans sa commune",
  description: "Retrouvez les colis de Noël des aînés dans votre commune, les conditions d’attribution et les sources de chaque campagne.",
};

const selection = [...campaigns].sort(
  (a, b) => b.year - a.year || a.city.localeCompare(b.city, "fr"),
);
const annees = [...new Set(selection.map(r => r.year))];
const taille = 10;
const enCours = noelEnCours(edition.date);

function Resultat({ r, ouvert }: { r: Campaign; ouvert: boolean }) {
  const fiche = ficheLink(r);
  return (
    <li>
      <article aria-labelledby={r.id}>
        <div className="senior-row">
          <h3 id={r.id}><a href={fiche}>{r.city}</a> <span>({r.dept})</span></h3>
          <div className="senior-status">
            <strong>{r.year}</strong>
            <span data-stage={r.stage}>{stageNames[r.stage]}</span>
          </div>
        </div>
        <p className="senior-title">{r.title}</p>
        <p className="senior-org">{r.org}</p>
        <p className="senior-criteria"><b>Pour qui ?</b> {r.eligibility || "Conditions à vérifier auprès de l’organisme."}</p>
        {r.note && <details open={ouvert || undefined}>
          <summary>Détails de la campagne</summary>
          <p>{r.note}</p>
        </details>}
        <div className="senior-links">
          <a href={fiche}><BookOpen size={17} aria-hidden="true" />Voir la fiche</a>
          <a href={r.sources.length === 1 ? r.sources[0].url : fiche + "#sources"}>
            <FileText size={17} aria-hidden="true" />
            {r.sources.length === 1 ? "Lire la source" : "Voir les " + r.sources.length + " sources"}
          </a>
        </div>
      </article>
    </li>
  );
}

function Demarches({ lieu }: { lieu?: Commune }) {
  return (
    <section className="senior-guide" id="demarches">
      <ClipboardList size={26} strokeWidth={1.7} aria-hidden="true"/>
      <h2>Comment en bénéficier ?</h2>
      <p>Les conditions varient selon la commune et l’année. La mairie ou le centre communal d’action sociale (CCAS) peut vous renseigner sur ces points.</p>
      <ul>
        <li>L’âge requis et les conditions de résidence ou de ressources</li>
        <li>La date limite d’inscription et les justificatifs à fournir</li>
        <li>Le lieu de retrait ou la possibilité d’une livraison à domicile</li>
      </ul>
      {lieu && <div className="senior-contact">
        <h3><Landmark size={18} aria-hidden="true" />{lieu[1]}</h3>
        <SiteMairie key={lieu[0]} code={lieu[0]} dept={lieu[2]} />
        <a href={townLink(lieu[0])}>Dossier communal</a>
      </div>}
      <p>Une annonce ne garantit pas que les inscriptions sont encore ouvertes.</p>
    </section>
  );
}

type Params = Record<string, string | string[] | undefined>;
export default async function Page({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const champ = (k: string) => typeof params[k] === "string" ? params[k].trim().slice(0, 100) : "";
  const dept = Object.hasOwn(deptInfo, champ("departement")) ? champ("departement") : "";
  const annee = annees.includes(Number(champ("annee"))) ? String(Number(champ("annee"))) : "";
  const statut = Object.hasOwn(stageNames, champ("statut")) ? champ("statut") : "";
  const q = champ("q");
  const postal = champ("saisie") === "1" ? codePostal(q) : postalRegistre(q);
  const correspondances = postal ? localiser(annuaireAnnuel(dernierCOG), q, dept)
    : trouverCommunes(annuaireAnnuel(dernierCOG), q, dept);
  const suggestion = correspondances.find(c => c[0] === champ("code"));
  const communes = suggestion ? [suggestion] : correspondances;
  const lieu = communes.length === 1 ? communes[0] : undefined;
  const cle = cleLieu(q);
  const codes = new Set(communes.map(c => c[0]));
  const locales = selection.filter(r =>
    (!dept || r.dept === dept) && (!q || (codes.size || postal ? codes.has(r.code || "") :
      isCommune(q.toUpperCase()) ? r.code === q.toUpperCase() : !!cle && cleLieu(r.city).includes(cle))));
  const resultats = locales.filter(r =>
    (!annee || String(r.year) === annee) && (!statut || r.stage === statut));
  const n = resultats.length;
  const pages = Math.max(1, Math.ceil(n / taille));
  const page = Math.min(pages, Math.max(1, parseInt(champ("page"), 10) || 1));
  const init = new URLSearchParams();
  if (q) init.set("q", lieu?.[0] || q);
  if (postal && !lieu) init.set("saisie", "1");
  if (dept) init.set("departement", dept);
  if (annee) init.set("annee", annee);
  if (statut) init.set("statut", statut);
  const adresse = (n: number) => "/seniors?" + new URLSearchParams([...init, ["page", String(n)]]) + "#campagnes";
  const carte = "/?affichage=carte" + (init.size ? "&" + init : "") + "#registre";
  const sansDate = new URLSearchParams(init);
  sansDate.delete("annee");
  sansDate.delete("statut");
  const nombrePistes = pistesSeniors.filter(p => !lieu || p.code === lieu[0]).length;
  const enquete = "/recherches?vue=pistes&public=seniors" + (lieu ? "&q=" + lieu[0] : "") + "#resultats";
  const proposition = parametresContribution({
    commune: lieu?.[1] ?? null, code: lieu?.[0] ?? null, annee,
  });
  return (
    <main id="contenu" className="seniors">
      <section className="hero">
        <div className="wrap senior-hero">
          <div>
            <span className="eyebrow rule">Seniors et retraités</span>
            <h1>Les colis de Noël <em>de votre commune</em></h1>
            <p>Vérifiez les conditions d’accès, les dates et les modalités de retrait des colis de Noël pour les aînés.</p>
          </div>
        </div>
        <PaysageNoel compact />
      </section>
      <div className="wrap senior-body" id="recherche">
        <RechercheSeniors key={init.toString()} recherche={q} lieu={lieu} departement={dept} annees={annees} annee={annee} statut={statut} />
        {communes.length > 1 && <div className="senior-message">
          <strong>{postal ? "Plusieurs communes correspondent à ce code. Choisissez la vôtre." : "Plusieurs communes portent ce nom. Précisez votre choix."}</strong>
          <div className="senior-links">
            {communes.map(([code, nom, d]) => {
              const u = new URLSearchParams(init);
              u.set("q", code);
              u.delete("saisie");
              return <a key={code} href={"/seniors?" + u + "#recherche"}>{nom} · {deptInfo[d]?.[0]} ({d}){postal && " · " + libelleCode(q, code)}</a>;
            })}
          </div>
        </div>}
        <div className="senior-columns">
          <section id="campagnes">
            <div className="senior-row senior-results">
              <h2>{lieu ? lieu[1] + " (" + lieu[2] + ")" : dept ? deptInfo[dept][0] : "Les campagnes"}</h2>
              <div className="senior-links">
                <a className="senior-mobile-help" href="#demarches">Démarches</a>
                {n > 0 && (!q || lieu) && <a href={carte}><MapIcon size={18} aria-hidden="true" />Voir la carte</a>}
                {init.size > 0 && <a href="/seniors#recherche">Réinitialiser</a>}
              </div>
            </div>
            {lieu && <ActionsCommune code={lieu[0]} />}
            {n > 0 ? <>
              <p className="senior-count">{num(n)} campagne{n > 1 ? "s" : ""} · {annee || "Toutes les années, de la plus récente à la plus ancienne"}</p>
              {lieu && !annee && locales[0].year < enCours && <p className="senior-message">
                La dernière fiche date de {locales[0].year}. Contactez la mairie pour savoir si l’opération a été reconduite en {enCours}.
              </p>}
              <ul className="panel senior-list">
                {resultats.slice((page - 1) * taille, page * taille).map((r, i) => <Resultat r={r} key={r.id} ouvert={!!lieu && i === 0} />)}
              </ul>
              {pages > 1 && <nav className="senior-pages" aria-label="Pages de campagnes">
                {page > 1 && <a className="btn light" href={adresse(page - 1)}>Précédente</a>}
                <span>Page {page} sur {pages}</span>
                {page < pages && <a className="btn light" href={adresse(page + 1)}>Suivante</a>}
              </nav>}
            </> : <div className="panel senior-empty">
              <h3>{lieu ? "Aucune campagne recensée pour cette sélection" : "Aucune fiche pour cette recherche"}</h3>
              <p>{locales.length > 0
                ? (locales.length === 1 ? "Une campagne correspond" : num(locales.length) + " campagnes correspondent") +
                  " à votre recherche " + (annee && statut ? "sans les filtres d’année et de statut." :
                    annee ? "sans le filtre d’année." : "sans le filtre de statut.")
                : q && !communes.length ? "Vérifiez le nom, le code postal ou le code Insee et le département sélectionné." :
                  "Une commune peut proposer un panier sans que la distribution figure dans le registre. Renseignez-vous auprès de la mairie."}</p>
              <div className="senior-links">
                {locales.length > 0 && <a href={"/seniors?" + sansDate + "#campagnes"}>Voir {locales.length === 1 ? "la campagne" : "les " + num(locales.length) + " campagnes"}</a>}
                {lieu && locales.length === 0 && <a href="#demarches">Démarches auprès de la mairie</a>}
                {lieu && locales.length === 0 && <a href={"/contribuer?" + proposition}>Proposer une source pour {lieu[1]}</a>}
                {lieu && <a href={"/seniors?departement=" + lieu[2] + "#recherche"}>Explorer le département ({lieu[2]})</a>}
                <a href="/seniors#recherche">Élargir la recherche</a>
              </div>
            </div>}
          </section>
          <aside>
            <Demarches lieu={lieu} />
            <section className="senior-investigation">
              <Search size={22} aria-hidden="true" />
              <h2>Poursuivre l’enquête</h2>
              <p>Les pistes de la presse et des communes restent à vérifier avant de rejoindre le registre.</p>
              <a href={nombrePistes ? enquete : "/recherches?vue=pistes&public=seniors#resultats"}>
                {nombrePistes ? num(nombrePistes) + (nombrePistes === 1 ? " piste à examiner" : " pistes à examiner") +
                  (lieu ? " à " + lieu[1] : " en France") : "Explorer les pistes en France"}
              </a>
              <a href={"/contribuer" + (proposition.size ? "?" + proposition : "")}>Proposer une source</a>
              <a href="/methode#seniors">Quels colis de Noël sont recensés ?</a>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
