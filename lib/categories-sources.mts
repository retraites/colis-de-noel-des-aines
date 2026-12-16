import { normaliserRecherche } from "./recherche.mts";

export const canaux = {
  presse: "Presse, radio et télévision",
  "publication-municipale": "Municipalités, CCAS et documents publics",
  "reseau-social": "Réseaux sociaux et plateformes vidéo",
  contribution: "Contributions et témoignages publics",
  "non-classee": "Autres sources ou sources non classées",
} as const;

export function categorieSource(libelle: string): keyof typeof canaux {
  const mot = normaliserRecherche(libelle);
  if (/\b(presse|journaliste|radio|television|reportage)\b/.test(mot)) return "presse";
  if (/\b(contributions?|temoignages?)\b/.test(mot)) return "contribution";
  if (/\b(reseaux? socia(l|ux)|facebook|instagram|youtube|tiktok|linkedin)\b/.test(mot)) return "reseau-social";
  if (/\b(municipa\w*|communa\w*|intercommuna\w*|mairie|ccas|cias|bulletins?|proces verbal|pv|rapports?|bilans?|deliberations?|compte rendu|officiel\w*|conseil d etat|marche public)\b/.test(mot)) return "publication-municipale";
  return "non-classee";
}
