import { campaigns, isCommune, num, townLink } from "../lib/catalogue";
import { markets } from "../lib/marches";
import { anneeValide, dernierCOG } from "../lib/couverture";
import { annuaireAnnuel } from "../lib/geographie-serveur";
import { verifications } from "../lib/enquetes-sources";
import { Territoire } from "../interface/territoire";
import { AutresCollectivites } from "../interface/autres-collectivites";
import { SourcesBase } from "../interface/sources-base";
import { SiteMairie } from "../interface/site-mairie";
import { RechercheAccueil } from "../interface/recherche-seniors";
import Introuvable from "../app/not-found";

type Params = Record<string, string>;
export function dossier({ code = "", annee = "" }: Params) {
  if (annee && !anneeValide(annee)) annee = "";
  const actuelles = annuaireAnnuel(dernierCOG);
  const commune = annuaireAnnuel(Number(annee) || dernierCOG).find(c => c[0] === code);
  const liste = campaigns.filter(c => c.code === code);
  const collectivite = !commune && !isCommune(code) && !!liste.length;
  if (!commune && !liste.length) return <Introuvable />;
  const nom = commune?.[1] || liste[0].city;
  const dept = commune?.[2] || liste[0]?.dept || "";
  const historique = actuelles.some(c => c[0] === code);
  const rows = liste.filter(c => !annee || c.year === Number(annee));
  const notices = markets.filter(m => m.code === code && (!annee || m.year === Number(annee))).sort((a,b) => b.year - a.year);
  const controles = verifications.filter(v => v.code === code && (!annee || v.year === Number(annee)));
  return <Territoire code={code} name={nom} dept={dept} rows={rows} notices={notices.slice(0, 5)}
    total={notices.length} annee={annee} historique={historique} collectivite={collectivite}>
    <section className="panel detailpanel" id="base">
      <h2 id="enquete">Sources et vérifications</h2>
      {historique && <SiteMairie code={code} dept={dept} />}
      {controles.length > 0 && <ul className="audit-list">
        {controles.map((v, i) => <li key={i}>
          <strong>{v.year} · {v.org}</strong><p>{v.conclusion}</p><a href={v.source.url}>{v.source.title}</a>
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

export function carnet({ q = "" }: Params) {
  const lignes = verifications.filter(v => !q || [v.code, v.org, v.conclusion].join(" ").toLowerCase().includes(q.toLowerCase()));
  return <main className="wrap sub-main" id="contenu">
    <a className="crumb" href="/enquetes">Enquêtes par commune</a>
    <div className="sub-title"><span className="eyebrow rule">Sources de l’édition autonome</span>
      <h1>Vérifications <em>sur pièces.</em></h1>
      <p>Ce carnet reprend les vérifications publiées dans le journal du collectif. Vous pouvez télécharger le journal complet.</p>
    </div>
    <form className="panel barre-outils" action="/veille-seniors">
      <label>Commune, organisme ou mot-clé<input type="search" className="field" name="q" defaultValue={q} /></label>
      <button className="btn green">Chercher</button>
      <a href="/donnees/journal-verifications.json" download>Journal complet · JSON</a>
    </form>
    <section className="panel detailpanel">
      <h2>{num(lignes.length)} vérification{lignes.length === 1 ? "" : "s"}</h2>
      <ul className="audit-list">{lignes.map((v, i) => <li key={i}>
        <a href={townLink(v.code)}>{v.org} · {v.year}</a><p>{v.conclusion}</p><a href={v.source.url}>{v.source.title}</a>
      </li>)}</ul>
    </section>
  </main>;
}
