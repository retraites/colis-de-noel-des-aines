import type { Source } from "./catalogue";

export type Action =
  | "examen"
  | "absence_partielle"
  | "inventaire"
  | "absence"
  | "reouverture";
export const actions: Record<Action, string> = {
  examen: "Pièce examinée",
  absence_partielle: "Absence établie sur un dispositif",
  inventaire: "Inventaire annuel complet",
  absence: "Aucune distribution sur l’exercice",
  reouverture: "Dossier rouvert",
};
export type PieceEnquete = {
  organisme: string;
  titre: string;
  url: string;
  repere: string;
  datePiece: string;
};
export function piecesAssociees(decision?: {
  pieces_liees?: string | null;
}): PieceEnquete[] {
  return JSON.parse(decision?.pieces_liees || "[]") as PieceEnquete[];
}
export type DecisionEnquete = {
  id: string;
  code: string;
  annee: number;
  version: number;
  action: Action;
  date_piece: string;
  organisme: string;
  titre: string;
  url: string;
  repere: string;
  conclusion: string;
  pieces_liees: string;
  perimetre_complet: number;
  colis: number | null;
  centimes: number | null;
  fiscalite: string | null;
  comparable: number;
  cree: number;
};
export type Verification = {
  code: string;
  year: number;
  org: string;
  conclusion: string;
  source: Source;
  absencePartielle?: boolean;
  perimetre?: string;
};
export type Balayage = {
  code: string;
  year: number;
  siret: string;
  examines: number;
  candidats: number;
  sourceKey: string;
};
export type EtatEnquete =
  | "a_ouvrir"
  | "en_cours"
  | "inventaire"
  | "absence"
  | "reexaminer";
export const etatsEnquete: Record<EtatEnquete, string> = {
  a_ouvrir: "À ouvrir",
  en_cours: "En cours",
  inventaire: "Clos · distributions recensées",
  absence: "Clos · aucune distribution",
  reexaminer: "À réexaminer",
};
export const cloture = (action: string) =>
  action === "inventaire" || action === "absence";
export function etatEnquete(
  derniere: DecisionEnquete | undefined,
  travail: boolean,
  remise: boolean,
): EtatEnquete {
  if (derniere?.action === "absence") return remise ? "reexaminer" : "absence";
  if (derniere?.action === "inventaire") return "inventaire";
  return derniere || travail ? "en_cours" : "a_ouvrir";
}
export function jourParis() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export function dateISO(d: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    !Number.isNaN(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  );
}
export function urlDocument(chaine: string) {
  try {
    const u = new URL(chaine);
    return (
      ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !!u.hostname
    );
  } catch {
    return false;
  }
}
