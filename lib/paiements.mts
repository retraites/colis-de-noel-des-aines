import donnees from "../public/donnees/paiements.json" with { type: "json" };
import communes from "../public/donnees/communes.json" with { type: "json" };
import millesimes from "../public/donnees/millesimes-communes.json" with { type: "json" };
import variations from "../public/donnees/variations-communes.json" with { type: "json" };
import { depenseParHabitant65 } from "./population-seniors.mts";
import { urlPublique } from "./source-publique.mts";
import type { Campaign, Market } from "./catalogue";

type Paiement = {
  code: string; annee: number; centimes: number; taxe: "HT" | "TTC" | null;
  source: string; page: number; marches: string[]; payeur: "commune" | "ccas";
};
type Campagne = Pick<Campaign, "id" | "code" | "city" | "year" | "amount" | "amountKind" | "tax">;
type Marche = Pick<Market, "id" | "code" | "city">;

// Un code peut être repris après une fusion. Ne pas rattacher la dépense de
// l'ancienne commune à la commune nouvelle, même dans la vue toutes années.
function memeCommune(p: Paiement, nom: string) {
  if (!Object.hasOwn(millesimes, p.annee)) return false;
  for (const [annee, variation] of Object.entries(variations)) {
    if (Number(annee) < p.annee) continue;
    if (variation.supprimer.some(code => code === p.code) ||
        variation.inscrire.some(([code, ville]) => code === p.code && ville !== nom)) return false;
  }
  return true;
}

const ancre = (p: Paiement) => "paiement-" + p.annee;

export function indexerPaiements(lignes: readonly Paiement[]) {
  const cibles = new Set(lignes.map(p => p.code));
  const noms = new Map<string, string>();
  if (cibles.size) for (const [code, nom] of communes) {
    if (cibles.has(code)) noms.set(code, nom);
  }
  const parCommune = new Map<string, Paiement[]>();
  for (const p of lignes) {
    const nom = noms.get(p.code);
    if (!nom || !memeCommune(p, nom)) continue;
    if (!Array.isArray(p.marches) || !Number.isSafeInteger(p.centimes) || p.centimes <= 0 ||
        !Number.isSafeInteger(p.page) || p.page < 1 ||
        !["commune", "ccas"].includes(p.payeur) || !["HT", "TTC", null].includes(p.taxe) ||
        !urlPublique(p.source) || /[?#]/.test(p.source)) {
      throw Error("Montant ou pièce de paiement invalide.");
    }
    const liste = parCommune.get(p.code) ?? [];
    if (liste.some(x => x.annee === p.annee)) throw Error("Plusieurs paiements pour la même campagne.");
    liste.push(p);
    parCommune.set(p.code, liste);
  }
  for (const liste of parCommune.values()) liste.sort((a, b) => b.annee - a.annee);
  function selection(code: string | null, ville: string) {
    return code && noms.get(code) === ville ? parCommune.get(code) ?? [] : [];
  }
  function dossier(code: string, ville: string, annee: string, campagnes: readonly Campagne[]) {
    return selection(code, ville).filter(p => !annee || String(p.annee) === annee).flatMap(p => {
      const candidates = campagnes.filter(c => c.code === code && c.city === ville && c.year === p.annee);
      const avecMarche = p.marches.length > 0;
      if (!avecMarche && !candidates.length) return [];
      const fiche = candidates.find(c => c.amountKind === "depense" && c.amount != null &&
        Math.round(c.amount * 100) === p.centimes);
      const montant = p.centimes / 100;
      return [{
        annee: p.annee, ancre: ancre(p), page: p.page, preuve: p.source + "#page=" + p.page,
        avecMarche, payeur: p.payeur === "ccas" ? "le CCAS" : "la commune",
        // La ligne d'archives porte déjà le montant, sa fiscalité et son ratio.
        fiche: fiche?.id, taxe: fiche?.tax ? undefined : p.taxe ?? "Fiscalité non précisée",
        montant: fiche ? null : montant,
        ratio: fiche ? null : depenseParHabitant65({
          code, city: ville, year: p.annee, amount: montant, amountKind: "depense",
        }),
      }];
    });
  }
  function marche(m: Marche) {
    // Une attribution pluriannuelle peut renvoyer à plusieurs campagnes.
    // L'année est celle des colis et aucun montant n'est attribué au lot.
    return selection(m.code, m.city).filter(p => p.marches.includes(m.id)).map(p => ({
      annee: p.annee, lien: "/commune/" + p.code + "?annee=" + p.annee + "#" + ancre(p),
    }));
  }
  return { dossier, marche };
}

export const paiements = indexerPaiements(donnees as Paiement[]);
export type PaiementDossier = ReturnType<typeof paiements.dossier>[number];
