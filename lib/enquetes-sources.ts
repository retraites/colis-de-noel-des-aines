import actesAExaminer from "../data/actes-a-lire.json";
import observations from "../public/donnees/journal-verifications.json";
import depouillement from "../public/donnees/titres-examines.json";
import type { Source } from "./catalogue";
import type { Balayage, Verification } from "./enquete";

export const verifications = observations as unknown as Verification[];
export const fonds = depouillement.sources as Record<string, Source>;
export const balayages = depouillement.lignes as unknown as Balayage[];
function classer<T extends { code: string; year: number }>(elements: T[]) {
  const parAnnee = new Map<number, Map<string, T[]>>();
  for (const entry of elements) {
    let annee = parAnnee.get(entry.year);
    if (!annee) {
      annee = new Map();
      parAnnee.set(entry.year, annee);
    }
    const lignes = annee.get(entry.code);
    if (lignes) lignes.push(entry);
    else annee.set(entry.code, [entry]);
  }
  return parAnnee;
}
const indexActesAExaminer = classer(actesAExaminer);
const indexLectures = classer(verifications);
const indexBalayages = classer(balayages);
export function sourcesEnquete(code: string, annee: number) {
  const lectures = indexLectures.get(annee)?.get(code) || [];
  const passages = indexBalayages.get(annee)?.get(code) || [];
  const aLire = indexActesAExaminer.get(annee)?.get(code) || [];
  return { lectures, passages, aLire };
}
