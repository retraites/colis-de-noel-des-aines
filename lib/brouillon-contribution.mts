export type CibleContribution = { commune: string; annee: string; fiche: string };

export function cleBrouillon(cible: CibleContribution, correction = false) {
  return JSON.stringify([cible.commune.trim(), cible.annee.trim(), cible.fiche.trim()]) + (correction ? ":correction" : "");
}

// Le service reconnaît ce signal dans la remarque privée. Un champ ajouté
// au formulaire serait refusé, et le texte libre ne doit pas parvenir à Dot.
export const signalCorrection = "Correction. ";
export function remarqueDepot(texte: string, correction: boolean) {
  return correction ? (signalCorrection + texte).trim() : texte;
}

export function brouillonCompatible(cible: CibleContribution, brouillon: Partial<CibleContribution>) {
  if (cible.fiche && cible.fiche !== brouillon.fiche) return false;
  if (cible.commune && cible.commune !== brouillon.commune) return false;
  if (cible.annee && cible.annee !== brouillon.annee) return false;
  return true;
}
