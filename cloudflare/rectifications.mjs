import { documentPublic, exact, LIMITE, relais } from "./instantane.mjs";

function conforme(lot) {
  if (!exact(lot,["rectifications"]) || !Array.isArray(lot.rectifications) ||
      lot.rectifications.length>LIMITE) return false;
  const vus=new Set();
  for (const d of lot.rectifications) {
    if (!exact(d,["fiche","code","annee","empreinte","centimes","taxe","source","page"]) ||
        typeof d.code!=="string" || !/^(?:\d{5}|2[AB]\d{3})$/.test(d.code) || d.annee!==2025 ||
        typeof d.fiche!=="string" || !/^[a-z0-9-]{1,200}$/.test(d.fiche) ||
        !d.fiche.startsWith(d.code.toLowerCase()+"-2025-") || vus.has(d.code) ||
        typeof d.empreinte!=="string" || !/^[0-9a-f]{64}$/.test(d.empreinte) ||
        !Number.isSafeInteger(d.centimes) || d.centimes<1 || d.centimes>999999999999 ||
        ![null,"HT","TTC"].includes(d.taxe) || !Number.isSafeInteger(d.page) || d.page<1 ||
        d.page>150 || !documentPublic(d.source) || !/\.pdf$/i.test(d.source)) return false;
    vus.add(d.code);
  }
  return true;
}

export const rectifications = relais("rectifications", conforme);
