import { documentPublic, exact, idMarche, LIMITE, relais } from "./instantane.mjs";

const boamp = /^https:\/\/www\.boamp\.fr\/pages\/avis\/\?q=idweb:\d{2}-\d{1,8}$/;
const lyon = /^https:\/\/marchespublics\.grandlyon\.com\/avis\/index\.cfm\?IDS=6&fuseaction=pub\.affPublication&refPub=MPI-pub-\d{1,20}&serveur=MPI$/;
const profil = /^https:\/\/www\.marches-publics\.info\/avis\/index\.cfm\?IDS=[0-9]{1,4}&fuseaction=pub\.affPublication&refPub=MPI-pub-[0-9]{10}&serveur=MPI$/;

function lienAdmis(lien) {
  if (typeof lien!=="string" || lien.length>2048) return false;
  const [base,ancre,...suite]=lien.split("#");
  if (suite.length || (ancre!==undefined && !/^page=[1-9]\d{0,5}$/.test(ancre))) return false;
  if (base.includes("?")) return boamp.test(base) || lyon.test(base) || profil.test(base);
  return documentPublic(base);
}

function conforme(lot) {
  if (!exact(lot,["marches"]) || !Array.isArray(lot.marches) || lot.marches.length>LIMITE) return false;
  const ids=new Set(), liens=new Set();
  for (const m of lot.marches) {
    if (!exact(m,["id","empreinte","sources"]) ||
        !idMarche(m.id) ||
        ids.has(m.id) || typeof m.empreinte!=="string" || !/^[0-9a-f]{64}$/.test(m.empreinte) ||
        !Array.isArray(m.sources) || m.sources.length<1 || m.sources.length>3 ||
        new Set(m.sources).size!==m.sources.length) return false;
    ids.add(m.id);
    for (const lien of m.sources) {
      if (liens.has(lien)) continue;
      if (!lienAdmis(lien)) return false;
      liens.add(lien);
    }
  }
  return true;
}

export const marches = relais("marches",conforme);
