import index from "../data/codes-postaux.json" with { type: "json" };
import { cleLieu, trouverCommunes } from "./seniors.mts";

type Commune = [string, string, string];
const codes = index as Record<string, string[]>;
const insee = new Set(Object.values(codes).flat());

export function codePostal(q: string) {
  const cp = q.trim().replace(/^cp\s*/i, "").replace(/^(\d{2})\s+(\d{3})$/, "$1$2");
  return /^\d{5}$/.test(cp) && Object.hasOwn(codes, cp) ? cp : "";
}

export function codesDuPostal(cp: string) {
  return Object.hasOwn(codes, cp) ? codes[cp] : [];
}

// Les liens historiques du registre utilisent q pour un code Insee précis.
// En cas d’ambiguïté, le préfixe CP active explicitement la recherche postale.
export function postalRegistre(q: string) {
  const cp = codePostal(q);
  return cp && !insee.has(q.trim()) ? cp : "";
}

export function localiser(liste: Commune[], q: string, dept = "", suggestions = false) {
  const cp = codePostal(q);
  if (!cp) return trouverCommunes(liste, q, dept, suggestions);
  const groupe = new Set(codes[cp]);
  const resultat = liste.filter(c => groupe.has(c[0]) && (!dept || c[2] === dept))
    .sort((a, b) => a[1].localeCompare(b[1], "fr"));
  if (q.trim() === cp && insee.has(cp) && !groupe.has(cp)) {
    const memeCode = liste.find(c => c[0] === cp && (!dept || c[2] === dept));
    if (memeCode) resultat.push(memeCode);
  }
  return resultat;
}

// La même règle sert à la page de recherche et au navigateur. Un code postal saisi
// l’emporte sur un code Insee identique, et un choix déjà fait sur ses homonymes.
export function chercherCommunes(liste: Commune[], q: string, dept = "", saisie = false, choix = "") {
  const postal = saisie ? codePostal(q) : postalRegistre(q);
  const communes = postal ? localiser(liste, q, dept) : trouverCommunes(liste, q, dept);
  const choisie = communes.find(c => c[0] === choix);
  return { postal, communes: choisie ? [choisie] : communes };
}

// Des fiches portent le nom d’une commune depuis renommée, réunie à une autre, ou d’une
// collectivité. Les retrouver sous ce nom, sans jamais remplacer un choix déjà fait.
export function rechercherLieux(liste: Commune[], autres: Commune[], q: string, dept = "", saisie = false, choix = "") {
  const { postal, communes } = chercherCommunes(liste, q, dept, saisie, choix);
  const cle = cleLieu(q), code = q.trim().toUpperCase(), connus = new Set(communes.map(c => c[0]));
  const lieux = postal || !cle || connus.has(choix) ? [] : autres.filter(c =>
    !connus.has(c[0]) && (!dept || c[2] === dept) && (c[0] === code || cleLieu(c[1]).includes(cle)));
  const exacts = [...communes, ...lieux.filter(c => c[0] === code || cleLieu(c[1]) === cle)];
  const voisines = exacts.length ? [] : localiser(liste, q, dept, true);
  const proposees = new Set(voisines.map(c => c[0]));
  return { postal, exacts, proches: exacts.length ? [] : [...voisines, ...lieux.filter(c => !proposees.has(c[0]))] };
}

export function libelleCode(q: string, code: string) {
  const cp = codePostal(q);
  return (cp && codes[cp].includes(code) ? "CP " + cp + " · " : "") + "Insee " + code;
}
