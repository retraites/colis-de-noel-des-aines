import {
  CalendarDays,
  Landmark,
  MapPin,
  Plus,
  Share2,
} from "lucide-react";
import {
  amountNames,
  contexteMarche,
  deptInfo,
  euros,
  fieldLabel,
  ficheLink,
  marketStages,
  montantTarif,
  naturesTarif,
  num,
  unitInfo,
} from "../lib/catalogue-format";
import type { Campaign, Market } from "../lib/catalogue";
import {
  pageCommune,
  vueCommunes,
  libellesEtat,
  etatCommune,
} from "../lib/couverture";
import { ActionsCommune } from "./alertes";
import { autonome } from "../lib/chemins.mjs";
import { liensDossier } from "../lib/liens-contribution.mjs";
import { habitants65, depenseParHabitant65 } from "../lib/population-seniors.mjs";
import { paiements, type PaiementDossier } from "../lib/paiements.mjs";
import {
  anneesDossier, archiveADeplier, chiffresInconnus, depenseConstatee, etatDistribution, missionDepense, noelEnCours,
  nombreColis, precisions,
  type BilanAnnuel,
} from "../lib/dossier-communal.mjs";
import { urlPublique } from "../lib/source-publique.mjs";
import { insecables } from "../lib/typographie.mjs";
import edition from "../data/edition.json";
type Props = {
  code: string;
  name: string;
  dept: string;
  rows: Campaign[];
  notices: Market[];
  total: number;
  annee: string;
  nomActuel?: string;
  collectivite: boolean;
  children?: React.ReactNode;
};
function unit(r: Campaign) {
  const u = unitInfo(r);
  return u ? u.label + " · " + euros(u.value) + (u.tax ? " " + u.tax : "") :
    r.tarifs?.map(t => t.format + " · " + naturesTarif[t.nature] + " " + montantTarif(t)).join(" / ");
}
function Justificatif({ paiement }: { paiement: PaiementDossier }) {
  return (
    <p className="fineprint">
      Total de la campagne payé par {paiement.payeur}{paiement.avecMarche ? ", tous lots confondus" : ""}.
      {paiement.fiche && paiement.taxe && <> {paiement.taxe}.</>}{" "}
      <a href={paiement.preuve} target="_blank" rel="noopener noreferrer">
        Justificatif de Noël {paiement.annee} (PDF, page {paiement.page})
      </a>
    </p>
  );
}
function resume(bilan: BilanAnnuel) {
  const c = bilan.campagnes[0];
  if (bilan.campagnes.length > 1) return bilan.campagnes.length + " campagnes distinctes";
  const p = bilan.paiements[0];
  if (p?.montant != null) return "Dépense constatée · " + euros(p.montant);
  if (c && depenseConstatee(c)) return "Dépense constatée · " + euros(c.amount!);
  if (!c) return "À documenter";
  return (nombreColis(c) || etatDistribution(c)) +
    (c.amount != null ? " · " + fieldLabel(c.amountKind, amountNames) + " " + euros(c.amount) : "");
}

// L’annonce citée donne souvent l’âge requis et les dates. Y mener, à la bonne page.
function AVerifier({ source, mairie }: { source?: { href: string | null; locator?: string | null }; mairie: boolean }) {
  const page = source?.locator?.match(/^Page (\d+)/)?.[1];
  if (!source && !mairie) return <>Conditions à préciser</>;
  return <>Conditions à vérifier
    {source && <> dans <a href={source.href!} rel="noreferrer">la source</a>{page && " (page " + page + ")"}</>}
    {source && mairie && " ou"}
    {mairie && <> auprès de <a href="#base">la mairie</a></>}
  </>;
}

function Campagne({ fiche: c, bilan, population, mairie }: {
  fiche: Campaign; bilan: BilanAnnuel; population: boolean; mairie: boolean;
}) {
  const paiement = bilan.paiements.find(p => p.fiche === c.id);
  const payeHorsFiche = bilan.paiements.some(p => p.montant != null);
  const depense = depenseConstatee(c), quantite = nombreColis(c);
  const remise = c.stage === "distribue" ? "oui" : undefined;
  const inconnus = chiffresInconnus(depense || payeHorsFiche, !!quantite);
  const ratio = population ? depenseParHabitant65(c) : null;
  const tarif = unit(c), details = precisions(c);
  const mission = autonome && missionDepense(c, bilan.paiements.length > 0);
  const sources = c.sources.map(s => ({ ...s, href:urlPublique(s.url) })).filter(s => s.href);
  return (
    <article className="dc-campagne" id={paiement?.ancre}>
      <h3>{c.title}</h3>
      <p className="dc-org">{c.org}</p>
      {!quantite && <p className="dc-etat" data-confirme={remise}>{etatDistribution(c)}</p>}
      {(depense || payeHorsFiche || quantite) && <dl className="dc-faits">
        {(depense || payeHorsFiche) && <div data-confirme={depense ? "oui" : undefined}>
          <dt>{depense ? "Dépense constatée" : "Dépense pour ces colis"}</dt>
          <dd>{depense ? euros(c.amount!) : "Voir le total annuel"}</dd>
          {depense && <dd className="dc-complement">{c.tax || paiement?.taxe || "Fiscalité non précisée"}</dd>}
        </div>}
        {quantite && <div data-confirme={remise}>
          <dt>{etatDistribution(c)}</dt>
          <dd>{quantite}</dd>
        </div>}
      </dl>}
      {ratio && <p className="dc-info">{ratio} par habitant de 65 ans ou plus · population 2023</p>}
      {!depense && c.amount != null && <p className="dc-prev">
        {fieldLabel(c.amountKind, amountNames)} · <strong>{euros(c.amount)}</strong> {c.tax || "· fiscalité non précisée"}
      </p>}
      {tarif && <p className="dc-info">{tarif}</p>}
      <p className="dc-public"><strong>Bénéficiaires</strong> {c.eligibility ? insecables(c.eligibility) : <AVerifier source={sources[0]} mairie={mairie} />}</p>
      {details && <p className="dc-public"><strong>Détails</strong> {insecables(details)}</p>}
      {paiement && <Justificatif paiement={paiement} />}
      {inconnus && <p className="dc-info">{inconnus}</p>}
      <div className="dc-liens">
        <a href={ficheLink(c)}>Voir la fiche</a>
        {mission ? (
          <a href={"/missions?statut=depense&fiche=" + encodeURIComponent(c.id)}>Rechercher la dépense</a>
        ) : !depense && !payeHorsFiche ? (
          <a href={"/contribuer?fiche=" + encodeURIComponent(c.id)}>Ajouter un justificatif</a>
        ) : null}
      </div>
      {sources.length > 0 ? <details className="dc-sources">
        <summary>{sources.length === 1 ? "Consulter la source" : "Consulter les " + sources.length + " sources"}</summary>
        <ul>{sources.map((s, i) => <li key={i}>
          <a href={s.href!} rel="noreferrer">{s.title || s.publisher || "Document public"}</a>
          {s.locator && <small>{s.locator}</small>}
        </li>)}</ul>
      </details> : <a className="dc-info" href={ficheLink(c) + "#sources"}>Sources de la campagne</a>}
    </article>
  );
}

function Bilan({ bilan, population, mairie = false }: { bilan: BilanAnnuel; population: boolean; mairie?: boolean }) {
  return <>
    {bilan.paiements.map(p => p.montant == null ? null : (
      <div className="dc-paiement" id={p.ancre} key={p.ancre}>
        <strong>Dépense constatée · {euros(p.montant)}</strong> · {p.taxe}
        {p.ratio && <p>{p.ratio} par habitant de 65 ans ou plus · population 2023</p>}
        <Justificatif paiement={p} />
      </div>
    ))}
    {bilan.campagnes.map(c => <Campagne key={c.id} fiche={c} bilan={bilan} population={population} mairie={mairie} />)}
    {!bilan.campagnes.length && bilan.paiements.length > 0 &&
      <p>La dépense est documentée. La remise des colis et les bénéficiaires restent à préciser.</p>}
  </>;
}

export function Territoire({
  code,
  name,
  dept,
  rows,
  notices,
  total,
  annee,
  nomActuel,
  collectivite,
  children,
}: Props) {
  const historique = !!nomActuel;
  const actuelle = historique && nomActuel === name;
  const enCours = noelEnCours(edition.date);
  const seniors = collectivite ? null : habitants65(code, name);
  const reglements = !collectivite && historique ? paiements.dossier(code, name, annee, rows) : [];
  const [principal, ...archives] = anneesDossier(rows, reglements, annee, actuelle, enCours);
  const aDocumenter = !principal || (!principal.campagnes.length && !principal.paiements.length);
  const depliee = archiveADeplier(principal, archives);
  const campagneUnique = principal?.campagnes.length === 1 ? principal.campagnes[0] : null;
  const invitation = principal && principal.annee >= enCours - 1 ? "Noël " + principal.annee + " · " + (
    campagneUnique && depenseConstatee(campagneUnique)
      ? "Dépense constatée pour les colis des aînés · " + euros(campagneUnique.amount!) + " " + (campagneUnique.tax || "· fiscalité non précisée") + ". Retrouvez le justificatif."
      : principal.paiements.length || principal.campagnes.some(depenseConstatee)
        ? "Consultez les dépenses documentées et leurs justificatifs pour les colis des aînés."
        : principal.campagnes.some(c => c.stage === "distribue")
          ? "La remise de colis aux aînés est attestée. Aidez-nous à retrouver le montant réellement dépensé."
          : "Avez-vous une source publique sur la distribution de colis aux aînés ?"
  ) : null;
  const cible = principal && nomActuel === name
    ? liensDossier(code, name, nomActuel, String(principal.annee), [])[0]?.href
    : undefined;
  const liens = liensDossier(code, name, nomActuel, annee, rows.length ? rows : notices);
  return (
    <main className="wrap sub-main" id="contenu">
      <div className="crumbs">
        <a href={vueCommunes(annee || "toutes")}>
          Annuaire{annee ? " " + annee : ""}
        </a>
        <span>/</span>
        <span>{name}</span>
      </div>
      <div className="sub-title">
        <span className="eyebrow rule">{collectivite ? "DOSSIER TERRITORIAL" : "DOSSIER COMMUNAL"}</span>
        <h1>
          {name}
          <em>.</em>
        </h1>
        <p>
          {deptInfo[dept]?.[0] || dept} · {deptInfo[dept]?.[1] || "France"} ·{" "}
          {/^([0-9]{5}|2[AB][0-9]{3})$/.test(code)
            ? "Code INSEE "
            : "Périmètre "}
          {code}
          {annee &&
            (collectivite ? " · Exercice " : " · Commune au 1ᵉʳ janvier ") +
              annee}
        </p>
        {!collectivite && (
          <p>
            {seniors == null
              ? "Effectif des 65 ans ou plus indisponible pour ce périmètre"
              : <><strong>{num(Math.round(seniors))}</strong> {Math.round(seniors) === 1 ? "habitant" : "habitants"} de 65 ans ou plus</>}
            {" · "}<a href="/methode#population-65-plus">Insee, recensement 2023</a>
          </p>
        )}
      </div>
      <div className="suivi-entete" style={{ flexWrap: "wrap", marginBottom: "1rem" }}>
        {!collectivite && historique && <ActionsCommune code={code} />}
        {autonome && <button type="button" className="btn light" aria-haspopup="dialog" aria-label="Partager ce dossier"
          data-diffuser={JSON.stringify({ code, annee, actuelle: !collectivite && !!nomActuel && nomActuel === name, titre: name, etiquette: collectivite ? "Dossier territorial" : "Dossier communal",
            texte: invitation || (rows.length || notices.length
              ? "Colis de Noël des aînés · " + [rows.length && num(rows.length) + (rows.length === 1 ? " campagne" : " campagnes"),
                notices.length && num(notices.length) + (notices.length === 1 ? " marché" : " marchés")].filter(Boolean).join(" et ") + (annee ? " en " + annee : "") + ". Consultez les sources."
              : "Aidez-nous à retrouver une source sur les colis de Noël des aînés" + (annee ? " en " + annee : "") + ".") })}>
          <Share2 size={16} aria-hidden="true" />Partager</button>}
      </div>
      <div className="two-col">
        <div>
          <section className="panel detailpanel dc-bilan">
            <h2><CalendarDays size={21} aria-hidden="true" />{principal ? "Noël " + principal.annee : "Colis de Noël"}</h2>
            {actuelle && !annee && !aDocumenter && principal.annee < enCours && <p className="dc-info">
              La dernière fiche date de {principal.annee}. Contactez la mairie pour savoir si l’opération a été reconduite en {enCours}.
            </p>}
            {aDocumenter ? (
              <div className="dc-manque">
                <h3>Distribution à documenter</h3>
                <p>Aucune fiche de campagne pour cette année. La commune a pu distribuer des colis sans publier de bilan.
                  {principal && principal.annee >= enCours && " Renseignez-vous auprès de la mairie."}</p>
                {cible && <a className="btn light" href={cible}>
                  <Plus size={16} aria-hidden="true" /> Proposer une source pour {principal.annee}
                </a>}
              </div>
            ) : <Bilan bilan={principal} population={seniors != null}
              mairie={!collectivite && historique && principal.annee >= enCours} />}
          </section>
          {archives.length > 0 && (
            <section className="panel detailpanel dc-archives">
              <h2>Autres années</h2>
              {archives.map((bilan,i) => (
                <details key={bilan.annee} className="dc-annee" open={i === depliee}>
                  <summary><strong>{bilan.annee}</strong> {resume(bilan)}</summary>
                  <Bilan bilan={bilan} population={seniors != null} />
                </details>
              ))}
            </section>
          )}
          {children}
          <section className="panel detailpanel">
            <span className="eyebrow">
              <Landmark size={15} /> COMMANDE PUBLIQUE
            </span>
            <h2>
              {annee
                ? "Marchés du territoire en " + annee
                : "Marchés du territoire"}
            </h2>
            {notices.length ? (
              <>
                <p className="dc-info">Un marché peut couvrir plusieurs lots ou années. Son montant ne suffit pas à établir la dépense de Noël.</p>
                <div className="town-years">
                  {notices.map((m) => (
                    <a href={ficheLink(m, true)} key={m.id}>
                      <b className="year-chip">{m.year}</b>
                      <div>
                        <strong>{m.title}</strong>
                        <small>
                          {fieldLabel(m.stage, marketStages)}
                          {m.amount != null
                            ? " · " + euros(m.amount) + " " + (m.tax || "fiscalité non précisée") + " · " + contexteMarche(m)
                            : ""}
                        </small>
                      </div>
                    </a>
                  ))}
                </div>
                {total > notices.length && (
                  <a
                    className="btn light"
                    href={
                      "/?vue=marches&q=" +
                      encodeURIComponent(code) +
                      (annee ? "&annee=" + annee : "") +
                      "#registre"
                    }
                  >
                    Voir les {num(total)} notices et lots
                  </a>
                )}
              </>
            ) : (
              <p className="muted">
                Aucune notice rattachée à ce territoire dans cette édition.
              </p>
            )}
          </section>
        </div>
        <aside>
          <section className="panel detailpanel side-info">
            <span className="eyebrow">
              <MapPin size={15} /> DOCUMENTATION
            </span>
            <h3>
              {reglements.length > 0 && !rows.length
                ? "Dépense documentée"
                : annee && !collectivite
                ? etatCommune(code, annee) === "inconnue"
                  ? "Campagne à documenter"
                  : libellesEtat[etatCommune(code, annee)]
                : rows.length
                  ? "Territoire documenté"
                  : notices.length
                    ? "Marchés identifiés"
                    : "Registre à compléter"}
            </h3>
            <p>
              {num(rows.length)} fiche{rows.length > 1 ? "s" : ""} de campagne
              <br />
              {num(total)} notice{total > 1 ? "s" : ""} ou lot
              {total > 1 ? "s" : ""} de marché
            </p>
            {!collectivite && <p><a className="txt-btn" href="#base">Voir les sources et les résultats</a></p>}
            {!collectivite && (
              <p>
                <a className="txt-btn" href="/seniors#demarches">Comment en bénéficier ?</a>
              </p>
            )}
            {annee && (
              <p>
                <a className="txt-btn" href="#enquete">
                  Voir la vérification sur pièces
                </a>
              </p>
            )}
            {!annee && !collectivite && (
              <p>
                <a
                  className="txt-btn"
                  href={"/enquetes?q=" + encodeURIComponent(code)}
                >
                  Consulter les enquêtes annuelles
                </a>
              </p>
            )}
            {annee && historique && (
              <p>
                <a className="txt-btn" href={pageCommune(code, "")}>
                  Consulter tous les exercices
                </a>
              </p>
            )}
            {liens.length === 1 ? (
              <a href={liens[0].href} className="btn green">
                <Plus size={16} /> Ajouter une source
              </a>
            ) : liens.length > 1 ? (
              <details>
                <summary>Ajouter une source</summary>
                <p>Choisissez la fiche à compléter.</p>
                <div className="other-list">
                  {liens.map(lien => <a key={lien.href} href={lien.href}>{lien.titre}</a>)}
                </div>
              </details>
            ) : collectivite ? (
              <a className="btn light" href={pageCommune(code, "")}>Voir les campagnes du territoire</a>
            ) : (
              <>
                <p>Indiquez la commune actuelle et précisez l’ancien nom dans la remarque.</p>
                <a className="btn green" href={"/contribuer" + (annee ? "?annee=" + annee : "")}>
                  <Plus size={16} /> Ajouter une source
                </a>
              </>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
