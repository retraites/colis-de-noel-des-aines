import secondeLecture from "../../public/donnees/synthese-lecture.json";
import {
  BookOpen,
  CalendarDays,
  Database,
  Download,
  ExternalLink,
  MapPin,
} from "lucide-react";
import {
  campaigns,
  dateFr,
  edition,
  campaignCodes,
  euros,
  num,
  range,
  years,
} from "../../lib/catalogue";
import { indicateurs } from "../../lib/indicateurs";
import {
  anneesCOG,
  dernierCOG,
  couverture,
  millesimes,
  vueCommunes,
} from "../../lib/couverture";
import { balayages, fonds, verifications } from "../../lib/enquetes-sources";
const fondsParEditeur = new Map<
  string,
  { titres: number; indices: number; communes: Set<string>; url: string }
>();
for (const ligne of balayages) {
  const source = fonds[ligne.sourceKey];
  const nom = source.publisher || source.title;
  const groupe = fondsParEditeur.get(nom) || {
    titres: 0,
    indices: 0,
    communes: new Set<string>(),
    url:
      "catalogue" in source && typeof source.catalogue === "string"
        ? source.catalogue
        : source.url,
  };
  groupe.titres += ligne.examines;
  groupe.indices += ligne.candidats;
  groupe.communes.add(ligne.code);
  fondsParEditeur.set(nom, groupe);
}
export const metadata = { title: "Sources, couverture et méthodologie" };
const cog = "https://www.insee.fr/fr/information/8740222";
const dgcl =
  "https://www.collectivites-locales.gouv.fr/files/files/Etudes-et-statistiques/Les%20collectivit%C3%A9s%20locales%20en%20chiffres/2026/BAT_web-CL_en_chiffres_2026.pdf#page=22";
function Ref({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      className="source-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ExternalLink size={13} />
    </a>
  );
}
const sections = [
  ["perimetre", "Ce que le registre couvre"],
  ["preuves", "Comment lire une fiche"],
  ["travaux", "Travaux existants"],
  ["indicateurs", "Calcul des indicateurs"],
  ["population-65-plus", "Habitants de 65 ans ou plus"],
  ["enquete-publique", "Enquête sur pièces publiques"],
  ["couverture", "Couverture par exercice"],
  ["donnees", "Données et révisions"],
];
export default function Page() {
  const montant = campaigns.filter((r) => r.amount != null).length,
    unites = campaigns.filter((r) => r.unit != null).length,
    q = campaigns.filter((r) => r.q != null).length;
  const achats = campaigns.filter(
    (r) => r.amount != null && r.amountKind === "commande" && r.tax === "TTC",
  );
  const anneesAchats = achats.map(r => r.year);
  const communesAchats = new Set(achats.filter(r => r.code && campaignCodes.has(r.code)).map(r => r.code));
  const other = new Set(
    campaigns
      .filter((r) => r.code && !campaignCodes.has(r.code))
      .map((r) => r.code),
  ).size;
  const toutePeriode = couverture("").bilan;
  const annuaire = "/api/annuaire/" + dernierCOG + "?format=csv";
  return (
    <main className="wrap sub-main" id="contenu">
      <a className="crumb" href="/">
        Accueil
      </a>
      <div className="sub-title">
        <span className="eyebrow rule">SOURCES ET MÉTHODE</span>
        <h1>
          Les chiffres <em>à la source.</em>
        </h1>
        <p>
          Catalogue et exports CSV générés le {dateFr(edition.date)}. Les référentiels
          communaux ont été contrôlés le 7 décembre 2026.
        </p>
      </div>
      <p className="senior-entry"><a className="txt-btn" href="/base#sources">Voir les fonds effectivement exploités et le fonctionnement de la base communale</a></p>
      <div className="two-col">
        <div>
          <section id="perimetre" className="panel method-section">
            <span className="eyebrow">
              <MapPin size={16} /> PÉRIMÈTRE
            </span>
            <h2>Ce que le registre couvre</h2>
            <p>
              Notre collectif citoyen indépendant recense les colis de Noël offerts aux personnes âgées ou retraitées.
              Les sources les appellent parfois « paniers garnis », « coffrets gourmands »
              ou « colis de fin d’année ». Nous vérifions qu’il s’agit bien d’une distribution de Noël. Les communes, les centres
              communaux et intercommunaux d’action sociale (CCAS et CIAS),
              d’autres collectivités ou leurs partenaires les financent ou les
              distribuent. Les colis de Noël sous condition de ressources
              figurent aussi dans le registre.
            </p>
            <h3 id="seniors">Quels colis entrent dans le registre&nbsp;?</h3>
            <p>
              Les sources doivent désigner les aînés, les retraités ou les
              résidents d’un établissement pour personnes âgées parmi les
              bénéficiaires. Un âge minimum de 60 ans ou plus permet aussi
              d’identifier ces campagnes. Le registre tient compte des termes
              locaux comme « gramounes » et « matahiapo ». Chaque organisme
              fixe ses propres <a href="/seniors">conditions d’accès</a>.
            </p>
            <p>
              Une aide ouverte à tous ne suffit pas pour figurer au registre.
              Si une campagne vise explicitement les aînés et d’autres publics,
              nous la conservons. Lorsque la source donne uniquement un total,
              les quantités et les montants couvrent tous les bénéficiaires de
              cette campagne.
            </p>
            <p>
              Les <a href="/recherches?vue=pistes&public=seniors#resultats">pistes à vérifier</a>{" "}
              croisent un indice sur le colis et un indice sur le public. Nous recherchons dans le registre les fiches de la commune proposée
              pour l’année de publication. Un article paru en janvier peut concerner
              le Noël précédent. Seule la lecture de la source permet d’établir la
              date et la réalité de la distribution.
            </p>
            <p>
              Au 1ᵉʳ janvier 2026, l’annuaire compte{" "}
              <strong>{num(toutePeriode.communes)} communes</strong>. La
              métropole en compte 34 746 et les cinq départements et régions
              d’outre-mer 129. S’y ajoutent les 48 communes de Polynésie
              française, les 33 de Nouvelle-Calédonie et les 2 de
              Saint-Pierre-et-Miquelon. Les arrondissements municipaux et les
              communes associées ou déléguées relèvent de leur commune de
              rattachement pour ce décompte.
            </p>
            <p>
              Les campagnes d’un CIAS, d’un syndicat ou d’une collectivité comme
              Saint-Martin, Saint-Barthélemy ou Wallis-et-Futuna peuvent figurer
              dans le registre sous leur propre identifiant. Une campagne
              intercommunale dont la ventilation est inconnue reste visible au
              niveau du groupement.
            </p>
            <p>
              Les {num(campaigns.length)} opérations annuelles documentées
              couvrent {num(campaignCodes.size)} codes communaux et {num(other)}{" "}
              autres territoires, tous exercices confondus. Sur la liste des
              communes de {dernierCOG},{" "}
              {num(toutePeriode.communes - toutePeriode.inconnue)} ont au moins
              une campagne ou une pièce de marché rattachée sur l’ensemble de la
              période.
            </p>
            <p>
              Les repas servis sur place, les bons d’achat et les cartes cadeaux
              sortent du décompte. Une source n’a pas à détailler le contenu des
              colis pour être retenue. La composition est décrite lorsqu’elle
              la précise.
            </p>
            <p>
              Nous retenons les opérations que les pièces rattachent à Noël ou
              aux fêtes de fin d’année, y compris les remises festives de décembre.
              La date de publication seule ne suffit pas. Le registre distingue les{" "}
              <a href="/?statut=distribue&affichage=liste#registre">remises attestées</a>{" "}
              des annonces et des préparatifs. Quand un bilan regroupe plusieurs
              saisons, seuls les nombres et les montants propres à Noël sont affichés.
              Les autres distributions, par exemple celles de Pâques, sont exclues.
            </p>
            <p>
              <Ref href={cog}>Code officiel géographique 2026</Ref> ·{" "}
              <Ref href="https://www.insee.fr/fr/information/2560452">
                Millésimes de l’Insee
              </Ref>{" "}
              · <Ref href={dgcl}>Décompte national de la DGCL, p. 20</Ref>
            </p>
          </section>
          <section id="preuves" className="panel method-section">
            <span className="eyebrow">
              <BookOpen size={16} /> LECTURE DES PIÈCES
            </span>
            <h2>Comment lire une fiche</h2>
            <h3>Unité et date</h3>
            <p>
              Le registre rattache le panier à l’année de la campagne, qui peut
              différer de l’année comptable ou de la publication du bilan. Un
              colis pour un couple compte pour un colis. Un nombre de personnes,
              de foyers éligibles ou d’inscrits figure en note quand le document
              compte des bénéficiaires. L’astérisque signale un volume arrondi
              ou une borne, dont la fiche donne le sens.
            </p>
            <h3>Quantité et stade</h3>
            <p>
              Les quantités annoncées, préparées, commandées et effectivement
              remises ont des statuts distincts. Un bilan daté peut établir un
              pointage en cours de campagne. La fiche de Limoges 2022 conserve
              ainsi l’annonce de 9 000 colis et le pointage de 7 041 retraits au
              15 décembre avec leurs deux pièces.{" "}
              <a href="/fiche/87085-2022-colis-de-noel-des-seniors">
                Consulter la fiche de Limoges
              </a>
              .
            </p>
            <h3>Montant et assiette</h3>
            <p>
              Le type de montant indique une dépense constatée, une commande, un
              budget annoncé, un devis retenu ou une valeur déclarée. La base conserve HT, TTC ou
              « fiscalité non précisée ». Les montants sont en euros courants de
              l’exercice. La fiche reprend un prix publié ou une moyenne
              identifiable lorsque le montant et le nombre ont un périmètre
              comparable. Les tarifs par format distinguent les prix, les plafonds,
              les participations communales, les valeurs déclarées, les devis, les budgets et les estimations.
              Chaque tarif renvoie à sa pièce. Les prix de plusieurs formats ne sont ni additionnés ni moyennés.
            </p>
            <h3>Pièces et divergences</h3>
            <p>
              Les comptes financiers, mandats et rapports de contrôle étayent
              les dépenses. Les délibérations documentent les crédits et
              décisions. Les marchés renseignent le besoin, l’attribution et la
              durée. Les bilans locaux établissent les volumes remis. Presse et
              communications municipales sont identifiées par leur éditeur.
              Lorsqu’une divergence persiste, les chiffres et les pièces restent
              visibles dans la note de lecture. Un champ vide signifie que
              l’information reste à documenter.
            </p>
            <h3>Achats sur plusieurs années</h3>
            <p>
              Une consultation, une attribution et plusieurs lots peuvent
              décrire un même achat. Un avis peut fixer un plafond par période
              ou estimer la valeur du marché sur plusieurs années. Pour
              connaître le coût d’une campagne précise, il faut consulter les
              bons de commande et les pièces d’exécution.
            </p>
          </section>
          <section id="travaux" className="panel method-section">
            <h2>Les travaux existants</h2>
            <p>
              La recherche a identifié des séries locales et des sources
              nationales complémentaires. Aucun des répertoires consultés ne
              réunit à lui seul les quantités remises et les dépenses de chaque
              collectivité pour chaque année.
            </p>
            <h3>Enquête nationale de la DREES</h3>
            <p>
              L’enquête ASCO mesure la fréquence des colis de fin d’année par
              taille de commune à fin 2014, en métropole et dans les DROM hors
              Mayotte. Elle donne un repère national historique.{" "}
              <Ref href="https://drees.solidarites-sante.gouv.fr/sites/default/files/2021-03/9-17_0.pdf">
                Enquête ASCO, DREES
              </Ref>
            </p>
            <h3>Chambres régionales des comptes et presse</h3>
            <p>
              À Douai, le rapport de contrôle distingue les colis des seniors
              des autres distributions. Seuls les premiers figurent au registre.
              L’enquête du Parisien sur les Hauts-de-Seine en 2017 documente
              plusieurs communes. Les fiches distinguent le choix d’un panier,
              le nombre annoncé et les remises.{" "}
              <a href="/donnees/pistes-a-recouper.json">
                Consulter les pistes à recouper
              </a>
              .{" "}
              <Ref href="https://www.ccomptes.fr/sites/default/files/EzPublish/NPR201511.pdf#page=10">
                CRC, Douai, p. 10
              </Ref>{" "}
              ·{" "}
              <Ref href="https://www.leparisien.fr/hauts-de-seine-92/hauts-de-seine-comment-votre-ville-gate-ses-seniors-a-noel-13-12-2017-7450749.php">
                Enquête du Parisien
              </Ref>
            </p>
            <h3>DECP, Colibre et BOAMP</h3>
            <p>
              Le relevé du 16 décembre 2026 comptait 582 attributions et 281 consultations
              avant les relectures automatiques suivantes.
              Un avis peut couvrir plusieurs années ou plusieurs publics.
              {" "}<a href="/donnees/methode-marches.md">Protocole et résultats</a>
              {" · "}<a href="/donnees/marches-decp-2026-12-16.json">Bilan des déclarations</a>
              {" · "}<a href="/donnees/marches-boamp-2026-12-16.json">Bilan des avis</a>
            </p>
            <p>
              Lorsqu’un intitulé est incomplet, Dot recherche les pièces qui relient
              le marché aux colis de Noël des aînés. Après vérification de la référence,
              de la provenance des liens et des doublons, le registre intègre les
              marchés retenus avec leurs sources publiques. Les dossiers incertains
              restent en attente. Un marché ne prouve ni la remise des colis ni la
              somme effectivement payée.
            </p>
            <h3>Comment les nouvelles campagnes sont-elles vérifiées ?</h3>
            <p>
              Un point marron indique qu’une campagne a laissé une trace publique datée.
              Un article de presse, une publication associative, une annonce ou un
              document communal peuvent suffire. La source doit permettre de reconnaître
              la commune, le Noël concerné et les colis destinés aux aînés.
              Le vert est réservé à une remise attestée. Un indice ne permet de
              déduire ni le nombre de colis remis ni une dépense.
            </p>
            <p>
              Pour chaque Noël depuis 2004, un programme ouvre la pièce repérée. Il y
              cherche la commune, l’année, les aînés et la remise des colis avant
              publication. Un doute abaisse le niveau affiché, de la remise à l’annonce
              ou au simple indice. Chaque fiche cite sa source et, pour un PDF, la page concernée.
              Si la page a disparu, la fiche cite la copie gardée par Internet Archive et en donne la date.
            </p>
            <p>
              Une annonce reste signalée comme telle jusqu’à ce qu’une nouvelle
              pièce atteste une remise. Une distribution partielle compte parmi les
              remises documentées et porte une mention explicite. Une pièce muette
              ou contraire n’est pas publiée. L’absence de pièce ne permet pas de
              conclure à l’absence de colis.
            </p>
            <h3>Comment vérifions-nous le total payé ?</h3>
            <p>
              Dot recherche le justificatif de la commune ou du CCAS, y compris
              pour les campagnes déjà recensées sans marché identifié. Avant
              publication, un second contrôle relit la page citée du PDF et vérifie
              le payeur, l’année de Noël, les bénéficiaires et le montant total
              réglé pour les colis. Un paiement partiel ou un mandat seul reste
              à vérifier. L’absence de résultat laisse la dépense inconnue.
            </p>
            <p>
              Le dossier communal présente un seul total par Noël, même si
              plusieurs lots ont servi à acheter les colis. Le fichier des
              paiements peut reprendre une dépense de la fiche de campagne.
              Additionner les deux fichiers compterait cette dépense deux fois.
            </p>
            <p>
              Le registre réutilise la consolidation des données essentielles de
              la commande publique de Colibre, l’identification des acheteurs et
              titulaires et les numéros d’avis du BOAMP. Les intitulés de colis,
              paniers et coffrets servent à repérer les pièces.
              Le registre conserve les lots que leur objet ou leur description
              relie aux fêtes de fin d’année. Les doublons entre déclarations et modifications font
              l’objet de rapprochements. Les notices et lots restent
              consultables comme pièces d’achat. Les petits achats directs, les
              dons et les marchés aux intitulés génériques demandent un
              dépouillement local.{" "}
              <Ref href="https://www.data.gouv.fr/datasets/donnees-essentielles-de-la-commande-publique-consolidees-format-tabulaire">
                Consolidation Colibre
              </Ref>{" "}
              ·{" "}
              <Ref href="https://data.economie.gouv.fr/pages/donnees-essentielles-de-la-commande-publique/">
                Source ministérielle
              </Ref>{" "}
              ·{" "}
              <Ref href="https://www.boamp.fr/pages/donnees-ouvertes-et-api/">
                Avis du BOAMP
              </Ref>
            </p>
          </section>
          <section id="indicateurs" className="panel method-section">
            <h2>Calcul des indicateurs</h2>
            <p>
              Les quatre chiffres de l’accueil portent sur Noël et les fêtes de fin
              d’année dans toute la France, outre-mer compris, toutes années confondues.
              Seuls les résultats du
              registre et la carte changent avec les filtres.
            </p>
            <ul>
              <li>
                <b>Communes documentées.</b> Sur les {num(indicateurs.communes)} communes
                de l’annuaire au 1ᵉʳ janvier {dernierCOG}, {num(indicateurs.documentees)} ont
                au moins une campagne documentée, soit {indicateurs.taux}. Chaque commune
                compte une seule fois. Un marché seul ne suffit pas. La couverture
                mesure l’avancement de l’enquête. Une commune sans fiche peut aussi
                distribuer des paniers.
              </li>
              <li>
                <b>Campagnes recensées.</b> {num(indicateurs.campagnes)} fiches, y
                compris les campagnes intercommunales. Une commune peut organiser
                plusieurs campagnes la même année.
              </li>
              <li>
                <b>Distributions attestées.</b> Pour {num(indicateurs.distributions)} campagnes,
                une source confirme la remise effective des paniers. Une annonce
                ou une commande ne suffit pas.
              </li>
              <li>
                <b>Campagnes avec montant ou prix.</b> {num(indicateurs.chiffrees)} fiches
                indiquent un montant global, un montant par panier ou un tarif par format.
                Chaque fiche compte une fois, quel que soit le nombre de tarifs.
                Le total inclut les budgets, commandes, dépenses, valeurs déclarées,
                estimations, plafonds, participations et devis.
              </li>
            </ul>
            <h3>Années documentées et commandes TTC</h3>
            <p>
              Le registre couvre {years.length} années distinctes ({range}).
              La quantité de données disponibles varie selon les années.
            </p>
            {achats.length > 0 && (
              <p>
                Seules {num(achats.length)} fiches indiquent un montant de commande
                explicitement TTC, pour {num(communesAchats.size)} communes
                entre {Math.min(...anneesAchats)} et {Math.max(...anneesAchats)}.
                Leur somme de <strong>{euros(achats.reduce((n, r) => n + (r.amount ?? 0), 0))}</strong>{" "}
                concerne uniquement ces commandes. Elle ne permet pas d’estimer
                la dépense nationale ni de connaître les montants réellement payés.
              </p>
            )}
          </section>
          <section id="population-65-plus" className="panel method-section">
            <h2>Habitants de 65 ans ou plus</h2>
            <p>
              Le dossier communal indique combien d’habitants avaient au moins 65 ans
              au recensement de 2023. Chaque commune fixe ses propres conditions
              d’attribution. Seule une pièce sur la distribution peut préciser
              combien de personnes ont reçu un colis.
            </p>
            <p>
              Pour les campagnes à partir de 2023, nous divisons la dépense exécutée
              documentée pour la campagne par cet effectif communal, conservé sans
              arrondi. L’effectif affiché est arrondi à l’unité et le résultat au
              centime. La population de référence reste celle de 2023, y compris
              pour Noël 2025. Ce repère diffère du prix d’un colis et du coût par
              bénéficiaire. Les budgets, commandes, plafonds et montants de marchés
              sont exclus du calcul.
            </p>
            <p>
              L’Insee publie les effectifs par commune dans la géographie du
              1ᵉʳ janvier 2026. Nous utilisons directement la tranche « 65 ans ou plus »
              tous sexes confondus. Les deux fichiers couvrent 34 860 des 34 958 communes
              de l’annuaire. Les 98 communes de Mayotte, de Polynésie française et
              de Nouvelle-Calédonie restent sans valeur dans cette édition.
              Nous n’affichons aucun ratio si l’effectif manque, vaut zéro ou si le
              code et le nom de la commune ne correspondent plus.
            </p>
            <p>
              <a href="https://www.insee.fr/fr/statistiques/9005956">Insee, France hors Mayotte</a>
              {" · "}<a href="https://www.insee.fr/fr/statistiques/9006084?sommaire=9006414">Insee, complément pour Saint-Pierre-et-Miquelon</a>
              {" · "}<a href="/donnees/population-65-plus.csv" download>Télécharger les effectifs (CSV)</a>
              {" · "}<a href="/donnees/population-65-plus-source.json">Sources et contrôles</a>
            </p>
          </section>
          <section id="enquete-publique" className="panel method-section">
            <h2>Enquête sur pièces publiques</h2>
            <p>
              Chaque commune dispose d’un dossier par exercice. Le journal
              conserve l’organisme émetteur, l’adresse publique du document, son
              titre, son repère de lecture et les limites du constat. Une
              campagne repérée et un inventaire communal clos sont deux étapes
              distinctes.{" "}
              <a href="/enquetes">Consulter les enquêtes annuelles</a>
            </p>
            <h3>Actes et délibérations</h3>
            <p>
              Les objets de délibérations des fonds Mégalis Bretagne, GIP RECIA
              et Haute-Garonne ont été passés en revue selon des expressions
              liées aux paniers, colis et publics. Le fichier par émetteur et
              par année indique les intitulés parcourus et les correspondances à
              vérifier. Des emplois comme « panier de basket » peuvent aussi
              ressortir. Une délibération dont l’objet nomme les colis de Noël et
              les aînés atteste une préparation. La remise demande une autre pièce.{" "}
              <a href="/donnees/reproduire-enquete.zip">
                Télécharger le protocole, les résultats et les scripts
              </a>
            </p>
            <div className="table-scroll">
              <table className="method-table">
                <caption>
                  Intitulés rattachés à une commune de son millésime, tous
                  exercices étudiés
                </caption>
                <thead>
                  <tr>
                    <th>Fonds public</th>
                    <th>Communes distinctes</th>
                    <th>Intitulés parcourus</th>
                    <th>Correspondances avant vérification</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(fondsParEditeur).map(([nom, l]) => (
                    <tr key={nom}>
                      <th>
                        <Ref href={l.url}>{nom}</Ref>
                      </th>
                      <td>{num(l.communes.size)}</td>
                      <td>{num(l.titres)}</td>
                      <td>{num(l.indices)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              Le journal de l’édition contient {num(verifications.length)}{" "}
              constats localisés sur pièces. Les recherches et rapprochements
              sont assistés par IA. Les documents originaux et leurs pages
              permettent une relecture indépendante.{" "}
              <a href="/donnees/journal-verifications.json">
                Consulter les constats et les liens
              </a>
              .
            </p>
            <p>
              Sur {num(secondeLecture.pdf)} PDF supplémentaires de Mégalis dont
              le texte a été extrait,{" "}
              {num(secondeLecture.pdfAvecLectureIndividuelle)} ont fait l’objet
              d’une lecture individuelle. Le tri automatique a écarté{" "}
              {num(secondeLecture.statuts.hors_champ_automatique)} pièces et{" "}
              {num(secondeLecture.statuts.a_verifier)} restent à examiner.
              Chaque ligne du fichier de suivi donne le titre, le producteur, le
              lien et l’empreinte du document.{" "}
              <a href="/donnees/lecture-actes.json">
                Consulter les résultats par acte
              </a>
              .
            </p>
            <h3>Clôture et contrôle financier</h3>
            <p>
              La rédaction peut consigner une vérification, conclure sur un
              dispositif, clore un inventaire annuel ou le rouvrir sur pièce. La
              clôture d’un exercice terminé suppose des pièces publiques datées
              couvrant ensemble les services municipaux, l’action sociale, les
              organismes mandatés et tous les colis de Noël destinés aux
              aînés ou aux retraités. Le montant
              reste vide lorsqu’il est inconnu, y compris pour un exercice sans
              remise. Une moyenne annuelle exige une dépense constatée et des
              quantités sur le même périmètre.
            </p>
            <p>
              Les liens vers les sites municipaux proviennent de
              Service-Public.gouv.fr / DILA, fichier
              api-lannuaire-administration.json, traitement du 6 décembre 2026.
              Ils orientent vers les publications municipales actuelles.{" "}
              <a href="/donnees/source-sites-mairies.json">
                Source, adresse complète d’extraction et date
              </a>
            </p>
          </section>
          <section id="couverture" className="panel method-section">
            <span className="eyebrow">
              <CalendarDays size={15} /> HISTORIQUE
            </span>
            <h2>Couverture par exercice</h2>
            <p><a href="/couverture">Explorer la couverture par département et par année</a></p>
            <h3>Recherche par code postal</h3>
            <p>
              La recherche associe les codes postaux aux communes actuelles à partir de la{" "}
              <Ref href="https://www.data.gouv.fr/datasets/base-officielle-des-codes-postaux">base officielle des codes postaux de La Poste</Ref>,
              diffusée dans le <Ref href="https://github.com/datagouv/decoupage-administratif">découpage administratif d’Etalab</Ref>{" "}
              (version 6.1.0, millésime 2026, Licence Ouverte). Plusieurs communes peuvent partager un code.
              Dans le registre, saisissez « CP 01400 » pour privilégier le code postal lorsque le même numéro désigne aussi un code Insee.
            </p>
            <h3>Annuaire historique</h3>
            <p>
              Pour chaque exercice, l’annuaire reprend les communes de plein
              exercice au 1ᵉʳ janvier, avec le code et le nom de l’époque. Les
              fusions, créations et changements de code sont pris en compte
              d’une année à l’autre. Lorsqu’un mouvement intervient en cours
              d’année, l’enquête doit aussi vérifier la commune compétente à la
              date de remise. La recherche par région utilise les noms des
              régions actuelles.{" "}
              <Ref href="https://www.insee.fr/fr/information/7671867">
                Tables de passage de l’Insee
              </Ref>
            </p>
            <div className="table-scroll">
              <table className="method-table">
                <caption>
                  Nombre de communes selon les pièces retrouvées
                </caption>
                <thead>
                  <tr>
                    <th>Exercice</th>
                    <th>Communes au 1ᵉʳ janvier</th>
                    <th>Remise documentée</th>
                    <th>Autre campagne repérée</th>
                    <th>Marché seul</th>
                    <th>Sans campagne ni marché</th>
                    <th>Annuaire complet</th>
                  </tr>
                </thead>
                <tbody>
                  {anneesCOG.map((year) => {
                    const b = couverture(String(year)).bilan;
                    return (
                      <tr key={year}>
                        <th>
                          <a href={vueCommunes(year)}>{year}</a>
                        </th>
                        <td>
                          <Ref href={millesimes[String(year)].source}>
                            {num(b.communes)}
                          </Ref>
                        </td>
                        <td>{num(b.remise)}</td>
                        <td>{num(b.campagne)}</td>
                        <td>{num(b.marche)}</td>
                        <td>{num(b.inconnue)}</td>
                        <td>
                          <a
                            href={"/api/annuaire/" + year + "?format=csv"}
                            aria-label={
                              "Télécharger l’annuaire " + year + " en CSV"
                            }
                          >
                            CSV {year}
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p>
              Chaque commune figure dans une seule colonne par exercice. Une
              remise documentée exige une pièce attestant une distribution
              effective, y compris un pointage partiel. Une autre campagne
              repérée peut être annoncée, préparée ou commandée. Un marché seul
              renseigne un achat à l’année de sa notice ou de sa déclaration. La
              dernière colonne regroupe les communes sans campagne ou marché
              rattaché. Le journal des enquêtes précise séparément si un fonds a
              été parcouru ou si une absence a été établie sur un dispositif.
            </p>
            <h3>Comment établir l’exhaustivité des distributions ?</h3>
            <ol>
              <li>
                Pour chaque commune et chaque année, identifier la mairie, le
                CCAS ou le CIAS et les organismes mandatés. Rechercher leurs
                publications sur les colis de Noël et de fin d’année destinés
                aux personnes âgées ou retraitées.
              </li>
              <li>
                Rapprocher les délibérations, les marchés, les bons de commande,
                les pièces de dépense et les bilans de remise. Rattacher les
                pièces d’une même opération à un identifiant unique. Utiliser
                une ventilation territoriale publiée avant d’attribuer un volume
                à une commune.
              </li>
              <li>
                Pour clore le dossier, un bilan public ou plusieurs publications
                concordantes doivent couvrir ensemble l’année entière et tous
                les organismes et publics du périmètre. Une absence de
                distribution se consigne uniquement lorsqu’une pièce l’établit
                expressément. Un fonds sans résultat laisse le dossier ouvert.
              </li>
            </ol>
            <p>
              Les archives et l’historique de l’Insee sont rapprochés code par
              code. Par exemple, le rétablissement de Culey au 1ᵉʳ janvier 2014
              porte à 36 765 le nombre de communes pour cet exercice. Les
              sources et les écarts avec certaines brochures anciennes de la
              DGCL figurent dans le dossier de reproduction.{" "}
              <Ref href="https://www.insee.fr/fr/metadonnees/geographie/commune/55138-culey">
                Historique de Culey
              </Ref>
            </p>
            <p>
              <a href={annuaire}>
                Télécharger l’annuaire {dernierCOG}, une ligne par commune (CSV)
              </a>{" "}
              ·{" "}
              <a href="/donnees/reproduction-communes.zip">
                Reproduire les annuaires
              </a>
            </p>
            <h3>Informations disponibles sur les campagnes</h3>
            <p>
              {num(q)} fiches renseignent un nombre de paniers, {num(montant)}{" "}
              un montant global et {num(unites)} un montant unitaire unique. Les fiches
              avec des tarifs par format sont au nombre de {num(indicateurs.avecTarifs)}, pour {num(indicateurs.tarifs)} tarifs. Les
              années et communes documentées varient avec les publications
              disponibles.
            </p>
            <div className="table-scroll">
              <table className="method-table">
                <thead>
                  <tr>
                    <th>Année</th>
                    <th>Campagnes</th>
                    <th>Volume renseigné</th>
                    <th>Montant global</th>
                  </tr>
                </thead>
                <tbody>
                  {years.map((year) => {
                    const rows = campaigns.filter((r) => r.year === year);
                    return (
                      <tr key={year}>
                        <th>
                          <a href={"/?annee=" + year + "#registre"}>{year}</a>
                        </th>
                        <td>{rows.length}</td>
                        <td>{rows.filter((r) => r.q != null).length}</td>
                        <td>{rows.filter((r) => r.amount != null).length}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          <section id="donnees" className="panel method-section">
            <span className="eyebrow">
              <Database size={16} /> DONNÉES SOURCES
            </span>
            <h2>Données et révisions</h2>
            <p>
              Les archives de recherche peuvent inclure des documents examinés
              puis écartés. Les exports de campagnes et de marchés reprennent
              uniquement le catalogue des colis de Noël destinés aux aînés et aux
              retraités. Chaque fiche a un
              identifiant permanent, le territoire, la campagne ou le lot, les
              champs de mesure et les liens vers ses pièces. Les exports
              complets gardent les notes et les localisations dans les
              documents. Le bouton « Exporter » du registre télécharge les
              résultats de la recherche en cours. Dans un tableur, importer le
              code INSEE en texte conserve ses zéros initiaux.
            </p>
            <p>
              Le fichier des preuves rassemble les références publiques des campagnes,
              marchés, paiements et vérifications. Il distingue les dépenses constatées
              des autres montants et signale les corrections documentées.{" "}
              <a href="./donnees/preuves.json" download>Télécharger les preuves (JSON)</a>
              {" · "}<a href="https://github.com/retraites/colis-de-noel-des-aines/blob/main/PREUVES.md"
                rel="noreferrer">Lire le format et la méthode de recherche</a>
            </p>
            <div className="filelinks">
              {[
                ["campagnes.csv", "Campagnes · CSV"],
                ["campagnes.json", "Campagnes · JSON"],
                ["territoires.csv", "Nouvelles campagnes vérifiées · CSV"],
                ["territoires.json", "Nouvelles campagnes vérifiées · JSON"],
                ["tarifs.csv", "Tarifs par format et pièces justificatives · CSV"],
                ["marches.csv", "Marchés · CSV"],
                ["marches.json", "Marchés · JSON"],
                ["paiements.csv", "Paiements justifiés · CSV"],
                ["paiements.json", "Paiements justifiés · JSON"],
                ["population-65-plus.csv", "Population de 65 ans ou plus · CSV"],
                ["population-65-plus.json", "Population de 65 ans ou plus · JSON"],
                ["communes.json", "Annuaire 2026 · JSON"],
                ["controle-marches-2026.csv", "Suivi des marchés de 2026 · CSV"],
                ["journal-verifications.json", "Constats sourcés · JSON"],
                ["titres-examines.json", "Dépouillement par commune · JSON"],
                [
                  "reproduire-enquete.zip",
                  "Archive du dépouillement · 7 décembre 2026",
                ],
                ["couverture-communes.csv", "Couverture annuelle · CSV"],
                ["millesimes-communes.json", "Totaux et sources géographiques"],
                ["reproduction-communes.zip", "Reproduire les annuaires"],
                ["methode-marches.md", "Protocole des marchés"],
                ["reproduction-marches.zip", "Scripts d’extraction"],
                ["marches-manifeste.json", "Manifeste de contrôle"],
                ["dictionnaire.csv", "Dictionnaire des champs"],
              ].map(([file, label]) => (
                <a
                  className="btn light"
                  href={"/donnees/" + file}
                  download
                  key={file}
                >
                  <Download size={14} />
                  {label}
                </a>
              ))}
            </div>
            <p>
              Le collectif reçoit les contributions et les corrections en privé.
              Dot, l’assistant IA du collectif, examine les sources publiques.
              Après contrôle du document, de la date, de la fiscalité et des doublons,
              les données vérifiées peuvent être publiées automatiquement. Les
              données publiées portent les références des producteurs.{" "}
              <a href="/contribuer">Proposer une pièce ou une correction</a>.
            </p>
          </section>
        </div>
        <aside className="panel method-nav">
          <h3>Dans la méthode</h3>
          {sections.map(([key, label]) => (
            <a key={key} href={"#" + key}>
              {label}
            </a>
          ))}
        </aside>
      </div>
    </main>
  );
}
