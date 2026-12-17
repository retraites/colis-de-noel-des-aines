import { Fragment } from "react";
import {
  CalendarDays,
  Coins,
  FileSearch,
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
  stages,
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
function quantity(r: Campaign) {
  return r.q == null
    ? "Non publié"
    : num(r.q) +
        (r.approx ? "*" : "") +
        " · " +
        fieldLabel(r.stage, stages).toLowerCase();
}
function amount(r: Campaign) {
  return r.amount == null
    ? "Non publié"
    : euros(r.amount) +
        " " +
        (r.tax || "") +
        " · " +
        fieldLabel(r.amountKind, amountNames);
}
function unit(r: Campaign) {
  const u = unitInfo(r);
  return u ? euros(u.value) + " " + u.tax + " · " + u.label :
    r.tarifs?.map(t => t.format + " · " + naturesTarif[t.nature] + " " + montantTarif(t)).join(" / ") || "Non publié";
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
  const seniors = collectivite ? null : habitants65(code, name);
  const reglements = !collectivite && historique ? paiements.dossier(code, name, annee, rows) : [];
  const horsFiche = reglements.filter((p): p is PaiementDossier & { montant: number } => p.montant != null);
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
        <span className="eyebrow rule">DOSSIER TERRITORIAL</span>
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
        {autonome && <button type="button" className="btn light" aria-haspopup="dialog"
          data-diffuser={JSON.stringify({ code, annee, titre: name, etiquette: collectivite ? "Dossier territorial" : "Dossier communal",
            texte: rows.length || notices.length
              ? "Colis de Noël des aînés · " + [rows.length && num(rows.length) + (rows.length === 1 ? " campagne" : " campagnes"),
                notices.length && num(notices.length) + (notices.length === 1 ? " marché" : " marchés")].filter(Boolean).join(" et ") + (annee ? " en " + annee : "") + ". Consultez les sources."
              : "Aidez-nous à retrouver une source sur les colis de Noël des aînés" + (annee ? " en " + annee : "") + "." })}>
          <Share2 size={16} aria-hidden="true" />Partager ce dossier</button>}
      </div>
      <div className="two-col">
        <div>
          {horsFiche.length > 0 && (
            <section className="panel detailpanel">
              <span className="eyebrow"><Coins size={16} /> PAIEMENTS</span>
              <h2>{horsFiche.length === 1 ? "Dépense pour les colis" : "Dépenses pour les colis"}</h2>
              <dl className="info-list">
                {horsFiche.map(p => (
                  <div key={p.annee} id={p.ancre}>
                    <dt>Noël {p.annee}</dt>
                    <dd>
                      <strong>{euros(p.montant)}</strong> · {p.taxe}
                      {p.ratio && <p>{p.ratio} par habitant de 65 ans ou plus · population 2023</p>}
                      <Justificatif paiement={p} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {children}
          <section className="panel detailpanel">
            <span className="eyebrow">
              <CalendarDays size={16} /> ARCHIVES
            </span>
            <h2>
              {annee ? "Campagnes de " + annee : "Les campagnes par année"}
            </h2>
            {rows.length ? (
              <div className="town-years">
                {rows.map((r) => {
                  const ratio = seniors == null ? null : depenseParHabitant65(r);
                  const paiement = reglements.find(p => p.fiche === r.id);
                  return (
                    <Fragment key={r.id}>
                      <a href={ficheLink(r)} id={paiement?.ancre}>
                        <b className="year-chip">{r.year}</b>
                        <div>
                          <strong>{r.title}</strong>
                          <small>
                            {quantity(r)}
                            {r.amount != null ? " · " + amount(r) : r.unit != null || r.tarifs?.length ? " · " + unit(r) : ""}
                          </small>
                          {ratio && <small>{ratio} par habitant de 65 ans ou plus · population 2023</small>}
                        </div>
                        <FileSearch size={16} />
                      </a>
                      {paiement && <Justificatif paiement={paiement} />}
                    </Fragment>
                  );
                })}
              </div>
            ) : reglements.length ? (
              <p>La dépense est documentée. Une pièce sur les bénéficiaires ou la remise des colis compléterait le dossier.</p>
            ) : (
              <div className="empty small-empty">
                <FileSearch size={26} />
                <h3>Campagnes à documenter</h3>
                <p>
                  Aucune fiche de campagne dans le registre pour cette sélection. Les observations et pistes disponibles figurent dans les sources du dossier.
                </p>
                {liens.length === 1 && (
                  <a className="btn light" href={liens[0].href}>
                    <Plus size={15} /> Proposer une première pièce
                  </a>
                )}
              </div>
            )}
          </section>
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
                <a className="txt-btn" href={"/seniors?q=" + encodeURIComponent(code) + "#recherche"}>
                  Paniers des aînés dans cette commune
                </a>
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
