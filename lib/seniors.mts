import lexique from "../data/lexique-seniors.json" with { type: "json" };
import { analyserRecherche, normaliserRecherche as norm } from "./recherche.mts";

const publicAge = new RegExp(lexique.public);
const age = new RegExp(lexique.age);
const panier = new RegExp(lexique.panier);
const horsSujet = new RegExp(lexique.horsSujet);
const contexte = new RegExp(lexique.contexteMairies);
const limiteHaute = new RegExp(lexique.ageExclu, "g");
const horsSujetSenior = new RegExp(lexique.horsSujetSenior);
const nombreAvantColis = new RegExp(lexique.nombreAvantColis);
export const termesMairies = lexique.termesMairies;

export function mentionSenior(texteNormalise: string) {
  return publicAge.test(texteNormalise) ||
    age.test(texteNormalise.replace(limiteHaute, ""));
}

export function pisteMunicipale(texteNormalise: string) {
  return panier.test(texteNormalise) && !horsSujet.test(texteNormalise) &&
    (mentionSenior(texteNormalise) || contexte.test(texteNormalise));
}

type Campagne = { title: string; family: string; eligibility?: string | null };
export function panierSenior(c: Campagne) {
  // Le nom d'une collectivité ou une comparaison dans une note ne désigne pas le public.
  return mentionSenior(norm(c.title)) || mentionSenior(norm(c.eligibility ?? ""));
}

type Piece = { titre: string; signalExtrait?: boolean };
export function pisteSenior(p: Piece) {
  const titre = norm(p.titre);
  return !horsSujet.test(titre) && !horsSujetSenior.test(titre) &&
    ((panier.test(titre) && mentionSenior(titre)) || !!p.signalExtrait);
}

// Restreindre l'expansion des synonymes aux recherches de paniers. L'annuaire
// continue à traiter les toponymes et les codes selon ses règles habituelles.
export function recherchePaniers(q: string) {
  const mots = norm(q);
  const personnes = /\b(?:senior[s]?|ainee?s?|retraitee?s?|anciens|personnes? agees?|troisieme age|3e(?:me)? age|gramoune?s?|matahiapos?)\b/g;
  const seniors = personnes.test(mots);
  const sujet = /\b(?:paniers?|colis|coffrets?|cabas|corbeilles?|ballotins?)\b/g;
  const gourmand = /\b(?:gourmand[es]*|garnis?|gastronomiques?|gourmets?)\b/g;
  const generique = sujet.test(mots) && (seniors || gourmand.test(mots));
  let reste = mots;
  if (seniors) reste = reste.replace(personnes, " ");
  if (generique) reste = reste.replace(sujet, " ").replace(gourmand, " ");
  if (seniors || generique) {
    reste = reste.replace(/\b(?:pour|aux|des|les|nos|mes|du|de|d|a|la|le|l)\b/g, " ");
  }
  const ages = reste.match(/\b\d{2,3} ans\b/g) ?? [];
  const recherche = analyserRecherche(reste.replace(/\b\d{2,3} ans\b/g, " "));
  return { ...recherche, termes: [...recherche.termes, ...ages], seniors, festif: generique };
}

type Commune = [string, string, string];
export const cleLieu = (s: string) => norm(s).replace(/\bst(e?)\b/g, "saint$1");
// Éviter de normaliser les 35 000 noms à chaque frappe dans le sélecteur.
const noms = new WeakMap<Commune, string>();
function nomCommune(c: Commune) {
  let nom = noms.get(c);
  if (!nom) {
    nom = cleLieu(c[1]);
    noms.set(c, nom);
  }
  return nom;
}
export function trouverCommunes(liste: Commune[], q: string, dept: string, suggestions = false) {
  const cle = cleLieu(q);
  if (!cle) return [];
  const exactes: Commune[] = [], debuts: Commune[] = [], autres: Commune[] = [];
  const code = /^[0-9]/.test(cle);
  for (const c of liste) {
    if (dept && dept !== c[2]) continue;
    const nom = code ? c[0].toLowerCase() : nomCommune(c);
    if (nom === cle) exactes.push(c);
    else if (suggestions && nom.startsWith(cle)) debuts.push(c);
    else if (suggestions && !code && nom.includes(" " + cle)) autres.push(c);
  }
  if (!suggestions) return exactes;
  // Comparer tous les préfixes avant la limite, sans privilégier les premiers
  // départements de l’annuaire. Les homonymes exacts restent groupés en tête.
  if (!code) {
    const plusCourt = (a: Commune, b: Commune) => nomCommune(a).length - nomCommune(b).length;
    debuts.sort(plusCourt);
    autres.sort(plusCourt);
  }
  return [...exactes, ...debuts, ...autres].slice(0, 6);
}

type Indice = Piece & {
  code: string | null;
  annee: number | null;
  indiceRemise?: boolean;
  commune?: string | null;
  rattachement?: string;
};
export function classerPistes<T extends Indice>(
  pieces: readonly T[], campagnes: readonly { code: string | null; year: number }[],
) {
  const communes = new Set(campagnes.map(c => c.code));
  const exercices = new Set(campagnes.map(c => c.code + "/" + c.year));
  return pieces.map(original => {
    // « Quarante colis » n'est pas une attribution à la commune de Quarante.
    const debut = norm(original.titre);
    const piece = original.rattachement === "propose" && original.commune &&
      nombreAvantColis.test(debut) && norm(original.commune) === debut.split(" ")[0]
      ? { ...original, code: null, commune: null } : original;
    const { code, annee } = piece;
    // Le lieu proposé et la date de parution restent à confirmer à la lecture.
    const manque = !code ? "lieu" : !communes.has(code) ? "commune" :
      annee && !exercices.has(code + "/" + annee) ? "annee" : "";
    const priorite = (manque === "commune" ? 0 : manque === "annee" ? 2 : 4)
      + (piece.indiceRemise ? 0 : 1);
    return { ...piece, seniors: pisteSenior(piece), manque, priorite };
  });
}
