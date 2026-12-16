import index from "../data/couverture-communes.json";
import references from "../public/donnees/millesimes-communes.json";
import type { Commune } from "./catalogue";

export type Etat = "remise" | "campagne" | "marche" | "inconnue";
export type BilanAnnuel = Record<Etat | "communes", number>;
type Preuves = [campagnes: number, remises: number, marches: number];
type Millesime = { total: number; source: string };
export const millesimes = references as Record<string, Millesime>;
export const anneesCOG = Object.keys(millesimes)
  .map(Number)
  .sort((a, b) => b - a);
export const dernierCOG = anneesCOG[0];
export const couvertures = index as unknown as Record<
  string,
  { bilan: BilanAnnuel; codes: Record<string, Preuves> }
>;
export const libellesEtat: Record<Etat, string> = {
  remise: "Remise documentée",
  campagne: "Campagne repérée",
  marche: "Marché seul",
  inconnue: "À enquêter",
};
export function anneeValide(chaine: string) {
  return Object.hasOwn(millesimes, chaine);
}
export function vueCommunes(annee: number | string) {
  return "/?vue=communes&annee=" + encodeURIComponent(annee) + "#registre";
}
export function pageCommune(code: string, annee: string) {
  return (
    "/commune/" +
    encodeURIComponent(code) +
    (anneeValide(annee) ? "?annee=" + encodeURIComponent(annee) : "")
  );
}
export function couverture(annee: string) {
  return couvertures[anneeValide(annee) ? annee : "toutes"];
}
const vide: Preuves = [0, 0, 0];
export function preuvesCommune(code: string, annee: string): Preuves {
  return couverture(annee).codes[code] || vide;
}
export function etatCommune(code: string, annee: string): Etat {
  const [campagnes, remises, marches] = preuvesCommune(code, annee);
  if (remises) return "remise";
  if (campagnes) return "campagne";
  if (marches) return "marche";
  return "inconnue";
}
export const colonnesCommunes = [
  "exercice_des_pieces",
  "annee_du_referentiel",
  "code_insee",
  "commune",
  "departement_ou_collectivite",
  "statut_documentaire",
  "fiches_campagne",
  "dont_remises_documentees",
  "notices_ou_lots",
  "dossier",
];
export function ligneCommune(c: Commune, annee: string) {
  const [campagnes, remises, marches] = preuvesCommune(c[0], annee);
  return {
    exercice_des_pieces: annee || "tous",
    annee_du_referentiel: annee || String(dernierCOG),
    code_insee: c[0],
    commune: c[1],
    departement_ou_collectivite: c[2],
    statut_documentaire: libellesEtat[etatCommune(c[0], annee)],
    fiches_campagne: campagnes,
    dont_remises_documentees: remises,
    notices_ou_lots: marches,
    dossier: pageCommune(c[0], annee),
  };
}
