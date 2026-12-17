import { SITE, GITHUB } from "./origines.mjs";

// Adresses fixes, sans paramètre ni en-tête du formulaire.
export const URL_INDEX = SITE + "/donnees/references-collecte.json";
const SECOURS = GITHUB + "/colis-de-noel-des-aines/donnees/references-collecte.json";
const campagne = /^(?:\d{5}|2[ab]\d{3})-2025-colis-de-noel-des-aines$/;
const marche = /^(?:boamp-\d{2}-\d{1,8}|decp-\d{14}[a-zA-Z0-9_-]{1,230})$/;
const codeValide = /^(?:\d{5}|2[AB]\d{3})$/;

function eligible(id){
  return typeof id==="string" && (campagne.test(id) || marche.test(id));
}

export function lireIndex(doc) {
  if(doc?.version!==1 || !Array.isArray(doc.lignes) || Object.keys(doc).length!==2 || doc.lignes.length>60000)
    throw Error("Références invalides");
  const index=new Map();
  for(const ligne of doc.lignes) {
    if(!Array.isArray(ligne)||ligne.length!==5) throw Error("Ligne inattendue");
    const [id,code,city,year,dept]=ligne;
    if(!eligible(id)||index.has(id)||typeof code!=="string"||!codeValide.test(code)||
        typeof city!=="string"||!city||city.length>180||/[\p{C}<>@]/u.test(city)||
        typeof dept!=="string"||!/^(?:[0-9]{2,3}|2[AB])$/.test(dept)||!code.startsWith(dept)||
        !Number.isInteger(year)||year<2004||year>2099||
        (campagne.test(id)&&(year!==2025||!id.startsWith(code.toLowerCase()+"-"))))
      throw Error("Référence non conforme");
    index.set(id,{code,city,year,dept});
  }
  return index;
}

async function charger(url,delai) {
  const rep=await fetch(url,{redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(delai)});
  // Une page de parking peut répondre 200. N'accepter que l'index JSON exact,
  // jamais le contenu d'une redirection ni l'adresse indiquée par celle-ci.
  if(rep.status!==200 || rep.redirected || (rep.url && rep.url!==url) ||
     !/^application\/json(?:\s*;|$)/i.test(rep.headers.get("content-type")||"") ||
     Number(rep.headers.get("content-length"))>10000000) {
    rep.body?.cancel().catch(()=>{});
    throw Error("Index inaccessible");
  }
  const raw=await rep.text();
  if(raw.length>10000000) throw Error("Index trop grand");
  return {index:lireIndex(JSON.parse(raw)),url,limite:Date.now()+(url===SECOURS?20000:120000)};
}

let cache;
export async function chercherReference(id,secours=false) {
  if(!eligible(id)) return;
  if(!cache || Date.now()>=cache.limite || (!secours && cache.url===SECOURS)) {
    // Partager le budget de six secondes pendant la propagation DNS. Seul
    // l'ancien fichier public prédéfini peut prendre le relais.
    try { cache=await charger(URL_INDEX,secours?3000:6000); }
    catch (erreur) {
      if(!secours) throw erreur;
      cache=await charger(SECOURS,3000);
    }
  }
  return cache.index.get(id);
}
