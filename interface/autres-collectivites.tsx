import inventaire from "../data/collectivites-2026.json";
import remises from "../data/remises-collectivites.json";
import { norm, num } from "../lib/catalogue-format";
import { mentionSenior } from "../lib/seniors.mjs";
import { campagneNoel } from "../lib/noel.mjs";
import { normaliserRecherche } from "../lib/recherche.mjs";

const types: Record<string, string> = {
  departement: "Départements",
  region: "Régions",
  statut_particulier: "Statuts particuliers",
  outre_mer: "Collectivités d’outre-mer",
  nouvelle_caledonie: "Nouvelle-Calédonie, institutions du territoire",
  province_nc: "Provinces de Nouvelle-Calédonie",
};
type Filtres = { q?: string; type?: string; annee?: string; etat?: string };
export function AutresCollectivites({ filtres }: { filtres: Filtres }) {
  const mots = norm((filtres.q || "").slice(0, 120)).split(" ").filter(Boolean);
  const annee = /^\d{4}$/.test(filtres.annee || "") ? filtres.annee! : "";
  const type = Object.hasOwn(types, filtres.type || "") ? filtres.type! : "";
  const parId = new Map<string, typeof remises>();
  for (const r of remises) {
    if (!mentionSenior(normaliserRecherche(r.titre))) continue;
    if (!campagneNoel({ family: "festif", title: r.titre, note: r.note })) continue;
    const groupe = parId.get(r.id) ?? [];
    groupe.push(r);
    parId.set(r.id, groupe);
  }
  const lignes = inventaire.map((i) => ({
    ...i,
    preuves: (parId.get(i.id) || []).filter((r) => !annee || String(r.annee) === annee)
      .sort((a, b) => b.annee - a.annee),
  })).filter((i) => (!type || i.type === type)
    && mots.every((mot) => norm(i.nom + " " + i.code).includes(mot))
    && (filtres.etat !== "remise" || i.preuves.length > 0),
  ).sort((a, b) => Number(!!b.preuves.length) - Number(!!a.preuves.length)
    || a.nom.localeCompare(b.nom, "fr"));
  return (
    <main className="wrap sub-main" id="contenu">
      <a className="crumb" href="/">Accueil</a>
      <div className="sub-title">
        <h1>Les <em>collectivités.</em></h1>
        <p>Les paniers de Noël et de fin d’année destinés aux aînés et retraités sont rattachés à la collectivité organisatrice. Pour une opération mixte, les quantités peuvent inclure les autres bénéficiaires.</p>
        <nav className="base-links" aria-label="Périmètre de recherche">
          <a href="/base#dossiers">Communes</a>
          <a href="/base?volet=autres#dossiers" aria-current="page">Autres collectivités</a>
          <a href="/base#sources-pistes">Sources et pistes</a>
        </nav>
      </div>
      <section id="dossiers" className="panel detailpanel">
        <h2>Autres collectivités</h2>
        <p>{num(inventaire.length)} entités à suivre, d’après le <a href="https://www.insee.fr/fr/information/8740222">Code officiel géographique 2026</a> et le <a href="https://www.legifrance.gouv.fr/loda/id/LEGISCTA000006087776">statut des provinces de Nouvelle-Calédonie</a>. Les collectivités uniques ne sont comptées qu’une fois. Paris figure ici pour ses opérations de compétence départementale.</p>
        <p className="fineprint">Ce volet a son propre suivi. Une remise non documentée n’est pas une preuve d’absence. Les intercommunalités ne sont pas incluses dans cet inventaire.</p>
        <form action="/base#dossiers" method="get" className="audit-filter">
          <input type="hidden" name="volet" value="autres" />
          <label>Nom ou code<input className="field" name="q" defaultValue={filtres.q} /></label>
          <label>Type<select className="field" name="type" defaultValue={type}>
            <option value="">Tous les types</option>
            {Object.entries(types).map(([id, lib]) => <option value={id} key={id}>{lib}</option>)}
          </select></label>
          <label>Année<select className="field" name="annee" defaultValue={annee}>
            <option value="">Toutes les années</option>
            {Array.from({ length: 19 }, (_, i) => 2026 - i).map((a) => <option key={a}>{a}</option>)}
          </select></label>
          <label>État<select className="field" name="etat" defaultValue={filtres.etat === "remise" ? "remise" : ""}>
            <option value="">Tous les dossiers</option><option value="remise">Remises confirmées</option>
          </select></label>
          <button className="btn green">Rechercher</button>
        </form>
        <p>{num(lignes.length)} {lignes.length === 1 ? "dossier" : "dossiers"}</p>
        <ul className="audit-list">
          {lignes.map((i) => (
            <li key={i.id} id={i.id.replace(":", "-")}>
              <h3>{i.nom}</h3>
              <p className="fineprint">{types[i.type]} · {i.code}</p>
              {i.preuves.length ? i.preuves.map((r) => (
                <div key={r.annee + "-" + r.operation}>
                  <strong>{r.annee} · {r.titre}{r.quantite !== null ? " · " + num(r.quantite) + " colis" : ""}</strong>
                  <p>{r.note} <a href={r.url}>{r.source}</a></p>
                </div>
              )) : <p>Aucune remise documentée dans ce volet{annee ? " pour " + annee : ""}.</p>}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
