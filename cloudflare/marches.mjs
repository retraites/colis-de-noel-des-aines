import { cleAutomate, cleEdition } from "./automate.mjs";
import { urlPublique } from "./.gen/lib/source-publique.mts";

const headers = { "Cache-Control":"private, no-store", Vary:"Authorization" };
const echec = (status,message) => Response.json({message},{status,headers});
const succes = () => new Response(null,{status:204,headers});
const LIMITE = 1000;
const PAR_PARTIE = 100;
const MAX_OCTETS = 8 * 1024 * 1024;
const boamp = /^https:\/\/www\.boamp\.fr\/pages\/avis\/\?q=idweb:\d{2}-\d{1,8}$/;
const lyon = /^https:\/\/marchespublics\.grandlyon\.com\/avis\/index\.cfm\?IDS=6&fuseaction=pub\.affPublication&refPub=MPI-pub-\d{1,20}&serveur=MPI$/;
const profil = /^https:\/\/www\.marches-publics\.info\/avis\/index\.cfm\?IDS=[0-9]{1,4}&fuseaction=pub\.affPublication&refPub=MPI-pub-[0-9]{10}&serveur=MPI$/;
const sensible = /(?:gh[pousr]_|github_pat_)|(?:^|[^a-z0-9])(?:access[_-]?token|api[_-]?key|authorization|bearer|password|secret|signature|sessionid|token)(?:$|[^a-z0-9])/i;
// Ne pas confondre un numéro de téléphone et les chiffres d'un SIRET plus long.
const telephone = /(?:^|[^\d])(?:\+33\s?(?:\(0\))?|0)[1-9](?:[ .-]?\d{2}){4}(?!\d)/;

function lienAdmis(lien) {
  if (typeof lien!=="string" || lien.length>2048 || urlPublique(lien)!==lien) return false;
  const [base,ancre,...suite]=lien.split("#");
  if (suite.length || (ancre!==undefined && !/^page=[1-9]\d{0,5}$/.test(ancre))) return false;
  if (base.includes("?")) return boamp.test(base) || lyon.test(base) || profil.test(base);
  try {
    const clair=decodeURIComponent(base).normalize("NFKC");
    // Pas de séparateur masqué, de double encodage, d'adresse ou de contrôle.
    if (/[\p{Cc}\p{Cf}\\@?#]|%[\da-f]{2}/iu.test(clair)) return false;
    return !sensible.test(clair) && !telephone.test(clair);
  } catch {
    return false;
  }
}

function exact(obj,cles) {
  return obj!==null && typeof obj==="object" && !Array.isArray(obj) &&
    Object.keys(obj).length===cles.length && cles.every(k=>Object.hasOwn(obj,k));
}

function conforme(lot) {
  if (!exact(lot,["marches"]) || !Array.isArray(lot.marches) || lot.marches.length>LIMITE) return false;
  const ids=new Set(), liens=new Set();
  for (const m of lot.marches) {
    if (!exact(m,["id","empreinte","sources"]) ||
        typeof m.id!=="string" || m.id.length>250 || !/^(?:boamp|decp)-[A-Za-z0-9_-]+$/.test(m.id) ||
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

async function remplacer(db,decisions) {
  // D1 exécute batch dans une transaction. Une panne restaure l'instantané
  // précédent, y compris si certaines parties ont déjà été insérées.
  const requetes=[db.prepare("DELETE FROM instantane_marches")];
  for (let i=0;i<decisions.length;i+=PAR_PARTIE) {
    const contenu=JSON.stringify(decisions.slice(i,i+PAR_PARTIE));
    requetes.push(db.prepare("INSERT INTO instantane_marches (partie,contenu) VALUES (?,?)")
      .bind(i/PAR_PARTIE,contenu));
  }
  await db.batch(requetes);
  return succes();
}

async function lireInstantane(db) {
  const [lot]=await db.batch([db.prepare("SELECT partie,contenu FROM instantane_marches ORDER BY partie")]);
  const marches=[];
  for (const [index,ligne] of lot.results.entries()) {
    if (ligne.partie!==index) throw new Error("Instantané incomplet.");
    const partie=JSON.parse(ligne.contenu);
    if (!Array.isArray(partie) || partie.length<1 || partie.length>PAR_PARTIE ||
        (index+1<lot.results.length && partie.length!==PAR_PARTIE)) throw new Error("Partie invalide.");
    marches.push(...partie);
  }
  // Aucun accès à la file des dépenses, aux propositions ou aux données de relecture.
  if (!conforme({marches})) throw new Error("Instantané invalide.");
  return Response.json({marches},{headers});
}

export async function marches(request,env,lire) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) {
    return echec(403,"Accès réservé aux automates.");
  }
  const publication=cleEdition(request,env);
  if (env.CLE_EDITION===env.CLE_AUTOMATE || (!publication && !cleAutomate(request,env))) {
    return echec(401,"Authentification requise.");
  }
  const {method}=request;
  if (new URL(request.url).pathname!=="/api/marches" || /[?#]/.test(request.url)) {
    return echec(400,"Adresse incorrecte.");
  }
  if (!["GET","POST","HEAD"].includes(method)) return echec(405,"Méthode refusée.");
  if ((method==="GET" && !publication) || (method==="POST" && publication)) {
    return echec(403,"Clé non autorisée pour cette opération.");
  }
  try {
    if (!(await env.LECTURES.limit({key:"marches"})).success) return echec(429,"Réessayez plus tard.");
    if (method==="HEAD") {
      await env.DB.batch([env.DB.prepare("SELECT partie,contenu FROM instantane_marches LIMIT 0")]);
      return succes();
    }
    if (method==="GET") return await lireInstantane(env.DB);
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(request.headers.get("Content-Type") || "")) {
      return echec(415,"Le contenu doit être au format JSON.");
    }
    const {contenu,erreur}=await lire(request,MAX_OCTETS);
    if (erreur) return echec(erreur,"Envoi illisible ou trop volumineux.");
    if (!conforme(contenu)) return echec(400,"Liste de marchés non conforme.");
    return await remplacer(env.DB,contenu.marches);
  } catch {
    return echec(503,"Synchronisation momentanément indisponible.");
  }
}
