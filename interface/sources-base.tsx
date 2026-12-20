import { autonome } from "../lib/chemins.mjs";
import recherche from "../data/recherche-bilan.json";
import bilan from "../data/base-bilan.json";
import contacts from "../public/donnees/source-sites-mairies.json";
import marches from "../public/donnees/marches-manifeste.json";
import { num } from "../lib/catalogue-format";
import { dernierCOG, millesimes } from "../lib/couverture";

export function SourcesBase({
  suivi,
}: {
  suivi: { sites: number; lisibles: number; pistes: number } | null;
}) {
  const etats = bilan.mairies.etats as Record<string, number>;
  const lisibles =
    suivi?.lisibles ?? (etats.parcouru || 0) + (etats.partiel || 0);
  const sites = suivi?.sites ?? bilan.mairies.interrogees;
  return (
    <section id="sources" className="panel detailpanel audit-note">
      <h2>Quelles sources ont été utilisées&nbsp;?</h2>
      <p>
        Les comptages ci-dessous portent sur l’édition nationale, tous exercices
        confondus. Chaque dossier donne les liens vers les pièces qui le
        concernent.
      </p>
      <div className="table-scroll">
        <table className="registry-table base-sources">
          <thead>
            <tr>
              <th>Fonds</th>
              <th>Travail réalisé</th>
              <th>Ce que l’on peut en tirer</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <a href={millesimes[String(dernierCOG)].source}>
                  Insee · géographie
                </a>
              </td>
              <td>19 millésimes du Code officiel géographique</td>
              <td>
                Nom et code de chaque commune à chaque exercice, fusions
                comprises.
              </td>
            </tr>
            <tr>
              <td>
                <a href="/donnees/source-sites-mairies.json">
                  Annuaire de l’administration · DILA
                </a>
              </td>
              <td>
                {num(contacts.sites)} adresses de sites municipaux référencées
              </td>
              <td>Point de départ pour retrouver une publication locale.</td>
            </tr>
            <tr>
              <td>
                <a href="/donnees/methode-marches.md">BOAMP, DECP et Colibre</a>
              </td>
              <td>
                {num(marches.notices_ou_lots)} avis ou lots retenus · 2015–2026
              </td>
              <td>
                Consultations et attributions. Les mêmes achats peuvent figurer
                dans plusieurs flux.
              </td>
            </tr>
            <tr>
              <td>
                <a href="/donnees/collecte/boamp.json">
                  BOAMP · recherche complémentaire
                </a>
              </td>
              <td>
                {num(bilan.boamp.avis_bruts)} avis examinés sur le flux DILA,
                tous les résultats par commune et année.
              </td>
              <td>
                {num(bilan.boamp.pistes_nouvelles)} avis supplémentaires pour{" "}
                {num(bilan.boamp.communes)} communes, à rapprocher des contrats
                et à vérifier sur pièces.
              </td>
            </tr>
            {bilan.fonds.map((f) => (
              <tr key={f.nom}>
                <td>
                  <a href={f.url}>{f.nom}</a>
                </td>
                <td>
                  {num(f.examines)} intitulés examinés · {num(f.communes)} codes
                  territoriaux · {f.annees[0]}–{f.annees.at(-1)}
                </td>
                <td>
                  {num(f.pistes)} correspondances de recherche avant relecture.
                </td>
              </tr>
            ))}
            <tr>
              <td>
                <a href="https://public.opendatasoft.com/explore/dataset/evenements-publics-openagenda/">
                  Agendas locaux · OpenAgenda
                </a>
              </td>
              <td>
                {num(bilan.agenda.evenementsUniquesExamines)} événements
                distincts examinés dans les résultats de recherche
              </td>
              <td>
                {num(bilan.agenda.pistes)} annonces rattachées à{" "}
                {num(bilan.agenda.communes)} communes. La remise reste à
                vérifier.
              </td>
            </tr>
            <tr>
              <td>
                <a href="/recherches">
                  Presse, radio et télévision
                </a>
              </td>
              <td>
                {num(recherche.archivesLues)} archives de médias dépouillées,{" "}
                {num(recherche.examines)} entrées d’index parcourues. Les flux de nouveaux éditeurs et la recherche par sujet complètent ces archives.
              </td>
              <td>
                {num(recherche.urlsPresse)} liens distincts repérés. Les
                campagnes relues sont consultables par commune et par exercice.
              </td>
            </tr>
            <tr>
              <td>
                <a href="/recherches?vue=pistes&canal=reseau-social#resultats">
                  Réseaux sociaux et plateformes vidéo
                </a>
              </td>
              <td>
                {num(recherche.urlsSociales)} publications repérées.
                La veille couvre {num(recherche.reseaux.length)} réseaux par l’index
                web, les citations publiques et les catalogues accessibles.
              </td>
              <td>
                Une vidéo datée, une transcription ou une reproduction
                municipale peuvent documenter une annonce ou une remise.
              </td>
            </tr>
            <tr>
              <td>Actualités des sites municipaux</td>
              <td>
                {num(sites)} sites interrogés · {num(lisibles)} recherches
                exploitables
              </td>
              <td>
                {num(suivi?.pistes ?? bilan.mairies.pistes)} articles repérés
                par mots-clés. {num(sites - lisibles)} sites demandent une autre
                voie d’accès.
              </td>
            </tr>
            <tr>
              <td>
                <a href="/veille-seniors">
                  Bulletins, CCAS et rapports de contrôle
                </a>
              </td>
              <td>
                Lecture de pièces à l’unité, avec le registre et le carnet des
                seniors.
              </td>
              <td>
                Public, remise effective, volume ou dépense selon les éléments
                publiés.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <details className="audit-details">
        <summary>Provenance des pièces et sources restant à explorer</summary>
        <p>
          Hors annuaires et journaux de passage, l’index de cette édition cite{" "}
          {num(bilan.urls)} URL distinctes sur {num(bilan.domaines)} domaines.
          {!autonome && "Le carnet de veille et le journal éditorial s’y ajoutent en direct. "}Un
          même document peut servir à plusieurs constats.
        </p>
        <ul className="base-domains">
          {bilan.principauxDomaines.slice(0, 8).map(([hote, n]) => (
            <li key={hote}>
              {hote} · {num(Number(n))} citations
            </li>
          ))}
        </ul>
        <p>
          Sur les {num(bilan.scdl.ressources)} ressources considérées par la
          collecte SCDL, {num(bilan.scdl.erreurs)} ont rencontré une erreur. Les
          émetteurs impossibles à rattacher à une commune sont conservés dans le{" "}
          <a href="/donnees/collecte/scdl.json">
            bilan détaillé de la collecte SCDL
          </a>
          .
        </p>
        <p>
          Les profils d’acheteur, les archives des CCAS et CIAS, les bulletins
          numérisés et les archives de presse s’enrichissent au fil des passages.
          De nouveaux titres peuvent être proposés à chaque recherche.
          Le portail européen <a href="https://ted.europa.eu/fr/">TED</a> reste
          à interroger directement et à recouper avec le BOAMP.
        </p>
        <div className="base-links">
          <a href="/donnees/collecte/openagenda.json">
            Requêtes et résultats OpenAgenda
          </a>
          <a href="/donnees/collecte/mairies.json">
            Relevé initial des sites municipaux
          </a>
          <a href="/donnees/collecte/pages-archivees.json">
            Anciennes pages et anciens bulletins repérés dans Internet Archive
          </a>
        </div>
        <p>
          La recherche automatique sur les sites municipaux porte sur les
          articles WordPress. Les nouveaux passages cherchent « colis », «
          panier » et « coffret ». Les pages disparues ou modifiées depuis et les
          anciens bulletins sont cherchés dans les copies d’Internet Archive. Les
          PDF scannés, les sites d’un autre format et les documents conservés en
          mairie demandent un autre passage.
        </p>
      </details>
    </section>
  );
}
