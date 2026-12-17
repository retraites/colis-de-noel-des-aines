import type { Campaign } from "./catalogue";
import type { PaiementDossier } from "./paiements.mts";

export const noelPrioritaire = 2025;

type Montant = Pick<Campaign, "amount" | "amountKind">;
type Campagne = Montant & Pick<Campaign, "year" | "stage">;

// Le stade de distribution, la présence d'un marché et le régime de TVA
// ne suffisent jamais à qualifier le montant effectivement dépensé.
export function depenseConstatee(c: Montant) {
  return c.amountKind === "depense" && c.amount != null && Number.isFinite(c.amount) && c.amount >= 0;
}

export function missionDepense(c: Campagne, paiement = false) {
  return c.year === noelPrioritaire && c.stage === "distribue" && !paiement && !depenseConstatee(c);
}

export function etatDistribution(c: Pick<Campaign, "stage" | "title">) {
  switch (c.stage) {
    case "distribue": return /remise partielle/i.test(c.title) ? "Remise partielle attestée" : "Remise attestée";
    case "annonce": return "Remise annoncée";
    case "prepare": return "Préparation attestée";
    case "achete": return "Commande attestée";
    case "indice": return "Indice à vérifier";
    default: return "Remise à établir";
  }
}

export function nombreColis(c: Pick<Campaign, "stage" | "q" | "approx">) {
  if (c.q == null || !Number.isSafeInteger(c.q) || c.q <= 0) return "Quantité inconnue";
  const stade = c.stage === "distribue" ? " remis" : c.stage === "annonce" ? " annoncé" :
    c.stage === "prepare" ? " préparé" : c.stage === "achete" ? " commandé" : "";
  const accord = c.q > 1 && stade && c.stage !== "distribue" ? "s" : "";
  return (c.approx ? "Environ " : "") + c.q.toLocaleString("fr-FR") + " colis" + stade + accord;
}

export type BilanAnnuel = {
  annee: number;
  campagnes: Campaign[];
  paiements: PaiementDossier[];
};

// Même année ne veut pas dire même périmètre. Les colis à domicile et en
// établissement, entre autres, restent séparés. Aucune somme n'est calculée.
export function anneesDossier(campagnes: readonly Campaign[], paiements: readonly PaiementDossier[],
  selection: string, communeActuelle: boolean) {
  const annees = new Map<number, BilanAnnuel>();
  function annee(n: number) {
    if (!annees.has(n)) annees.set(n, { annee:n, campagnes:[], paiements:[] });
    return annees.get(n)!;
  }
  if (selection || communeActuelle) annee(Number(selection) || noelPrioritaire);
  for (const c of campagnes) if (!selection || String(c.year) === selection) annee(c.year).campagnes.push(c);
  for (const p of paiements) if (!selection || String(p.annee) === selection) annee(p.annee).paiements.push(p);
  return [...annees.values()].sort((a,b) => Number(b.annee === noelPrioritaire) -
    Number(a.annee === noelPrioritaire) || b.annee - a.annee);
}
