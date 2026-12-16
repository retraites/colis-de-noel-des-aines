import { documentPublic, exact, idMarche, LIMITE, relais } from "./instantane.mjs";

const champs = ["code","annee","centimes","taxe","source","page","marches","payeur"];
const entier = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;

function conforme(lot) {
  if (!exact(lot,["paiements"]) || !Array.isArray(lot.paiements) || lot.paiements.length>LIMITE) return false;
  const exercices=new Set(), sources=new Set();
  for (const p of lot.paiements) {
    if (!exact(p,champs) || typeof p.code!=="string" || !/^(?:\d{5}|2[AB]\d{3})$/.test(p.code) ||
        !entier(p.annee,2004,2099) || !entier(p.centimes,1,999_999_999_999) ||
        ![null,"HT","TTC"].includes(p.taxe) || !["commune","ccas"].includes(p.payeur) ||
        !entier(p.page,1,9999) || !Array.isArray(p.marches) || !entier(p.marches.length,1,40)) return false;
    const exercice=p.code+"/"+p.annee;
    if (exercices.has(exercice)) return false;
    exercices.add(exercice);

    // L'ordre strict ASCII exclut aussi les doublons. Ne pas corriger le lot émis.
    let precedent="";
    for (const id of p.marches) {
      if (!idMarche(id) || id<=precedent) return false;
      precedent=id;
    }
    // Une page est indiquée séparément. Ni ancre, ni paramètre, même pour le BOAMP.
    if (!sources.has(p.source)) {
      if (!documentPublic(p.source) || !/\.pdf$/i.test(p.source)) return false;
      sources.add(p.source);
    }
  }
  return true;
}

export const paiements = relais("paiements",conforme);
