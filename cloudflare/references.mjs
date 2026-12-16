// Une seule adresse publique fixe. Aucun paramètre ni en-tête du formulaire.
export const URL_INDEX = "https://retraites.github.io/colis-de-noel-des-aines/donnees/references-collecte.json";
const campagne = /^(?:\d{5}|2[ab]\d{3})-2025-colis-de-noel-des-aines$/;
const marche = /^(?:boamp-\d{2}-\d{1,8}|decp-\d{14}[a-zA-Z0-9_-]{1,230})$/;
const codeValide = /^(?:\d{5}|2[AB]\d{3})$/;

function eligible(id){
  return typeof id==="string" && (campagne.test(id) || marche.test(id));
}

export function lireIndex(doc) {
  if(doc?.version!==1 || !Array.isArray(doc.lignes) || doc.lignes.length>60000)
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

let index, limite=0;
export async function chercherReference(id) {
  if(!eligible(id)) return;
  if(!index || Date.now()>limite) {
    const rep=await fetch(URL_INDEX,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(6000)});
    if(rep.status!==200||!rep.headers.get("content-type")?.startsWith("application/json")||
       Number(rep.headers.get("content-length"))>10000000) throw Error("Index inaccessible");
    const raw=await rep.text();
    if(raw.length>10000000) throw Error("Index trop grand");
    index=lireIndex(JSON.parse(raw));
    limite=Date.now()+120000;
  }
  return index.get(id);
}
