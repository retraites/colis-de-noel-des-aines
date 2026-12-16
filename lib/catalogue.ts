import { estChiffree, isCommune } from "./catalogue-format";
import importedCampaigns from "../public/donnees/campagnes.json";
import edition from "../data/edition.json";
import marketIndex from "../data/index-marches.json";

export type Source = {
  url: string;
  title: string;
  publisher?: string | null;
  date?: string | null;
  locator?: string | null;
};
export type RecordBase = {
  id: string;
  city: string;
  code: string | null;
  dept?: string | null;
  region?: string | null;
  year: number;
  org: string;
  title: string;
  q: number | null;
  stage: string;
  amount: number | null;
  amountKind: string | null;
  tax: string | null;
  unit: number | string | null;
  note: string | null;
  sources: Source[];
};
export type Tarif = {
  format: string;
  nature: "prix" | "plafond" | "budget" | "devis" | "valeur" | "estime" | "participation";
  montant: number;
  maximum?: number;
  tax: "HT" | "TTC" | null;
  sourceIndex: number;
};
export type Campaign = RecordBase & {
  tarifs?: Tarif[];
  unit: number | null;
  family: string;
  approx?: boolean | null;
  unitKind?: string | null;
  unitTax?: string | null;
  eligibility?: string | null;
  signalUrl?: string;
  canalRecherche?: string;
  observations?: { label: string; value: string; sourceIndex?: number }[];
};
export type Market = RecordBase & {
  date: string | null;
  period: string | null;
  supplier: string | null;
  qMin?: number | null;
  qMax?: number | null;
  unitPrice?: number | null;
  unitPriceMin?: number | null;
  unitPriceMax?: number | null;
  unitTax?: string | null;
  scope?: string | null;
};
export type Commune = [string, string, string];
export const campaigns = importedCampaigns as unknown as Campaign[];
export const campaignsById = new Map(campaigns.map((c) => [c.id, c]));
export const marketCount = marketIndex as Record<string, number>;
export { edition };
export const years = Array.from(new Set(campaigns.map((c) => c.year))).sort(
  (a, b) => b - a,
);
export const campaignCodes = new Set(
  campaigns.filter((c) => isCommune(c.code)).map((c) => c.code as string),
);
export const financed = campaigns.filter(
  (c) => c.amount != null && c.amountKind === "depense" && c.tax === "TTC",
);
export const spend = financed.reduce(
  (total, row) => total + (row.amount ?? 0),
  0,
);
export const withAmounts = campaigns.filter(estChiffree);
export const range = years.length
  ? years[years.length - 1] + "–" + years[0]
  : "";
export * from "./catalogue-format";
