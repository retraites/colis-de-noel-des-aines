import { campaigns, isCommune, num, townLink } from "../lib/catalogue";
import { markets } from "../lib/marches";
import { anneeValide, dernierCOG } from "../lib/couverture";
import { annuaireAnnuel } from "../lib/geographie-serveur";
import { precisions } from "../lib/dossier-communal.mts";
import { dossierDisponible } from "../lib/liens-contribution.mts";
import { verifications } from "../lib/enquetes-sources";
import { Territoire } from "../interface/territoire";
import { AutresCollectivites } from "../interface/autres-collectivites";
import { SourcesBase } from "../interface/sources-base";
import { SiteMairie } from "../interface/site-mairie";
import { RechercheAccueil } from "../interface/recherche-seniors";
import Introuvable from "../app/not-found";

type Params = Record<string, string>;
// Le rendu des dossiers annuels réutilise le même millésime pour chaque commune.
type Commune = ReturnType<typeof annuaireAnnuel>[number];
const annuaires = new Map<number,Map<string,Commune>>();
function annuaireIndexe(annee:number) {
  if (!annuaires.has(annee)) annuaires.set(annee,new Map(annuaireAnnuel(annee).map(c=>[c[0],c] as const)));
  return annuaires.get(annee)!;
}
export function dossier({ code = "", annee = "" }: Params) {
  if (annee && !anneeValide(annee)) annee = "";
  const actuelles = annuaireIndexe(dernierCOG);
  const commune = annuaireIndexe(Number(annee) || dernierCOG).get(code);
  const liste = campaigns.filter(c => c.code === code);
  const collectivite = !commune && !isCommune(code) && !!liste.length;
  if (!commune && !liste.length) return <Introuvable />;
  const nom = commune?.[1] || liste[0].city;
  const dept = commune?.[2] || liste[0]?.dept || "";
  const historique = actuelles.has(code);
  const rows = liste.filter(c => !annee || c.year === Number(annee));
  const notices = markets.filter(m => m.code === code && (!annee || m.year === Number(annee))).sort((a,b) => b.year - a.year);
  const controles = verifications.filter(v => v.code === code && (!annee || v.year === Number(annee)));
  // Une campagne donne déjà le texte de sa vérification. N’en garder ici que la source.
  const dejaDit = new Set(rows.map(c => c.year + " " + precisions(c)));
  return <Territoire code={code} name={nom} dept={dept} rows={rows} notices={notices.slice(0, 5)}
    total={notices.length} annee={annee} nomActuel={actuelles.get(code)?.[1]} collectivite={collectivite}>
    <section className="panel detailpanel" id="base">
      <h2 id="enquete">Sources et vérifications</h2>
      {historique && <div data-mairie={code} data-dept={dept}><SiteMairie code={code} dept={dept} /></div>}
      {controles.length > 0 && <ul className="audit-list">
        {controles.map((v, i) => <li key={i}>
          <strong>{v.year} · {v.org}</strong>
          {!dejaDit.has(v.year + " " + v.conclusion) && <p>{v.conclusion}</p>}
          <a href={v.source.url}>{v.source.title}</a>
        </li>)}
      </ul>}
      <p><a className="txt-btn" href={"/recherches?vue=pistes&q=" + encodeURIComponent(code)}>Consulter les pistes de recherche</a></p>
      <p><a className="txt-btn" href={"/enquetes?q=" + encodeURIComponent(code) + (annee ? "&annee=" + annee : "")}>Consulter le dossier annuel</a></p>
    </section>
  </Territoire>;
}

export function base(p: Params) {
  if (p.volet === "autres") return <AutresCollectivites filtres={p} />;
  return <main className="wrap sub-main" id="contenu">
    <a className="crumb" href="/">Accueil</a>
    <div className="sub-title">
      <span className="eyebrow rule">Documentation territoriale</span>
      <h1>Les <em>collectivités.</em></h1>
      <p>Consultez les campagnes et les marchés par commune ou parcourez les sources par département.</p>
    </div>
    <section id="dossiers" className="panel detailpanel">
      <h2>Retrouver une commune</h2>
      <RechercheAccueil />
      <nav className="base-links" aria-label="Les collectivités">
        <a href="/?vue=communes&annee=toutes#registre">Annuaire complet</a>
        <a href="/couverture">Couverture par département</a>
        <a href="/base?volet=autres#dossiers">Autres collectivités</a>
        <a href="/enquetes">Enquêtes par exercice</a>
        <a href="/donnees/base-communale.zip" download>Archive SQLite du 7 décembre 2026</a>
      </nav>
    </section>
    <div id="sources-pistes"><SourcesBase suivi={null} /></div>
  </main>;
}

export function carnet({ q = "", page = "1" }: Params) {
  const terme = q.trim().toLowerCase();
  const lignes = verifications.filter(v => !terme ||
    [v.code, v.org, v.year, v.conclusion].join(" ").toLowerCase().includes(terme));
  const taille = 30;
  const pages = Math.max(1, Math.ceil(lignes.length / taille));
  const numero = /^\d+$/.test(page) ? Math.min(pages, Math.max(1, Number(page))) : 1;
  const debut = (numero - 1) * taille;
  function lien(n: number) {
    const params = new URLSearchParams({ page: String(n) });
    if (terme) params.set("q", q);
    return "/veille-seniors?" + params.toString() + "#verifications";
  }
  return <main className="wrap sub-main" id="contenu">
    <a className="crumb" href="/enquetes">Enquêtes par commune</a>
    <div className="sub-title"><span className="eyebrow rule">Sources de l’édition autonome</span>
      <h1>Vérifications <em>sur pièces.</em></h1>
      <p>Ce carnet reprend les vérifications publiées dans le journal du collectif. Vous pouvez télécharger le journal complet.</p>
    </div>
    <form className="panel barre-outils" method="get" action="/veille-seniors">
      <label>Commune, organisme, année ou mot-clé<input type="search" className="field" name="q" defaultValue={q} /></label>
      <button className="btn green">Chercher</button>
      {terme && <a href="/veille-seniors">Effacer la recherche</a>}
      <a href="/donnees/journal-verifications.json" download>Journal complet · JSON</a>
    </form>
    <section id="verifications" tabIndex={-1} aria-labelledby="titre-journal" className="panel detailpanel">
      <h2 id="titre-journal">{num(lignes.length)} vérification{lignes.length === 1 ? "" : "s"}</h2>
      {lignes.length === 0 ? <p>Aucune vérification trouvée. Essayez un autre mot-clé ou un code INSEE.</p> : <>
      {pages > 1 && <p>Résultats {num(debut + 1)} à {num(Math.min(debut + taille, lignes.length))} sur {num(lignes.length)}.</p>}
      <ul className="audit-list">{lignes.slice(debut, debut + taille).map((v, i) => <li key={debut + i}>
        {dossierDisponible(v.code, annuaireIndexe(dernierCOG), campaigns)
          ? <a href={townLink(v.code)}>{v.org} · {v.year}</a>
          : <strong>{v.org} · {v.year}</strong>}
        <p>{v.conclusion}</p><a href={v.source.url}>{v.source.title}</a>
      </li>)}</ul>
      </>}
      {pages > 1 && <nav className="audit-pager" aria-label="Pages du journal des vérifications">
        {numero > 1 && <a className="btn light" href={lien(numero - 1)} rel="prev">Page précédente</a>}
        <span aria-current="page">Page {numero} sur {pages}</span>
        {numero < pages && <a className="btn light" href={lien(numero + 1)} rel="next">Page suivante</a>}
      </nav>}
    </section>
  </main>;
}
