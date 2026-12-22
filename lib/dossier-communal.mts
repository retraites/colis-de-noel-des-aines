import type { Campaign } from "./catalogue";
import type { PaiementDossier } from "./paiements.mts";

// Noël dont le collectif recherche les dépenses, sans lien avec celui que les pages mettent en avant.
export const noelPrioritaire = 2025;

// La veille des actes retient la même limite. Avant septembre, il s'agit encore du Noël précédent.
export function noelEnCours(date: string) {
  const [annee, mois] = date.split("-").map(Number);
  return mois > 8 ? annee : annee - 1;
}

// Le dernier Noël documenté passe en tête s'il est en cours ou vient de s'achever.
// Plus ancien, il ne renseigne plus les habitants et la lacune du Noël en cours prend sa place.
export function noelEnTete(annees: readonly number[], enCours: number) {
  const dernier = Math.max(...annees);
  return dernier >= enCours - 1 ? dernier : enCours;
}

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
  if (c.q == null || !Number.isSafeInteger(c.q) || c.q <= 0) return null;
  const stade = c.stage === "distribue" ? " remis" : c.stage === "annonce" ? " annoncé" :
    c.stage === "prepare" ? " préparé" : c.stage === "achete" ? " commandé" : "";
  const accord = c.q > 1 && stade && c.stage !== "distribue" ? "s" : "";
  return (c.approx ? "Environ " : "") + c.q.toLocaleString("fr-FR") + " colis" + stade + accord;
}

// Ce que le collectif cherche encore tient en une ligne, après ce qui sert aux habitants.
export function chiffresInconnus(depense: boolean, quantite: boolean) {
  if (!depense && !quantite) return "Dépense et nombre de colis inconnus";
  return !depense ? "Dépense inconnue" : !quantite ? "Nombre de colis inconnu" : null;
}

// Ces phrases types de la collecte ne font que répéter l’état, déjà affiché en toutes lettres.
const phrasesTypes = new Set([
  "La distribution de Noël est annoncée. Cette pièce ne confirme pas la remise des colis.",
  "La pièce citée atteste la remise de colis de Noël aux aînés.",
  "Une source publique datée mentionne les colis de Noël des aînés. La remise et la dépense restent à vérifier.",
]);
// Dates, lieu de retrait, inscription ou contenu du colis, propres à cette campagne.
export function precisions(c: Pick<Campaign, "note">) {
  return c.note && !phrasesTypes.has(c.note) ? c.note : null;
}

export type BilanAnnuel = {
  annee: number;
  campagnes: Campaign[];
  paiements: PaiementDossier[];
};

// Même année ne veut pas dire même périmètre. Les colis à domicile et en
// établissement, entre autres, restent séparés. Aucune somme n'est calculée.
export function anneesDossier(campagnes: readonly Campaign[], paiements: readonly PaiementDossier[],
  selection: string, communeActuelle: boolean, enCours: number) {
  const annees = new Map<number, BilanAnnuel>();
  function annee(n: number) {
    if (!annees.has(n)) annees.set(n, { annee:n, campagnes:[], paiements:[] });
    return annees.get(n)!;
  }
  if (selection || communeActuelle) annee(Number(selection) ||
    noelEnTete([...campagnes.map(c => c.year), ...paiements.map(p => p.annee)], enCours));
  for (const c of campagnes) if (!selection || String(c.year) === selection) annee(c.year).campagnes.push(c);
  for (const p of paiements) if (!selection || String(p.annee) === selection) annee(p.annee).paiements.push(p);
  return [...annees.values()].sort((a,b) => b.annee - a.annee);
}

// Rang de l'année à déplier sous le Noël en tête. À défaut de fiche, la plus récente.
// À défaut de bénéficiaires, la plus récente qui dit à qui les colis étaient destinés.
export function archiveADeplier(principal: BilanAnnuel | undefined, archives: readonly BilanAnnuel[]) {
  if (!principal?.campagnes.length && !principal?.paiements.length) return 0;
  const precise = (b: BilanAnnuel) => b.campagnes.some(c => c.eligibility);
  return precise(principal) ? -1 : archives.findIndex(precise);
}
