import { aRelire, enregistrerRelecture, signalDocumentaire, misDeCote, aRecouper, complementValide, enregistrerComplement } from "./documentaires.mjs";

// Ce point de terminaison n'est jamais utilisé dans le navigateur. Les nouvelles
// propositions sont inscrites dans la file dans la transaction du dépôt.
export function automateActif(env) {
  return typeof env.CLE_AUTOMATE==="string" && /^[0-9a-f]{64}$/i.test(env.CLE_AUTOMATE);
}

function verifieCle(request,cle) {
  const match = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get("Authorization") || "");
  if (!match || typeof cle!=="string" || !/^[0-9a-f]{64}$/i.test(cle)) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(match[1]), b = encoder.encode(cle);
  if (typeof crypto.subtle.timingSafeEqual === "function") return crypto.subtle.timingSafeEqual(a,b);
  // Même longueur garantie par les deux validations ci-dessus (tests Node).
  let difference=0;
  for (let i=0;i<64;i++) difference |= a[i]^b[i];
  return difference===0;
}

export function cleEdition(request,env) {
  return verifieCle(request,env.CLE_EDITION);
}
export function cleAutomate(request,env) {
  return verifieCle(request,env.CLE_AUTOMATE) && !cleEdition(request,env);
}
export function cleVeille(request,env) {
  return verifieCle(request,env.CLE_VEILLE_PUBLIQUE) && !cleEdition(request,env) && !cleAutomate(request,env);
}

const headers = { "Cache-Control":"private, no-store", Vary:"Authorization" };
const json = (contenu, status=200) => Response.json(contenu,{status,headers});
const echec = (status,message) => json({message},status);

// Même signal que demande() dans le robot de synchronisation. Les limites
// de mots Python incluent les lettres Unicode, les nombres et le souligné.
export function demande(texte) {
  if (typeof texte!=="string") return false;
  const normalise = texte.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  return /(?:^|[^\p{L}\p{N}_])(?:(?:corrig|erron|inexact|rectifi|conteste|incorrect)[\p{L}\p{N}_]*|corrections?|erreurs?|fausse?s?|demande de retrait|a supprimer)(?![\p{L}\p{N}_])/u.test(normalise);
}

// Ne jamais transférer le texte libre au robot, même pour les dossiers
// antérieurs. La clé observations reste lisible par les anciens clients.
const transmettre = lignes => lignes.map(({observations,...p}) => ({
  ...p, observations:demande(observations) ? "correction" : "",
}));

async function liste(db, params) {
  const masques=params.get("masques");
  if (masques!==null && params.size===1) {
    if (!/^[1-9][0-9]?$/.test(masques)) return echec(400,"Page de 1 à 99.");
    const {lignes,total}=await misDeCote(db,Number(masques));
    return json({dossiers:transmettre(lignes),total});
  }
  if (params.get("complements")==="1" && params.size===1)
    return json(await aRecouper(db));
  if (params.get("documentaire")==="1" && params.size===1)
    return json(await aRelire(db,demande));
  if (params.get("signal")==="1" && params.size===1) {
    // Le détecteur n'a besoin ni du contenu, ni du nombre de dépôts.
    const [lot]=await db.batch([db.prepare(
      "SELECT (EXISTS(SELECT 1 FROM file_automate WHERE issue IS NULL AND reprendre_apres<=? LIMIT 1) "+
      "OR EXISTS(SELECT 1 FROM file_edition WHERE statut='attente' LIMIT 1) OR "+signalDocumentaire+") AS pret"
    ).bind(Date.now())]);
    return json({travail:lot.results[0].pret===1});
  }
  if (params.get("suivi")==="1" && params.size===1) {
    const [lot] = await db.batch([db.prepare(
      "SELECT f.proposition AS id,f.issue,e.statut FROM file_automate f " +
      "JOIN correspondance_edition c ON c.proposition=f.proposition " +
      "JOIN file_edition e ON e.ref=c.ref " +
      "WHERE f.issue IS NOT NULL " +
      "ORDER BY f.issue,f.proposition"
    )]);
    // Même lecture pour les décisions finales et les attentes à rapprocher
    // des issues. Conserver le contrat historique de la liste des suivis.
    const suivis=[], attentes=[];
    for (const {id,issue,statut} of lot.results) {
      if (statut==="attente") attentes.push({id,issue});
      else if (statut==="publie" || statut==="conflit") suivis.push({id,issue,statut});
    }
    return json({suivis,attentes});
  }
  const limite=params.get("limite") ?? "20";
  const reessais=params.get("reessais")==="1";
  if ([...params.keys()].some(k=>k!=="limite" && !(k==="reessais" && reessais)) ||
      params.getAll("reessais").length>1 || params.getAll("limite").length>1 ||
      !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limite)) return echec(400,"Limite de 1 à 50 dossiers.");
  // Lecture sans consommation. Une interruption avant l'accusé laisse le dossier
  // disponible au prochain passage. Aucun journal, vote ou accès de relecteur.
  const [compte,lot] = await db.batch([
    db.prepare("SELECT COUNT(*) AS total FROM file_automate WHERE issue IS NULL"),
    db.prepare("SELECT "+(reessais ? "f.reessais," : "")+"p.id,p.commune,p.code,NULLIF(p.annee,0) AS annee,p.source," +
      "p.observations,p.fiche,p.cree FROM file_automate f JOIN propositions p ON f.proposition=p.id " +
      "WHERE f.issue IS NULL AND f.reprendre_apres<=? ORDER BY MAX(f.cree,f.reprendre_apres),f.proposition LIMIT ?")
      .bind(Date.now(),Number(limite))
  ]);
  return json({dossiers:transmettre(lot.results),total:compte.results[0].total});
}

async function reporter(db,p) {
  if (!p || typeof p.id!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(p.id) ||
      ![1,2].includes(p.reessai) || Object.keys(p).length!==2)
    return echec(400,"Report non conforme.");
  const maintenant=Date.now(), reprise=maintenant+(p.reessai===1 ? 1 : 3)*3_600_000;
  // Un renvoi après perte d'accusé ne repousse jamais l'échéance. Deux
  // passages qui se chevauchent ne peuvent consommer deux réessais d'un coup.
  const [,lecture]=await db.batch([
    db.prepare("UPDATE file_automate SET reessais=?,reprendre_apres=? WHERE proposition=? " +
      "AND issue IS NULL AND reessais=? AND reprendre_apres<=?")
      .bind(p.reessai,reprise,p.id,p.reessai-1,maintenant),
    db.prepare("SELECT issue,reessais FROM file_automate WHERE proposition=?").bind(p.id)
  ]);
  const recu=lecture.results[0];
  if (!recu) return echec(404,"Dossier absent de la file.");
  if (recu.issue!==null || recu.reessais!==p.reessai) return echec(409,"Ce report ne correspond plus au dossier.");
  return json({id:p.id,reessai:p.reessai});
}

async function accuser(db, p) {
  const documentaire=p && Object.hasOwn(p,"documentaire");
  const complement=p && Object.hasOwn(p,"complement");
  const champ=complement ? "complement" : documentaire ? "documentaire" : "attente_documentaire";
  if (!p || typeof p!=="object" || typeof p.id!=="string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(p.id) ||
      !Number.isSafeInteger(p.issue) || p.issue<1 ||
      (documentaire && (p.issue<=4 || !["en_relecture","a_recouper","classee"].includes(p.documentaire))) ||
      (Object.hasOwn(p,"attente_documentaire") && (p.attente_documentaire!==true || p.issue<=4)) ||
      (complement && (p.issue<=4 || !complementValide(p.complement))) ||
      Object.keys(p).some(k=>k!=="id" && k!=="issue" && k!==champ)) {
    return echec(400,"Identifiant ou numéro de suivi invalide.");
  }
  if (complement) {
    const ligne=await enregistrerComplement(db,p);
    if (!ligne) return echec(404,"Dossier absent de la file.");
    if (ligne.confirme!==1) return echec(409,"Ce complément ne correspond pas au dossier ou à son état.");
    return json({id:p.id,issue:p.issue,complement:p.complement});
  }
  if (documentaire) {
    const ligne=await enregistrerRelecture(db,p);
    if (!ligne) return echec(404,"Dossier absent de la file.");
    if (ligne.issue!==p.issue || ligne.statut!==p.documentaire)
      return echec(409,"Ce suivi documentaire ne correspond pas au dossier ou à son état.");
    return json({id:p.id,issue:p.issue,documentaire:p.documentaire});
  }
  // Un seul accusé par dossier. Des dossiers distincts peuvent compléter la même issue.
  // Ne jamais requalifier un ticket individuel ou réutiliser un ticket de relecture.
  // Un lien redevenu lisible quitte le ticket commun pour son propre dossier.
  const attente=p.attente_documentaire===true;
  const lot = await db.batch([
    ...(attente ? [
      db.prepare("INSERT OR IGNORE INTO tickets_documentaires(issue) SELECT ? FROM file_automate "+
        "WHERE proposition=? AND issue IS NULL AND NOT EXISTS (SELECT 1 FROM file_automate WHERE issue=?) "+
        "AND NOT EXISTS (SELECT 1 FROM relectures_documentaires WHERE issue=?)")
        .bind(p.issue,p.id,p.issue,p.issue)
    ] : []),
    db.prepare("UPDATE file_automate SET issue=?,prise_en_charge=? WHERE proposition=? AND "+
      (attente ? "issue IS NULL " : "(issue IS NULL OR issue IN (SELECT issue FROM tickets_documentaires)) ")+
      "AND NOT EXISTS (SELECT 1 FROM relectures_documentaires WHERE issue=?) "+
      "AND EXISTS (SELECT 1 FROM tickets_documentaires WHERE issue=?)=?")
      .bind(p.issue,Date.now(),p.id,p.issue,p.issue,Number(attente)),
    db.prepare("SELECT f.issue,t.issue IS NOT NULL AS attente FROM file_automate f "+
      "LEFT JOIN tickets_documentaires t ON t.issue=f.issue WHERE f.proposition=?").bind(p.id)
  ]);
  const ligne = lot.at(-1).results[0];
  if (!ligne) return echec(404,"Dossier absent de la file.");
  if (ligne.issue!==p.issue || Boolean(ligne.attente)!==attente)
    return echec(409,"Ce numéro est déjà affecté à un autre suivi.");
  return json({id:p.id,issue:p.issue});
}

export async function automate(request,env,lire) {
  if (request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site")) {
    return echec(403,"Accès réservé à l’automate.");
  }
  if (!cleAutomate(request,env)) return echec(401,"Authentification requise.");
  const url = new URL(request.url);
  if (url.pathname!=="/api/automate" || (url.search && request.method!=="GET")) {
    return echec(400,"Adresse incorrecte.");
  }
  try {
    if (!(await env.LECTURES.limit({key:"automate"})).success) return echec(429,"Réessayez plus tard.");
    if (request.method==="HEAD") {
      // Vérifier le schéma sans renvoyer ni même sélectionner un dossier.
      await env.DB.batch([
        env.DB.prepare("SELECT proposition,issue,prise_en_charge,cree,reessais,reprendre_apres FROM file_automate LIMIT 0"),
        env.DB.prepare("SELECT proposition,statut,modifie FROM suivi_complements LIMIT 0")
      ]);
      return new Response(null,{status:204,headers});
    }
    if (request.method==="GET") return await liste(env.DB,url.searchParams);
    if (request.method!=="POST") return echec(405,"Méthode refusée.");
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return echec(415,"Le contenu doit être au format JSON.");
    }
    const {contenu,erreur}=await lire(request);
    if (erreur) return echec(erreur,"Accusé de réception illisible ou trop volumineux.");
    if (contenu && Object.hasOwn(contenu,"reessai")) return await reporter(env.DB,contenu);
    return await accuser(env.DB,contenu);
  } catch {
    return echec(503,"Synchronisation momentanément indisponible.");
  }
}
