import { normaliserRecherche } from "./recherche.mts";

type Campagne = {
  title: string;
  family: string;
  note?: string | null;
  q?: number | null;
  observations?: { label: string; value: string }[];
  sources?: { title: string; locator?: string | null }[];
};

export const libelleNoel = "Noël et fin d’année";
const mention = /\b(?:noel|fin d ?annee|fin de l annee|fetes de decembre|reveillon|a l occasion des fetes|pour les fetes|avant les fetes|pendant les fetes|a l approche des fetes|periode des fetes|bilan (?:municipal )?des fetes|fetes 20\d\d)\b/;
const fin = /\bfin (?:de )?20\d\d\b/;
const autre = /\b(?:paques|mon[ée]gasque|fete nationale|semaine bleue|printemps|automne|ete|debut d annee|ramadan|plateaux? repas|galette des rois|fete des meres|14 juillet)\b/;
const negatif = /\b(?:pas (?:un|une|d |a |celle|attribue|de |lie)|aucun lien|sans lien|independante?|distincte? (?:du retrait|de noel))\b.{0,46}\b(?:noel|fin d annee)\b|\b(?:colis|operation) de (?:noel|fin d annee) (?:est|constitue) une (?:operation|action) distincte\b/;
const decembre = /\b(?:(?:les?|des|du|aux) (?:\w+ )?(?:[0-3]?\d|1er)(?: et (?:[0-3]?\d|1er))?|au [0-3]?\d|en|debut|fin|mi|courant|mois de|remises? de|repas (?:communal )?de|gala de|periode de) decembre\b/;
const cache = new WeakMap<Campagne, boolean>();

// La date de publication du document et le nom de la commune ne datent pas la campagne.
function lire(c: Campagne) {
  if (c.family !== "festif" && c.family !== "festif-solidaire") return false;
  const titre = normaliserRecherche(c.title);
  if (c.observations?.some(o => o.label === "Colis de décembre")) return true;
  if (mention.test(titre) || fin.test(titre) || /\b(?:en|de) decembre\b/.test(titre) || /\bdecembre 20\d\d a janvier 20\d\d\b/.test(titre)) return true;
  if (autre.test(titre)) return false;
  const note = normaliserRecherche(c.note || "");
  if (negatif.test(note)) return false;
  if (mention.test(note)) return true;
  const janvier = /\b(?:en janvier|de janvier|janvier 20\d\d|debut 20\d\d)\b/.test(titre + " " + note);
  if (janvier && /\b(?:operation|campagne) annoncee pour fin 20\d\d est distincte\b/.test(note)) return false;
  if (fin.test(note) && (!janvier || /\b(?:remises?|livraisons?|distributions?) (?:de |en )?fin 20\d\d\b/.test(note))) return true;
  if (/\bcolis des? fetes\b/.test(titre) && !janvier) return true;
  if (c.sources?.some(s => {
    const ref = normaliserRecherche(s.title + " " + (s.locator || ""));
    return mention.test(ref) || /\b(?:distribution|remise|retraits?|livraisons?) (?:des? |du )?(?:colis|paniers?|coffrets?)\b.{0,55}\b(?:\d{1,2}|1er) decembre\b/.test(ref);
  })) return true;
  if (/\b(?:janvier|voeux|ete|fevrier|avril|mars|juillet|juin|mai|octobre|septembre|aout)\b/.test(titre.replace(/\bcartes? de voeux\b/g, ""))) return false;
  // Seul le récit de la remise peut aussi établir une distribution festive en décembre.
  if (/\b(?:repas de printemps|en automne|de printemps|colis de paques|fete nationale|repas du \d+ decembre est une action distincte)\b/.test(note)) return false;
  const recit = note.replace(/\b(?:bulletin|communique|compte rendu|article|edition|avis|publication|reportage|journal|magazine)(?: municipal| communal)? du (?:\d+|1er) decembre\b/g, "");
  if (!decembre.test(recit)) return false;
  return /\b(?:remis\w*|distribu\w+|tournees?|ont recu|livre\w*|livraison\w*|retrait\w*|retire\w*|offert\w*|portage|apporte\w*|ont porte|sont repartis|remplac\w*|annulation du (?:repas|gala))\b/.test(recit);
}

export function campagneNoel(c: Campagne) {
  const connu = cache.get(c);
  if (connu !== undefined) return connu;
  const valeur = lire(c);
  cache.set(c, valeur);
  return valeur;
}

export function correspondFamille(c: Campagne, filtre: string) {
  if (filtre === "noel") return campagneNoel(c);
  return !filtre || c.family === filtre;
}

// La date de notification d'un marché peut être très éloignée de la remise.
// Dans les marchés à plusieurs saisons, le dernier intitulé décrit le lot.
export function marcheNoel(m: { title: string; note?: string | null }) {
  const normaliser = (s: string) => normaliserRecherche(s.replace(/no�l/gi, "noel"));
  const titre = normaliser(m.title);
  const lot = titre.split(/\blot (?:n )?\d+ /).at(-1) || titre;
  if (/\b(?:paques|14 juillet|ete|printemps|ramadan|fete des meres|semaine bleue)\b/.test(lot)) return false;
  const saison = /\b(?:noel(?:nconfection|n)?|noe l|fin (?:d ?|de l )?annee[s]?|fetes de decembre|reveillon|(?:colis|paniers?|coffrets?) (?:alimentaires? )?(?:de|des) fetes)\b/;
  return saison.test(titre) || /\bdecembre\b/.test(titre) || saison.test(normaliser(m.note || ""));
}

// Certaines fiches décrivent deux distributions avec des comptes annuels.
// Dans la sélection de Noël, seule une quantité explicitement ventilée est affichable.
export function partDeNoel<T extends Campagne>(c: T): T {
  const decembre = c.observations?.find(o => o.label === "Colis de décembre");
  const printemps = /\bprintemps et de noel\b/.test(normaliserRecherche(c.title));
  if (!decembre && !printemps) return c;
  const nombre = decembre?.value.replace(/\s/g,"") || "";
  const q = /^\d+$/.test(nombre) && Number(nombre) > 0 && (c.q == null || Number(nombre) <= c.q)
    ? Number(nombre) : null;
  return {
    ...c, q, approx: false, title: decembre ? "Colis gourmands de décembre" : "Colis de Noël",
    observations: decembre ? [decembre] : undefined,
    note: decembre
      ? "Le CCAS indique " + decembre.value + " colis distribués en décembre. Les dépenses annuelles couvrent plusieurs saisons et ne permettent pas d’isoler le coût de Noël."
      : "La chambre régionale des comptes documente les achats de Noël. Le bilan annuel regroupe plusieurs saisons et ne précise ni la quantité ni le coût des seuls colis de Noël.",
    amount: null, amountKind: "inconnu", tax: null, unit: null, unitKind: "inconnu", unitTax: null,
    tarifs: undefined,
  };
}
