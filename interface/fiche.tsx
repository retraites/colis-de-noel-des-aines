import {
  Archive,
  BookOpen,
  CalendarDays,
  Coins,
  ExternalLink,
  FileSearch,
  FileText,
  Landmark,
  Link as LinkIcon,
  MapPin,
  Plus,
  ShoppingBasket,
  Share2,
} from "lucide-react";
import {
  amountNames,
  dateFr,
  euros,
  familyNames,
  fieldLabel,
  ficheLink,
  isCommune,
  marketStages,
  montantTarif,
  naturesTarif,
  num,
  quantiteMarche,
  prixUnitaireMarche,
  stageNames,
  stages,
  townLink,
  unitInfo,
  where,
} from "../lib/catalogue-format";
import type { Campaign, Market, RecordBase } from "../lib/catalogue";
import { donneesPartage, volumePartage } from "../lib/partage.mjs";
import { Partage } from "./partage";
import { autonome } from "../lib/chemins.mjs";
import { ActionsCommune } from "./alertes";
import { panierSenior } from "../lib/seniors.mjs";
import { depenseParHabitant65, habitants65 } from "../lib/population-seniors.mjs";
import { paiements } from "../lib/paiements.mjs";
function fact(value: string, label: string, detail: string) {
  return (
    <div className="fact" key={label}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}
export function Fiche({
  r,
  type,
  other,
  contracts,
}: {
  r: Campaign | Market;
  type: "fiche" | "marche";
  other: Campaign[];
  contracts: number;
}) {
  const market = type === "marche",
    m = r as Market,
    c = r as Campaign;
  const statut = fieldLabel(r.stage, market ? marketStages : stageNames),
    detail = fieldLabel(r.stage, stages),
    unit = !market ? unitInfo(c) : null;
  const href = r.code ? townLink(r.code) : null;
  const ratio = market ? null : depenseParHabitant65(c);
  const reglements = market ? paiements.marche(m) : [];
  const partage = { record: donneesPartage(r), statut, market };
  const volume = market ? null : volumePartage(partage.record, num);
  return (
    <main className="wrap sub-main" id="contenu">
      <div className="crumbs">
        <a href={market ? "/?vue=marches#registre" : "/#registre"}>Registre</a>
        <span>/</span>
        <span>{market ? "Marché public" : "Fiche de campagne"}</span>
      </div>
      <div className="dossier-head">
        <div className="sub-title">
          <span className="eyebrow rule">
            {market
              ? "MARCHÉ PUBLIC"
              : (familyNames[c.family] || "Campagne").toLocaleUpperCase("fr")}
          </span>
          <h1>
            {r.city || r.org} <em>{r.year}</em>
          </h1>
          <p className="record-title">{r.title}</p>
        </div>
        {autonome ? <button className="btn light" type="button" aria-haspopup="dialog"
          data-diffuser={JSON.stringify({
            id: r.id, titre: (r.city || r.org) + " · " + r.year,
            etiquette: market ? "Marché public" : "Noël des aînés",
            texte: [statut, volume?.texte, r.amount != null && r.amountKind
              ? fieldLabel(r.amountKind, amountNames) + (market && m.period ? " · " + m.period : "") + " · " + euros(r.amount) + " " + (r.tax || "fiscalité non précisée")
              : null].filter(Boolean).join(" · "),
          })}><Share2 size={16} aria-hidden="true" />Partager</button> : <Partage {...partage} />}
      </div>
      <div className="chips">
        <span>
          <MapPin size={14} />
          {where(r) || "Territoire non précisé"}
        </span>
        <span>
          <FileText size={14} />
          {statut}
        </span>
      </div>
      {r.code && isCommune(r.code) && <ActionsCommune code={r.code} />}
      <div className="two-col detail-layout">
        <div>
          <section className="panel detailpanel">
            <h2>Les chiffres de {r.year}</h2>
            <div className="facts">
              {market ? (
                <>
                  {fact(
                    r.amount == null ? "À documenter" : euros(r.amount),
                    r.amountKind || "Montant publié",
                    r.amount == null
                      ? "À documenter"
                      : r.tax || "Fiscalité non précisée",
                  )}
                  {fact(
                    quantiteMarche(m) ?? "À documenter",
                    "Quantité du marché",
                    quantiteMarche(m) != null
                      ? String(m.unit || "Quantité décrite dans la notice")
                      : "Volume à documenter",
                  )}
                </>
              ) : (
                <>
                  {fact(
                    volume?.valeur ?? "À documenter",
                    "Nombre de paniers",
                    volume ? detail + volume.precision : "Volume à documenter",
                  )}
                  {fact(
                    r.amount == null ? "À documenter" : euros(r.amount),
                    r.amount == null
                      ? "Montant total"
                      : fieldLabel(r.amountKind, amountNames),
                    r.amount == null
                      ? "Total à documenter"
                      : r.tax || "Fiscalité non précisée",
                  )}
                  {c.tarifs?.length && !unit ? fact(
                    c.tarifs.length === 1 ? montantTarif(c.tarifs[0]) : c.tarifs.length + " formats",
                    c.tarifs.length === 1 ? naturesTarif[c.tarifs[0].nature] : "Tarifs par format",
                    "Détail ci-dessous",
                  ) : fact(
                    unit ? euros(unit.value) : "À documenter",
                    unit?.label || "Prix par panier",
                    unit
                      ? unit.tax || "Fiscalité non précisée"
                      : "Prix à documenter",
                  )}
                </>
              )}
            </div>
            {reglements.length > 0 && (
              <div className="readnote">
                <h3><Coins size={16} /> Dépense pour les colis</h3>
                <p>Le dossier communal indique une seule fois le total payé pour chaque campagne, tous lots confondus.</p>
                {reglements.map(p => (
                  <p key={p.annee}><a href={p.lien}>Voir le paiement et le justificatif de Noël {p.annee}</a></p>
                ))}
              </div>
            )}
            {ratio && (
              <p>
                La dépense de cette campagne représente <strong>{ratio} par habitant de 65 ans ou plus</strong>.
                {" "}Le calcul inclut les {num(Math.round(habitants65(r.code, r.city)!))} habitants de cette tranche
                d’âge recensés en 2023, y compris ceux qui n’ont pas reçu de colis.
                {" "}<a href="/methode#population-65-plus">Source Insee et méthode de calcul</a>
              </p>
            )}
            {!market && !!c.tarifs?.length && (
              <div className="fiche-tarifs">
                <h3>Montants par format</h3>
                <dl className="info-list">
                  {c.tarifs.map((t, i) => <div key={i}>
                    <dt>{t.format}</dt>
                    <dd><b>{montantTarif(t)}</b> · {naturesTarif[t.nature]}
                      {!t.tax && " · fiscalité non précisée"} · <a href={"#piece-" + t.sourceIndex}>Pièce {t.sourceIndex + 1}</a>
                    </dd>
                  </div>)}
                </dl>
              </div>
            )}
            <dl className="info-list">
              <div>
                <dt>{market ? "Acheteur" : "Organisme"}</dt>
                <dd>{r.org}</dd>
              </div>
              {market ? (
                <>
                  <div>
                    <dt>Notification ou publication</dt>
                    <dd>{dateFr(m.date) || "Non précisée"}</dd>
                  </div>
                  <div>
                    <dt>Durée / période</dt>
                    <dd>{m.period || "Non précisée"}</dd>
                  </div>
                  <div>
                    <dt>Titulaire</dt>
                    <dd>{m.supplier || "Non renseigné"}</dd>
                  </div>
                  {(m.unitPrice != null ||
                    m.unitPriceMin != null ||
                    m.unitPriceMax != null) && (
                    <div>
                      <dt>Montant par unité du marché</dt>
                      <dd>
                        {prixUnitaireMarche(m)}{" "}
                        {m.unitTax || " · fiscalité non précisée"}
                      </dd>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <dt>Bénéficiaires</dt>
                    <dd>
                      {c.eligibility || "Conditions à documenter."}
                      {c.code && isCommune(c.code) && panierSenior(c) && (
                        <p><a href={"/seniors?q=" + encodeURIComponent(c.code) + "#recherche"}>
                          Paniers des aînés et démarches
                        </a></p>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Territoire</dt>
                    <dd>
                      {href ? <a href={href}>{r.city}</a> : r.city}
                      {r.code && " · " + r.code}
                    </dd>
                  </div>
                </>
              )}
            </dl>
            {r.note && (
              <div className="readnote">
                <h3>
                  <BookOpen size={16} /> Lecture de la pièce
                </h3>
                <p>{r.note}</p>
              </div>
            )}
            {c.observations?.map((o) => (
              <div className="reading" key={o.label}>
                <b>{o.label}</b>
                <p>{o.value}</p>
                {o.sourceIndex != null && (
                  <a href={"#piece-" + o.sourceIndex}>
                    Voir la pièce {o.sourceIndex + 1}
                  </a>
                )}
              </div>
            ))}
          </section>
          <section className="panel detailpanel" id="sources">
            <span className="eyebrow">
              <FileSearch size={16} /> JUSTIFICATIFS
            </span>
            <h2>Remonter aux sources</h2>
            <ol className="sources">
              {r.sources.map((s, i) => (
                <li key={i} id={"piece-" + i}>
                  <span className="fileico">
                    <FileText size={19} />
                  </span>
                  <div>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {s.title} <ExternalLink size={14} />
                    </a>
                    <p>
                      {[s.publisher, dateFr(s.date)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {s.locator && <small>{s.locator}</small>}
                  </div>
                </li>
              ))}
            </ol>
            {c.signalUrl && (
              <p className="secondarysource">
                Signalement de départ dans la presse locale.{" "}
                <a target="_blank" rel="noopener noreferrer" href={c.signalUrl}>
                  Le Populaire du Centre
                </a>
              </p>
            )}
          </section>
        </div>
        <aside>
          {href && (
            <section className="panel detailpanel side-info">
              <span className="eyebrow">
                <CalendarDays size={15} /> SUIVI DANS LE TEMPS
              </span>
              <h2>{r.city}</h2>
              <p>
                {other.length} campagne{other.length > 1 ? "s" : ""} et{" "}
                {num(contracts)} notice{contracts > 1 ? "s" : ""} ou lot
                {contracts > 1 ? "s" : ""} de marché dans le registre pour ce
                territoire.
              </p>
              <a className="btn green" href={href}>
                Voir l’historique
              </a>
              {other.length > 1 && (
                <div className="other-list">
                  {other
                    .filter((x) => x.id !== r.id)
                    .slice(0, 3)
                    .map((x) => (
                      <a href={ficheLink(x)} key={x.id}>
                        <b>{x.year}</b>
                        <span>{x.title}</span>
                      </a>
                    ))}
                </div>
              )}
            </section>
          )}
          <section className="panel detailpanel side-info">
            <span className="eyebrow">
              <Plus size={16} /> ENRICHIR LA FICHE
            </span>
            <h3>Une pièce complémentaire&nbsp;?</h3>
            <p>
              Proposez une facture, un bilan ou une délibération qui précise les
              chiffres.
            </p>
            <a
              className="txt-btn"
              href={
                "/contribuer?fiche=" +
                encodeURIComponent(r.id) +
                "&commune=" +
                encodeURIComponent(r.city) +
                "&annee=" +
                r.year
              }
            >
              Soumettre une source
            </a>
          </section>
        </aside>
      </div>
    </main>
  );
}
