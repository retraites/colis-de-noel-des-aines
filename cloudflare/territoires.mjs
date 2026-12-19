import { documentPublic, exact, LIMITE, lireInstantane, relais } from "./instantane.mjs";
import { urlPublique } from "./.gen/lib/source-publique.mts";

// Un panneau numérique ou un article de petit site n'a parfois d'adresse qu'avec
// un paramètre, contrôlé comme le reste du chemin. La règle de l'éditeur
// (scripts/territoires_valides.py) est au moins aussi stricte.
const mot="[A-Za-z][A-Za-z0-9_-]{0,40}(?:=(?:[A-Za-z0-9_.:,~+/-]|%[0-9A-Fa-f]{2}){0,200})?";
const parametres=new RegExp("^"+mot+"(?:&"+mot+"){0,7}$");
export function pagePublique(source) {
  const coupe=typeof source==="string" ? source.indexOf("?") : -1;
  if (coupe<0) return documentPublic(source);
  const base=source.slice(0,coupe), suite=source.slice(coupe+1);
  return !/\.pdf$/i.test(base) && parametres.test(suite) &&
    !/[a-f0-9]{32}/i.test(suite.replace(/(^|&)cHash=[a-f0-9]{32}(?=&|$)/,"")) &&
    urlPublique(source)===source && documentPublic(base) &&
    documentPublic(base.replace(/\/$/,"")+"/"+suite.replace(/[=&]/g,"/"));
}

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
      if (!pagePublique(t.source)) return false;
      sources.add(t.source);
    }
    if (/^[^?]*\.pdf$/i.test(t.source) ? t.page<1 || t.page>9999 : t.page!==0) return false;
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
