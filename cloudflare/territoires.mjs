import { documentPublic, exact, LIMITE, lireInstantane, relais } from "./instantane.mjs";

const champs = ["code","annee","etat","organisme","source","page"];

function conforme(lot) {
  if (!exact(lot,["territoires"]) || !Array.isArray(lot.territoires) || lot.territoires.length>LIMITE) return false;
  const exercices=new Set(), sources=new Set();
  for (const t of lot.territoires) {
    if (!exact(t,champs) || typeof t.code!=="string" || !/^(?:\d{5}|2[AB]\d{3})$/.test(t.code) ||
        !Number.isSafeInteger(t.annee) || t.annee<2004 || t.annee>2099 ||
        !["indice","annonce","remise","partielle"].includes(t.etat) ||
        !["commune","ccas","autre"].includes(t.organisme) || !Number.isSafeInteger(t.page)) return false;
    const exercice=t.code+"/"+t.annee;
    if (exercices.has(exercice)) return false;
    exercices.add(exercice);
    if (!sources.has(t.source)) {
      if (!documentPublic(t.source)) return false;
      sources.add(t.source);
    }
    if (/\.pdf$/i.test(t.source) ? t.page<1 || t.page>9999 : t.page!==0) return false;
  }
  return true;
}

// Seul le rattachement communal est pertinent pour la validation d'un
// paiement sans marché. Aucun état de distribution n'atteste une dépense.
export async function exercicesTerritoriaux(db) {
  const lot=await lireInstantane(db,"territoires",conforme);
  return new Set(lot.territoires.filter(t=>t.etat!=="indice").map(t=>t.code+"/"+t.annee));
}

export const territoires = relais("territoires",conforme);
