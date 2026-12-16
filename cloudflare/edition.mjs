import { cleAutomate, cleEdition } from "./automate.mjs";
import { chercherReference } from "./references.mjs";
import { transition } from "./origines.mjs";
import { urlPublique } from "./.gen/lib/source-publique.mts";
import fiches from "./.gen/fiches.json" with { type: "json" };

const headers = { "Cache-Control":"private, no-store", Vary:"Authorization" };
const json = (contenu, status=200) => Response.json(contenu,{status,headers});
const echec = (status,message) => json({message},status);
const uuid = v => typeof v==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
function exact(obj,cles) {
  return obj!==null && typeof obj==="object" && !Array.isArray(obj) &&
    Object.keys(obj).length===cles.length && cles.every(k=>Object.hasOwn(obj,k));
}

// Ne jamais publier un fragment libre de l'URL. Ne jamais corriger en silence
// une différence entre le lien déposé et celui que l'automate souhaite publier.
function sourceSure(source) {
  if (typeof source!=="string" || source.length>2048) return "";
  const lien=source.split("#",1)[0];
  if (!lien || urlPublique(lien)!==lien) return "";
  try {
    const u=new URL(lien);
    const clair=decodeURIComponent(lien);
    if (/[\u0000-\u001f\u007f\\@]|(?:gh[pousr]_|github_pat_)\w+|bearer\s+/i.test(clair)) return "";
    // Le lien de la pièce est le seul champ non issu du catalogue. Écarter les
    // liens de partage porteurs de secrets ou de paramètres de texte libre.
    for (const [k,v] of u.searchParams) {
      if (!/^(?:id|id_document|id_article|document|doc|page|v|version|download|file_id|p|attachment_id)$/i.test(k) ||
          !/^\d{1,20}$/.test(v)) return "";
    }
    return lien;
  } catch { return ""; }
}

async function valider(d,secours) {
  if (!exact(d,["code","annee","fiche","centimes","taxe","source","page"])) return null;
  const {code,annee,fiche,centimes,taxe,page}=d;
  if (typeof code!=="string" || !/^(?:[0-9]{5}|2[AB][0-9]{3})$/.test(code) ||
      !Number.isInteger(annee) || typeof fiche!=="string" || /^(?:boamp|decp)-/.test(fiche) ||
      !Number.isInteger(centimes) || centimes<100 || centimes>50_000_000 ||
      ![null,"HT","TTC"].includes(taxe) || !Number.isInteger(page) || page<1 || page>150) return null;
  const cible = Object.hasOwn(fiches,fiche) ? fiches[fiche] : await chercherReference(fiche,secours);
  if (!cible || cible.year!==annee || cible.code!==code) return null;
  const source=sourceSure(d.source);
  return source ? {code,annee,fiche,centimes,taxe,source,page} : null;
}

async function approuver(db,p,secours) {
  if (!exact(p,["id","depense"]) || !uuid(p.id)) return echec(400,"Dossier non conforme.");
  const d=await valider(p.depense,secours);
  if (!d) return echec(400,"Mesure non conforme ou référence inconnue.");
  const {code,annee,fiche,centimes,taxe,source,page}=d;
  const brut=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(d)));
  const hash=Array.from(new Uint8Array(brut),b=>b.toString(16).padStart(2,"0")).join("");
  const ref=crypto.randomUUID();
  const condition=" FROM file_automate f JOIN propositions p ON f.proposition=p.id " +
    "WHERE p.id=? AND p.code=? AND (p.annee=0 OR p.annee=?) AND (p.fiche IS NULL OR p.fiche=?) " +
    "AND substr(p.source,1,instr(p.source||'#','#')-1)=? AND p.etat<>'classee' " +
    "AND NOT EXISTS (SELECT 1 FROM retraits_edition r WHERE r.proposition=p.id) " +
    "AND NOT EXISTS (SELECT 1 FROM correspondance_edition c WHERE c.proposition=p.id)";
  const args=[p.id,code,annee,fiche,source];
  // Un même montant documenté peut venir de plusieurs propositions privées.
  // Une proposition ne peut jamais être reliée à une seconde édition différente.
  const [, , lot]=await db.batch([
    db.prepare("INSERT INTO file_edition (ref,empreinte,code,annee,fiche,centimes,taxe,source,page,cree) " +
      "SELECT ?,?,?,?,?,?,?,?,?,?"+condition+" ON CONFLICT(empreinte) DO NOTHING")
      .bind(ref,hash,code,annee,fiche,centimes,taxe,source,page,Date.now(),...args),
    db.prepare("INSERT INTO correspondance_edition (proposition,ref) " +
      "SELECT p.id,(SELECT ref FROM file_edition WHERE empreinte=?)"+condition).bind(hash,...args),
    db.prepare("SELECT e.ref,e.statut,e.empreinte FROM correspondance_edition c " +
      "JOIN file_edition e ON e.ref=c.ref WHERE c.proposition=?").bind(p.id)
  ]);
  const ligne=lot.results[0];
  if (!ligne || ligne.empreinte!==hash) return echec(409,"La mesure ne concorde pas avec le dossier ou la décision précédente.");
  return json({ref:ligne.ref,statut:ligne.statut});
}

async function retirer(db,p) {
  if (!exact(p,["id","retrait"]) || !uuid(p.id) || p.retrait!==true) {
    return echec(400,"Retrait non conforme.");
  }
  // La décision et le retrait de la file sont indivisibles. Un envoi en
  // retard rencontre le blocage même si aucune édition n'existait encore.
  await db.batch([
    db.prepare("INSERT INTO retraits_edition (proposition,ref,cree) " +
      "SELECT f.proposition,c.ref,? FROM file_automate f " +
      "LEFT JOIN correspondance_edition c ON c.proposition=f.proposition " +
      "LEFT JOIN file_edition e ON e.ref=c.ref " +
      "WHERE f.proposition=? AND (c.ref IS NULL OR e.statut='attente') " +
      "ON CONFLICT(proposition) DO NOTHING").bind(Date.now(),p.id),
    db.prepare("DELETE FROM correspondance_edition WHERE proposition=? " +
      "AND ref=(SELECT ref FROM retraits_edition WHERE proposition=?)").bind(p.id,p.id),
    // Deux dossiers indépendants peuvent justifier la même empreinte. Seul
    // le retrait du dernier invalide la référence et libère l'empreinte.
    db.prepare("DELETE FROM file_edition WHERE statut='attente' " +
      "AND ref=(SELECT ref FROM retraits_edition WHERE proposition=?) " +
      "AND NOT EXISTS (SELECT 1 FROM correspondance_edition c WHERE c.ref=file_edition.ref)").bind(p.id)
  ]);
  return new Response(null,{status:204,headers});
}

async function editions(db,params) {
  const limite=params.get("limite") ?? "20";
  if ([...params.keys()].some(k=>k!=="limite") || params.getAll("limite").length>1 ||
      !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limite)) return echec(400,"Limite de 1 à 50 éditions.");
  // Aucune jointure avec les tables de rédaction sur cette voie de sortie.
  const [lot]=await db.batch([db.prepare(
    "SELECT ref,code,annee,fiche,centimes,taxe,source,page FROM file_edition " +
    "WHERE statut='attente' ORDER BY cree,ref LIMIT ?"
  ).bind(Number(limite))]);
  return json({editions:lot.results.map(({ref,code,annee,fiche,centimes,taxe,source,page})=>({
    ref,depense:{code,annee,fiche,centimes,taxe,source,page}
  }))});
}

async function terminer(db,p) {
  if (!exact(p,["ref","statut"]) || !uuid(p.ref) || !["publie","conflit"].includes(p.statut)) {
    return echec(400,"Référence ou résultat non conforme.");
  }
  const [, lot]=await db.batch([
    db.prepare("UPDATE file_edition SET statut=? WHERE ref=? AND statut='attente'").bind(p.statut,p.ref),
    db.prepare("SELECT ref,statut FROM file_edition WHERE ref=?").bind(p.ref)
  ]);
  const ligne=lot.results[0];
  if (!ligne) return echec(404,"Édition inconnue.");
  if (ligne.statut!==p.statut) return echec(409,"Décision finale déjà enregistrée.");
  return json({ref:ligne.ref,statut:ligne.statut});
}

export async function edition(request,env,lire) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) {
    return echec(403,"Accès réservé aux automates.");
  }
  if (env.CLE_EDITION && env.CLE_EDITION===env.CLE_AUTOMATE) return echec(401,"Authentification requise.");
  const publication=cleEdition(request,env);
  if (!publication && !cleAutomate(request,env)) return echec(401,"Authentification requise.");
  const url = new URL(request.url);
  if (url.pathname!=="/api/edition" || (url.search && request.method!=="GET")) {
    return echec(400,"Adresse incorrecte.");
  }
  try {
    if (!(await env.LECTURES.limit({key:"edition"})).success) return echec(429,"Réessayez plus tard.");
    if (request.method==="HEAD") {
      await env.DB.batch([
        env.DB.prepare("SELECT ref,statut FROM file_edition LIMIT 0"),
        ...(!publication ? [env.DB.prepare("SELECT proposition,ref,cree FROM retraits_edition LIMIT 0")] : [])
      ]);
      return new Response(null,{status:204,headers});
    }
    if (request.method==="GET") {
      if (!publication) return echec(403,"Clé d’édition requise.");
      return await editions(env.DB,url.searchParams);
    }
    if (request.method!=="POST") return echec(405,"Méthode refusée.");
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return echec(415,"Le contenu doit être au format JSON.");
    }
    const {contenu,erreur}=await lire(request);
    if (erreur) return echec(erreur,"Demande illisible ou trop volumineuse.");
    if (publication) return await terminer(env.DB,contenu);
    if (contenu && Object.hasOwn(contenu,"retrait")) return await retirer(env.DB,contenu);
    return await approuver(env.DB,contenu,transition(env));
  } catch {
    return echec(503,"Synchronisation momentanément indisponible.");
  }
}
