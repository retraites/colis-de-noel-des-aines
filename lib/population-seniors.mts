import effectifs from "../public/donnees/population-65-plus.json" with { type: "json" };
import communes from "../public/donnees/communes.json" with { type: "json" };
import type { Campaign } from "./catalogue";

const population: Record<string, number> = effectifs;
const noms = new Map(communes.map(([code, nom]) => [code, nom] as const));
const monnaie = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });

// Un même code peut avoir été conservé par une commune nouvelle.
export function habitants65(code: string | null, nom: string): number | null {
  if (!code || noms.get(code) !== nom) return null;
  const n = population[code];
  return Number.isFinite(n) && n >= 0 ? n : null;
}

type Depense = Pick<Campaign, "code" | "city" | "year" | "amount" | "amountKind">;
export function depenseParHabitant65(c: Depense): string | null {
  if (c.amountKind !== "depense" || c.amount == null || !Number.isFinite(c.amount)
      || c.amount < 0 || c.year < 2023) return null;
  const n = habitants65(c.code, c.city);
  if (n == null || n <= 0) return null;
  return monnaie.format(c.amount / n);
}
