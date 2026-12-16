import index from "../data/codes-postaux.json" with { type: "json" };
import { trouverCommunes } from "./seniors.mts";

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

export function libelleCode(q: string, code: string) {
  const cp = codePostal(q);
  return (cp && codes[cp].includes(code) ? "CP " + cp + " · " : "") + "Insee " + code;
}
