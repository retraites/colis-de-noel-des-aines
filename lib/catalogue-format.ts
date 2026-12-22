import departments from "../data/departements.json";
import type { Campaign, Market, RecordBase, Tarif } from "./catalogue";
export const deptInfo = departments as unknown as Record<string, [string, string]>;
export const num = (v: number) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(v);
export const euros = (v: number) => num(v) + "\u202f€";
export const dateFr = (v: string | null | undefined) =>
  !v
    ? ""
    : /^\d{4}-\d{2}-\d{2}$/.test(v)
      ? new Intl.DateTimeFormat("fr-FR", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(v + "T12:00:00Z"))
      : v;
export { normaliserRecherche as norm } from "./recherche.mjs";
export const fieldLabel = (
  key: string | null | undefined,
  dict: Record<string, string>,
) => (key ? dict[key] || key : "Non précisé");
export const stages: Record<string, string> = {
  indice: "Remise à vérifier",
  distribue: "Remis",
  annonce: "Annoncés",
  achete: "Commandés",
  prepare: "Préparés",
  inconnu: "Volume non établi",
};
export const stageNames: Record<string, string> = {
  indice: "Indice public daté · remise à vérifier",
  distribue: "Distribution constatée",
  annonce: "Distribution annoncée",
  achete: "Commande documentée",
  prepare: "Préparation documentée",
  inconnu: "Campagne documentée",
};
export const amountNames: Record<string, string> = {
  devis: "Devis retenu",
  depense: "Dépense constatée",
  budget: "Budget annoncé",
  commande: "Montant de commande",
  valeur: "Valeur déclarée",
  inconnu: "Montant publié",
};
export const unitNames: Record<string, string> = {
  prix: "Prix unitaire publié",
  valeur: "Valeur unitaire déclarée",
  estime: "Coût unitaire estimé",
  inconnu: "Montant par colis",
};
export const naturesTarif: Record<Tarif["nature"], string> = {
  prix: "Prix", plafond: "Plafond", budget: "Budget", devis: "Devis",
  valeur: "Valeur", estime: "Estimation", participation: "Participation communale",
};
export function montantTarif(t: Tarif) {
  return (t.maximum == null ? "" : num(t.montant) + " à ") + euros(t.maximum ?? t.montant)
    + (t.tax ? " " + t.tax : "");
}
export const estChiffree = (r: Campaign) => r.amount != null || r.unit != null || !!r.tarifs?.length;
export const marketStages: Record<string, string> = {
  attribution: "Attribution",
  consultation: "Consultation",
  execution: "Exécution",
};
// La date de publication du marché ne détermine pas sa durée ni l’année du paiement.
export function contexteMarche(m: Market) {
  return [m.amountKind || "Montant publié", m.period].filter(Boolean).join(" · ");
}
export const familyNames: Record<string, string> = {
  festif: "Colis de Noël",
  "festif-solidaire": "Colis de Noël solidaires",
};
export const isCommune = (code: string | null | undefined) =>
  !!code && /^(\d{5}|2[AB]\d{3})$/.test(code);
export const townLink = (code: string) =>
  "/commune/" + encodeURIComponent(code);
export const ficheLink = (r: RecordBase, market = false) =>
  (market ? "/marche/" : "/fiche/") + encodeURIComponent(r.id);
export const where = (r: RecordBase) =>
  [r.dept ? deptInfo[r.dept]?.[0] || r.region : r.region, r.dept]
    .filter(Boolean)
    .join(" · ");
export const fullZone = (r: RecordBase) =>
  [r.city, where(r), r.region].filter(Boolean).join(" · ");
export function unitInfo(c: Campaign) {
  if (c.unit != null)
    return {
      value: c.unit,
      label: fieldLabel(c.unitKind, unitNames),
      tax: c.unitTax || "",
      derived: false,
    };
  return null;
}
export function celluleCSV(v: unknown) {
  let value =
    v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+@\-\t\r]/.test(value)) value = "'" + value;
  return '"' + value.replace(/"/g, '""') + '"';
}
export function csvDownload(
  name: string,
  records: Record<string, unknown>[],
  fields: string[],
) {
  const data = [
    fields.map(celluleCSV).join(";"),
    ...records.map((r) => fields.map((k) => celluleCSV(r[k])).join(";")),
  ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + data], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const campaignFields = [
  "id",
  "city",
  "code",
  "dept",
  "region",
  "year",
  "org",
  "title",
  "family",
  "q",
  "stage",
  "approx",
  "amount",
  "amountKind",
  "tax",
  "unit",
  "unitKind",
  "unitTax",
  "eligibility",
  "note",
  "observations",
  "sources",
  "tarifs",
];
export const marketFields = [
  "id",
  "city",
  "code",
  "dept",
  "region",
  "year",
  "org",
  "title",
  "date",
  "stage",
  "amount",
  "amountKind",
  "tax",
  "q",
  "qMin",
  "qMax",
  "unit",
  "unitPrice",
  "unitPriceMin",
  "unitPriceMax",
  "unitTax",
  "period",
  "supplier",
  "scope",
  "note",
  "sources",
];


function bornes(min: number | null | undefined, max: number | null | undefined, format: (n: number) => string) {
  return min != null && max != null ? format(min) + " à " + format(max)
    : min != null ? "Au moins " + format(min)
    : max != null ? "Au plus " + format(max) : null;
}
export function quantiteMarche(m: Market) {
  return m.q != null ? num(m.q) : bornes(m.qMin, m.qMax, num);
}
export function prixUnitaireMarche(m: Market) {
  return m.unitPrice != null ? euros(m.unitPrice) : bornes(m.unitPriceMin, m.unitPriceMax, euros);
}
