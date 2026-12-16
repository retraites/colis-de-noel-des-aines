export type CibleContribution = { commune: string; annee: string; fiche: string };

export function cleBrouillon(cible: CibleContribution) {
  return JSON.stringify([cible.commune.trim(), cible.annee.trim(), cible.fiche.trim()]);
}

export function brouillonCompatible(cible: CibleContribution, brouillon: Partial<CibleContribution>) {
  if (cible.fiche && cible.fiche !== brouillon.fiche) return false;
  if (cible.commune && cible.commune !== brouillon.commune) return false;
  if (cible.annee && cible.annee !== brouillon.annee) return false;
  return true;
}
