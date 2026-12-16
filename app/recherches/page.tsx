import { file, piecesCitees, pistesSeniors } from "../../lib/documents";
import { recherchePaniers } from "../../lib/seniors.mjs";
import { canaux, categorieSource } from "../../lib/categories-sources.mjs";
import { correspondRecherche } from "../../lib/recherche.mjs";
import bilan from "../../data/recherche-bilan.json";
import {
  campaigns,
  dateFr,
  ficheLink,
  num,
  stageNames,
  isCommune,
} from "../../lib/catalogue";

function fieldCanal(canal: string, original: string) {
  const nom = canaux[canal as keyof typeof canaux] || canal;
  return original && categorieSource(original) !== original ? nom + " · " + original : nom;
}

export const metadata = { title: "Recherches documentaires · Panier public" };
const etats: Record<string, string> = {
  a_lire: "À lire",
  a_recouper: "À recouper",
  cite: "Source déjà citée",
};
const vues = {
  campagnes: "Campagnes vérifiées",
  pistes: "Pièces à examiner",
  lectures: "Pièces citées",
};
const reseaux = Object.fromEntries(bilan.reseaux.map((r) => [r.id, r.nom]));
const reseauxCampagnes: Record<string, { plateforme: string; url: string }[]> = bilan.campagnesReseaux;
const lectures: Record<string, string> = {
  index: "Repérée dans un index",
  citation: "Citée sur une page publique",
  publication: "Publication consultée",
};
const nouvelles = campaigns.filter((r) => r.canalRecherche || reseauxCampagnes[r.id]);
const communes = new Set(
  nouvelles.filter((r) => isCommune(r.code)).map((r) => r.code),
);
const autresTerritoires = new Set(
  nouvelles.filter((r) => !isCommune(r.code)).map((r) => r.city),
);
type Ligne = {
  titre: string;
  annee: number | null;
  canal: string;
  canalOriginal: string;
  editeur: string;
  commune: string | null;
  code: string | null;
  etat: string;
  plateformes: string[];
  lecture?: string;
  note: string | null;
  urls: { url: string; texte: string }[];
  suggere: boolean;
  public?: string | null;
  manque?: string;
  remise?: boolean;
};
type Params = {
  vue?: string;
  manque?: string;
  q?: string;
  canal?: string;
  reseau?: string;
  annee?: string;
  page?: string;
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const p = await searchParams;
  const vue = p.vue === "pistes" || p.vue === "lectures" ? p.vue : "campagnes";
  const q = typeof p.q === "string" ? p.q.slice(0, 120) : "",
    canal = Object.hasOwn(canaux, p.canal || "") ? p.canal! : "";
  const reseau = Object.hasOwn(reseaux, p.reseau || "") ? p.reseau! : "";
  const annee = /^\d{4}$/.test(p.annee || "") ? Number(p.annee) : null;
  const recherche = recherchePaniers(q);
  const manque = vue === "pistes" && (p.manque === "commune" || p.manque === "annee" || p.manque === "lieu" || p.manque === "datation" || p.manque === "recouper") ? p.manque : "";
  function adresse(choix: string, page = 1) {
    const u = new URLSearchParams({ vue: choix });
    if (q) u.set("q", q);
    if (manque && choix === "pistes") u.set("manque", manque);
    if (canal) u.set("canal", canal);
    if (reseau) u.set("reseau", reseau);
    if (annee) u.set("annee", String(annee));
    if (page > 1) u.set("page", String(page));
    return "/recherches?" + u.toString() + "#resultats";
  }
  const lignes: Ligne[] =
    vue === "campagnes"
      ? nouvelles.map((r) => ({
          titre: r.title,
          public: r.eligibility,
          annee: r.year,
          canal: categorieSource(r.canalRecherche || "reseau-social"),
          canalOriginal: r.canalRecherche || "Réseau social",
          plateformes: [...new Set((reseauxCampagnes[r.id] || []).map((s) => s.plateforme))],
          editeur: r.sources[0].publisher || "",
          commune: r.city,
          code: r.code,
          etat: stageNames[r.stage] || r.stage,
          note: r.note,
          suggere: false,
          urls: [
            { url: ficheLink(r), texte: "Fiche de campagne" },
            { url: r.sources[0].url, texte: "Pièce justificative" },
            ...(reseauxCampagnes[r.id] || [])
              .filter((s) => s.url !== r.sources[0].url && (!reseau || s.plateforme === reseau))
              .map((s) => ({ url: s.url, texte: "Publication sur " + reseaux[s.plateforme] })),
          ],
        }))
      : (vue === "pistes" ? pistesSeniors : piecesCitees).map((r) => ({
          titre: r.titre,
          manque: r.manque,
          remise: r.indiceRemise,
          annee: r.annee,
          canal: categorieSource(r.canal),
          canalOriginal: r.canal,
          plateformes: r.plateforme ? [r.plateforme] : [],
          lecture: r.lecture ? lectures[r.lecture] : undefined,
          editeur: r.editeur,
          commune: r.commune,
          code: r.code,
          etat: etats[r.statut],
          note: r.motif,
          suggere: r.rattachement === "propose",
          urls: [
            { url: r.url, texte: "Ouvrir la publication" },
            ...(r.reference ? [{ url: r.reference, texte: "Page citant la publication" }] : []),
            ...(r.complements || []).filter((s) => s.url !== r.reference).map((s) => ({
              url: s.url,
              texte: s.title,
            })),
            ...r.documents.map((url, i) => ({
              url,
              texte:
                "Dossier cité" + (r.documents.length > 1 ? " " + (i + 1) : ""),
            })),
          ],
        }));
  const filtres = lignes.filter(
    (r) =>
      (!manque || r.manque === manque ||
        (manque === "datation" && !!r.code && !r.annee && r.etat === etats.a_recouper) ||
        (manque === "recouper" && !!r.annee && r.etat === etats.a_recouper)) &&
      (!annee || r.annee === annee) &&
      (!canal || r.canal === canal || (canal === "reseau-social" && r.plateformes.length > 0)) &&
      (!reseau || r.plateformes.includes(reseau)) &&
      correspondRecherche(recherche, r.code, () => [r.commune, r.code, r.titre, r.editeur, r.canalOriginal, r.public, vue === "pistes" ? r.note : ""].join(" ")),
  );
  const pages = Math.max(1, Math.ceil(filtres.length / 20));
  const page = Math.min(
    pages,
    Math.max(1, Number.parseInt(p.page || "1", 10) || 1),
  );
  const annees = [
    ...new Set(
      [...file.map((r) => r.annee), ...nouvelles.map((r) => r.year)].filter(
        (a): a is number => a !== null,
      ),
    ),
  ].sort((a, b) => b - a);
  return (
    <main className="wrap sub-main" id="contenu">
      <div className="crumbs">
        <a href="/base">Base communale</a>
        <span>/</span>
        <span>Recherches documentaires</span>
      </div>
      <div className="sub-title">
        <h1>
          Recherches <em>documentaires.</em>
        </h1>
        <p>
          Retrouvez les sources des campagnes de Noël pour les personnes âgées et les
          retraités, ainsi que les pistes à vérifier par commune, média ou réseau social.
        </p>
      </div>
      <section className="panel detailpanel audit-note">
        <h2>Résultats au {dateFr(bilan.date)}</h2>
        <p>
          <strong>{num(nouvelles.length)} fiches de campagne vérifiées</strong>{" "}
          couvrent {num(communes.size)} communes
          {autresTerritoires.size === 1
            ? " et un autre territoire (" + [...autresTerritoires][0] + ")"
            : autresTerritoires.size > 1
              ? " et " + num(autresTerritoires.size) + " autres territoires"
              : ""}
          . Les fiches indiquent séparément les annonces, les préparations et
          les remises attestées.
        </p>
        <p>
          La file de lecture contient{" "}
          <a href="/recherches?vue=lectures#resultats">{num(piecesCitees.length)} pièces citées</a>
          {" "}et{" "}
          <a href="/recherches?vue=pistes#resultats">
            {num(pistesSeniors.length)} pistes à examiner
          </a>. L’année de publication peut différer de celle de l’opération.
        </p>
        <div className="base-links">
          <a href="/recherches/file" download="file-documentaire.json">Télécharger les pièces citées et les pistes sur les aînés</a>
        </div>
        <details className="audit-details">
          <summary>Fonds d’origine · presse, flux et archives</summary>
          <p>
            Ces chiffres et journaux décrivent la collecte historique avant sélection.
            Ils peuvent inclure des publications destinées à d’autres publics.
            Les archives recensent {num(bilan.urlsPresse)} références de presse
            sur {num(bilan.domainesPresse)} domaines.
          </p>
          <p>
            Le répertoire de la CPPAP fournit {num(bilan.presseOuverte.repertoire)} adresses
            distinctes de départ et {num(bilan.presseOuverte.imprimes)} titres imprimés, actuels ou historiques. Sur {num(bilan.presseOuverte.sites)} sites visités pour leurs flux
            et plans de site, {num(bilan.presseOuverte.sitesLus)} ont livré un index lisible.
            Les {num(bilan.presseOuverte.recherches)} recherches documentées dans la presse
            complètent le dépouillement des archives ci-dessous.
          </p>
          <div className="table-scroll">
            <table className="registry-table base-sources">
              <thead>
                <tr>
                  <th>Fonds</th>
                  <th>Archives lues</th>
                  <th>Entrées parcourues</th>
                  <th>Liens repérés</th>
                  <th>Erreurs d’accès</th>
                </tr>
              </thead>
              <tbody>
                {bilan.fonds.map((f) => (
                  <tr key={f.editeur}>
                    <td>
                      <a href={f.index}>{f.editeur}</a>
                    </td>
                    <td>{num(f.lues)}</td>
                    <td>{num(f.examines)}</td>
                    <td>{num(f.pistes)}</td>
                    <td>{num(f.echecs + (f.erreur ? 1 : 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="base-links">
            <a href="/recherches?vue=pistes&canal=presse#resultats">Parcourir les pistes de presse</a>
            <a href="/donnees/collecte/presse.json">Journal des archives de presse</a>
            <a href="/donnees/collecte/flux-presse.json">Répertoire et journal des flux</a>
          </div>
        </details>
        <details className="audit-details">
          <summary>Fonds d’origine · réseaux sociaux et plateformes vidéo</summary>
          <p>
            Les archives des recherches sur les réseaux sociaux recensent{" "}
            {num(bilan.urlsSociales)} publications avant sélection, y compris
            celles qui concernent d’autres publics. Le catalogue Dailymotion a livré{" "}
            {num(bilan.videos.pistes)} vidéos sur {num(bilan.videos.pages)} pages de résultats.
          </p>
          <div className="table-scroll">
            <table className="registry-table base-sources">
              <thead><tr><th>Réseau</th><th>Recherches web</th><th>Pistes sur les aînés</th></tr></thead>
              <tbody>
                {bilan.reseaux.map((r) => (
                  <tr key={r.id}>
                    <td><a href={`/recherches?vue=pistes&canal=reseau-social&reseau=${r.id}#resultats`}>{r.nom}</a></td>
                    <td>{num(r.recherches)}</td>
                    <td>{num(pistesSeniors.filter(piste => piste.plateforme === r.id).length)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="base-links">
            <a href="/donnees/collecte/veille-ouverte.json">Publications et requêtes de veille</a>
            <a href="/donnees/collecte/videos.json">Journal Dailymotion</a>
          </div>
        </details>
      </section>
      <section id="resultats" className="panel detailpanel audit-queue">
        <h2>{vues[vue]}</h2>
        <nav className="base-links" aria-label="État de la recherche">
          {Object.entries(vues).map(([v, nom]) => (
            <a
              key={v}
              href={adresse(v)}
              aria-current={v === vue ? "page" : undefined}
            >
              {nom}
            </a>
          ))}
        </nav>
        {vue === "pistes" && (
          <div className="base-carnet">
            <p>Les communes sans fiche passent en premier, puis les années manquantes.
              Le titre ou le résumé mentionne un colis et un public âgé. Vérifiez le contenu,
              l’organisateur, les bénéficiaires et l’année de remise dans la publication.
              Une page qui décrit une tradition sans préciser l’année reste ici et ne compte pas comme une remise.</p>
            <div className="base-links">
              <a href="/recherches?vue=pistes&manque=datation#resultats">Opérations à dater</a>
              <a href="/recherches?vue=pistes&manque=recouper#resultats">Pièces datées à recouper</a>
              <a href="/seniors">Paniers recensés par commune</a>
              <a href="/veille-seniors">Carnet des sources</a>
              <a href="/recherches/file?public=seniors" download="pistes-seniors.json">Télécharger toutes les pistes seniors</a>
            </div>
          </div>
        )}
        {vue === "lectures" && (
          <p>
            Chaque publication renvoie aux fiches qui la citent. Un même article
            peut renseigner plusieurs communes.
          </p>
        )}
        <form
          className="audit-filter recherche-documents"
          method="get"
          action="/recherches#resultats"
        >
          <input type="hidden" name="vue" value={vue} />
          <label>
            Commune, titre ou éditeur
            <input
              className="field"
              name="q"
              defaultValue={q}
              placeholder="Nom ou code Insee"
            />
          </label>
          <label>
            Source
            <select className="field" name="canal" defaultValue={canal}>
              <option value="">Toutes les sources</option>
              {Object.entries(canaux).map(([c, n]) => (
                <option key={c} value={c}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Réseau social
            <select className="field" name="reseau" defaultValue={reseau}>
              <option value="">Tous les réseaux</option>
              {bilan.reseaux.map((r) => <option key={r.id} value={r.id}>{r.nom}</option>)}
            </select>
          </label>
          <label>
            {vue === "campagnes"
              ? "Exercice"
              : "Année de la pièce ou de l’index"}
            <select className="field" name="annee" defaultValue={annee || ""}>
              <option value="">Toutes les années</option>
              {annees.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          {vue === "pistes" && <label>
            À documenter
            <select className="field" name="manque" defaultValue={manque}>
              <option value="">Toutes les pistes</option>
              <option value="commune">Communes sans fiche</option>
              <option value="annee">Années manquantes des communes connues</option>
              <option value="lieu">Communes à identifier</option>
              <option value="datation">Opérations à dater</option>
              <option value="recouper">Pièces datées à recouper</option>
            </select>
          </label>}
          <button className="btn green">Rechercher</button>
        </form>
        <p className="base-resultats">
          {num(filtres.length)} résultat{filtres.length > 1 ? "s" : ""}
          {vue === "campagnes" && <> · <a href="/seniors">Voir les paniers de tout le registre</a></>}
        </p>
        {filtres.length ? (
          <ul className="audit-list">
            {filtres.slice((page - 1) * 20, page * 20).map((r) => (
              <li key={r.urls[0].url}>
                <div className="base-piece-heading">
                  <span className="year-chip">{r.annee || "À dater"}</span>
                  <strong>
                    {r.commune
                      ? r.commune + (r.suggere ? " (à confirmer) · " : " · ")
                      : ""}
                    {r.titre}
                  </strong>
                </div>
                <small>
                  {r.editeur && r.editeur + " · "}{fieldCanal(r.canal, r.canalOriginal)}{r.plateformes.length > 0 && " · " + r.plateformes.map((id) => reseaux[id]).join(", ")} · {r.etat}
                  {r.lecture && " · " + r.lecture}
                </small>
                {vue === "pistes" && (
                  <p className="document-priority">
                    {r.manque === "commune" ? "Commune sans fiche dans le registre" :
                      r.manque === "annee" ? "Année de publication sans fiche pour cette commune" :
                      !r.code ? "Commune à identifier" : !r.annee ? "Année à vérifier" : "Campagne à recouper"}
                    {r.remise && " · Le titre évoque une remise"}
                  </p>
                )}
                {r.note && <p>{r.note}</p>}
                <div className="base-links">
                  {vue === "pistes" && r.code && isCommune(r.code) && <a href={"/commune/" + encodeURIComponent(r.code)}>Consulter le dossier communal</a>}
                  {r.urls.map((u) => (
                    <a key={u.url} href={u.url}>
                      {u.texte}
                    </a>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {reseau ? "Aucune pièce pour " + reseaux[reseau] + " avec ces critères." : "Aucune pièce pour ces critères."}{" "}
            <a href={"/recherches?vue=" + vue + "#resultats"}>
              Effacer les filtres
            </a>
          </p>
        )}
        {pages > 1 && (
          <nav className="audit-pager" aria-label="Pagination">
            {page > 1 && <a href={adresse(vue, page - 1)}>Précédent</a>}
            <span>
              Page {num(page)} sur {num(pages)}
            </span>
            {page < pages && <a href={adresse(vue, page + 1)}>Suivant</a>}
          </nav>
        )}
      </section>
    </main>
  );
}
