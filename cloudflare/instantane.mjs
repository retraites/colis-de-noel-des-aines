import { cleAutomate, cleEdition } from "./automate.mjs";
import { urlPublique } from "./.gen/lib/source-publique.mts";

const headers = { "Cache-Control":"private, no-store", Vary:"Authorization" };
const echec = (status,message) => Response.json({message},{status,headers});
const succes = () => new Response(null,{status:204,headers});
export const LIMITE = 1000;
const sensible = /(?:gh[pousr]_|github_pat_)|(?:^|[^a-z0-9])(?:access[_-]?token|api[_-]?key|authorization|bearer|password|secret|signature|sessionid|token)(?:$|[^a-z0-9])/i;
// Ne pas confondre un numéro de téléphone et les chiffres d'un SIRET plus long.
const telephone = /(?:^|[^\d])(?:\+33\s?(?:\(0\))?|0)[1-9](?:[ .-]?\d{2}){4}(?!\d)/;

export function documentPublic(base) {
  if (typeof base!=="string" || base.length>2048 || urlPublique(base)!==base) return false;
  try {
    const clair=decodeURIComponent(base).normalize("NFKC");
    // Pas de séparateur masqué, de double encodage, d'adresse ou de contrôle.
    if (/[\p{Cc}\p{Cf}\\@?#]|%[\da-f]{2}/iu.test(clair)) return false;
    // L'identifiant de fichier SHA-256 d'un acte Mégalis peut contenir
    // une succession de chiffres. Le reste du chemin reste contrôlé.
    const chemin=/^https:\/\/data\.megalis\.bretagne\.bzh\/OpenData\/\d{9}\/Deliberation\/202[56]\/\d{1,10}\/[a-f0-9]{64}\.pdf$/.test(base)
      ? clair.slice(0,-68) : clair;
    return !sensible.test(clair) && !telephone.test(chemin);
  } catch {
    return false;
  }
}

export function exact(obj,cles) {
  return obj!==null && typeof obj==="object" && !Array.isArray(obj) &&
    Object.keys(obj).length===cles.length && cles.every(k=>Object.hasOwn(obj,k));
}

export function idMarche(id) {
  return typeof id==="string" && id.length<=250 && /^(?:boamp|decp)-[A-Za-z0-9_-]+$/.test(id);
}

// Les noms des tables et les limites sont fixés ici, jamais tirés de la requête.
const services = {
  rectifications: {table:"instantane_rectifications", parPartie:50, octets:4*1024*1024, erreur:"Rectifications non conformes."},
  marches: {table:"instantane_marches", parPartie:100, octets:8*1024*1024, erreur:"Liste de marchés non conforme."},
  territoires: {table:"instantane_territoires", parPartie:100, octets:8*1024*1024, erreur:"Liste des territoires non conforme."},
  paiements: {table:"instantane_paiements", parPartie:50, octets:16*1024*1024, erreur:"Liste de paiements non conforme."}
};

// La même vérification couvre la lecture par l'éditeur et les références
// territoriales utilisables entre deux déploiements du catalogue.
export async function lireInstantane(db,nom,conforme) {
  const {table,parPartie}=services[nom];
  const [lot]=await db.batch([db.prepare("SELECT partie,contenu FROM "+table+" ORDER BY partie")]);
  const lignes=[];
  for (const [index,ligne] of lot.results.entries()) {
    if (ligne.partie!==index) throw new Error("Instantané incomplet.");
    const partie=JSON.parse(ligne.contenu);
    if (!Array.isArray(partie) || partie.length<1 || partie.length>parPartie ||
        (index+1<lot.results.length && partie.length!==parPartie)) throw new Error("Partie invalide.");
    lignes.push(...partie);
  }
  const contenu={[nom]:lignes};
  if (!await conforme(contenu,db)) throw new Error("Instantané invalide.");
  return contenu;
}

export function relais(nom,conforme) {
  const {table,parPartie,octets,erreur:invalide}=services[nom];
  async function remplacer(db,decisions) {
    // D1 exécute batch dans une transaction. Une panne restaure l'instantané
    // précédent, y compris si certaines parties ont déjà été insérées.
    const requetes=[db.prepare("DELETE FROM "+table)];
    for (let i=0;i<decisions.length;i+=parPartie) {
      const contenu=JSON.stringify(decisions.slice(i,i+parPartie));
      requetes.push(db.prepare("INSERT INTO "+table+" (partie,contenu) VALUES (?,?)")
        .bind(i/parPartie,contenu));
    }
    await db.batch(requetes);
    return succes();
  }

  return async function traiter(request,env,lire) {
    if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) {
      return echec(403,"Accès réservé aux automates.");
    }
    const publication=cleEdition(request,env);
    if (env.CLE_EDITION===env.CLE_AUTOMATE || (!publication && !cleAutomate(request,env))) {
      return echec(401,"Authentification requise.");
    }
    const {method}=request;
    if (new URL(request.url).pathname!=="/api/"+nom || /[?#]/.test(request.url)) {
      return echec(400,"Adresse incorrecte.");
    }
    if (!["GET","POST","HEAD"].includes(method)) return echec(405,"Méthode refusée.");
    if ((method==="GET" && !publication) || (method==="POST" && publication)) {
      return echec(403,"Clé non autorisée pour cette opération.");
    }
    try {
      if (!(await env.LECTURES.limit({key:nom})).success) return echec(429,"Réessayez plus tard.");
      if (method==="HEAD") {
        await env.DB.batch([env.DB.prepare("SELECT partie,contenu FROM "+table+" LIMIT 0")]);
        return succes();
      }
      if (method==="GET") return Response.json(await lireInstantane(env.DB,nom,conforme),{headers});
      if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(request.headers.get("Content-Type") || "")) {
        return echec(415,"Le contenu doit être au format JSON.");
      }
      const {contenu,erreur}=await lire(request,octets);
      if (erreur) return echec(erreur,"Envoi illisible ou trop volumineux.");
      if (!await conforme(contenu,env.DB)) return echec(400,invalide);
      return await remplacer(env.DB,contenu[nom]);
    } catch {
      return echec(503,"Synchronisation momentanément indisponible.");
    }
  };
}
