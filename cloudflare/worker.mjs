import { automate, automateActif, cleAutomate, cleEdition } from "./automate.mjs";
import { edition } from "./edition.mjs";
import { marches } from "./marches.mjs";
import { paiements } from "./paiements.mjs";
import { territoires } from "./territoires.mjs";
import { rectifications } from "./rectifications.mjs";
import { chercherReference } from "./references.mjs";
import { autorisee, transition } from "./origines.mjs";
import { relecture, acces, authentifier } from "./relecture.mjs";
import { reservations, missionConnue } from "./reservations.mjs";
import { empreinteDepot, validerFormulaire } from "./.gen/lib/depot.mts";
import { sansCoordonnees } from "./.gen/lib/source-publique.mts";
import fiches from "./.gen/fiches.json" with { type: "json" };
import contrats from "./.gen/contrats.json" with { type: "json" };

const MAX_OCTETS = 12_000;
const tropLong = "Le formulaire dépasse la taille maximale autorisée.";
const temporaire = "Trop de demandes en peu de temps. Réessayez dans une minute.";

// La taille annoncée est facultative. Limiter aussi la lecture effective du flux.
async function lire(request, maximum=MAX_OCTETS) {
  if (Number(request.headers.get("content-length")) > maximum) return { erreur: 413 };
  if (!request.body) return { erreur: 400 };
  const reader = request.body.getReader();
  let data = new Uint8Array(Math.min(MAX_OCTETS,maximum));
  let longueur = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const taille = longueur + value.byteLength;
      if (taille > maximum) {
        await reader.cancel().catch(() => {});
        return { erreur: 413 };
      }
      if (taille>data.byteLength) {
        const suite = new Uint8Array(Math.min(maximum,Math.max(taille,data.byteLength*2)));
        suite.set(data);
        data = suite;
      }
      data.set(value, longueur);
      longueur += value.byteLength;
    }
    const texte = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, longueur));
    return { contenu: JSON.parse(texte) };
  } catch {
    return { erreur: 400 };
  }
}

function coordonnees(p) {
  if ([p.organisme, p.observations].some(v => sansCoordonnees(v) !== v)) return true;
  // Les références de documents et identifiants SIRET peuvent ressembler à des téléphones.
  // Seules les adresses de messagerie sont donc recherchées dans les liens.
  let lien;
  try { lien = decodeURIComponent(p.source); } catch { return true; }
  return /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/i.test(lien);
}

async function recevoir(db, p, mission, relayer) {
  // La contrainte UNIQUE et le lot transactionnel évitent une double inscription
  // si deux envois identiques arrivent ensemble. Aucun identifiant de visiteur.
  const hash = await empreinteDepot(p);
  const id = crypto.randomUUID();
  const [, lecture] = await db.batch([
    db.prepare(
      "INSERT INTO propositions (id,empreinte,code,commune,annee,organisme,source,observations,fiche,cree) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(empreinte) DO NOTHING"
    ).bind(id,hash,p.code,p.commune,p.annee ?? 0,p.organisme,p.source,p.observations,p.fiche || null,Date.now()),
    db.prepare("SELECT id FROM propositions WHERE empreinte = ?").bind(hash),
    // Seul l'UUID nouvellement proposé peut entrer dans cette file. En cas de
    // doublon, cet UUID n'existe pas, même si la proposition historique existe.
    ...(relayer ? [db.prepare("INSERT INTO file_automate (proposition,cree) " +
      "SELECT id,cree FROM propositions WHERE id=?").bind(id)] : []),
    ...(mission ? [db.prepare("INSERT INTO missions_proposees (proposition,mission) SELECT id,? FROM propositions " +
      "WHERE empreinte=? ON CONFLICT(proposition) DO NOTHING").bind(mission,hash)] : [])
  ]);
  const recu = lecture.results[0].id;
  // Ne jamais divulguer les décisions internes ni le contenu d'un autre envoi.
  return { id: recu, deja_recue: recu !== id, commune: p.commune, annee: p.annee, etat: "a_verifier" };
}

export default {
  async fetch(request, env) {
    const headers = new Headers({ "Cache-Control":"no-store", Vary:"Origin" });
    const repondre = (status, body) => Response.json(body, { status, headers });
    const refus = (status, message) => repondre(status, { message });
    const url = new URL(request.url);
    const route = url.pathname;
    if (route==="/api/edition") return edition(request,env,lire);
    if (route==="/api/marches") return marches(request,env,lire);
    if (route==="/api/paiements") return paiements(request,env,lire);
    if (route==="/api/territoires") return territoires(request,env,lire);
    if (route==="/api/rectifications") return rectifications(request,env,lire);
    if (route==="/api/automate") return automate(request,env,lire);
    const prive = route==="/api/relecture" || route==="/api/acces";
    const depot = route==="/api/propositions";
    if ((!depot && !prive && route!=="/api/missions") || (url.search && route!=="/api/relecture")) {
      return refus(404,"Adresse inconnue.");
    }
    const origine = request.headers.get("Origin");
    if (!autorisee(origine,env)) return refus(403,"Origine refusée.");
    const methodes = depot ? ["POST"] : ["GET","POST"];
    headers.set("Access-Control-Allow-Origin", origine);
    headers.set("Access-Control-Allow-Methods", [...methodes,"OPTIONS"].join(", "));
    headers.set("Access-Control-Allow-Headers", prive ? "Content-Type, Authorization" : "Content-Type");
    if (request.method==="OPTIONS") {
      if (!methodes.includes(request.headers.get("Access-Control-Request-Method"))) return refus(405,"Méthode refusée.");
      return new Response(null,{status:204,headers});
    }
    if (!methodes.includes(request.method)) {
      headers.set("Allow", headers.get("Access-Control-Allow-Methods"));
      return refus(405, "Méthode refusée.");
    }
    if (request.method==="POST" && !/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return refus(415, "Envoyez un formulaire au format JSON.");
    }
    function ralentir() {
      headers.set("Retry-After", "60");
      return refus(429, temporaire);
    }
    try {
      // Les limites de lecture sont distinctes des capacités de dépôt citoyen.
      if (depot) {
        if (!(await env.ENVOIS.limit({key:"propositions"})).success) return ralentir();
      } else {
        if (!(await env.LECTURES.limit({key:route})).success) return ralentir();
        if (prive) {
          if (cleAutomate(request,env) || cleEdition(request,env)) return refus(403,"Cette clé ne donne aucun droit de relecture.");
          const hash = await authentifier(request);
          if (!hash) return refus(401,"Clé de relecture requise.");
          const limite = route==="/api/acces" && request.method==="POST" ? env.CAMPAGNE : env.ENVOIS;
          if (!(await limite.limit({key:route+"/"+hash})).success) return ralentir();
        } else if (request.method==="POST" && !(await env.ENVOIS.limit({key:route})).success) {
          return ralentir();
        }
      }
      let data;
      if (request.method==="POST") {
        const { contenu, erreur } = await lire(request);
        if (erreur) return refus(erreur, erreur===413 ? tropLong : "Formulaire illisible.");
        data = contenu;
      }
      if (!depot) {
        const action = route==="/api/relecture" ? relecture : route==="/api/acces" ? acces : reservations;
        // Réutiliser uniquement le JSON borné, sans recopier de métadonnée client.
        const req = request.method==="GET" ? request : new Request(request.url,{
          method:"POST",body:JSON.stringify(data),
          headers:{"Content-Type":"application/json",...(prive ? {Authorization:request.headers.get("Authorization")} : {})}
        });
        const resultat = await action(req,env);
        const reponse = new Response(resultat.body,{status:resultat.status,headers:resultat.headers});
        headers.forEach((v,k)=>reponse.headers.set(k,v));
        return reponse;
      }
      if (!data || typeof data!=="object" || Array.isArray(data)) return refus(400,"Formulaire invalide.");
      const { mission="", ...formulaire } = data;
      if (mission!=="" && !missionConnue(mission)) return refus(400,"Mission inconnue. Actualisez la liste des missions.");
      const idSaisi=typeof formulaire.fiche==="string" ? formulaire.fiche.trim() : "";
      const nouvelle=idSaisi && !Object.hasOwn(fiches,idSaisi) && !Object.hasOwn(contrats,idSaisi)
        ? await chercherReference(idSaisi,transition(env)) : undefined;
      const p = validerFormulaire(formulaire,id=>Object.hasOwn(fiches,id) ? fiches[id] :
        Object.hasOwn(contrats,id) ? contrats[id] : id===idSaisi ? nouvelle : undefined);
      if (typeof p === "string") return refus(400,p);
      if (coordonnees(p)) return refus(400,"Retirez les coordonnées personnelles de votre proposition.");
      if (!(await env.CAMPAGNE.limit({key:(p.code || p.fiche)+"/"+p.annee})).success) return ralentir();
      const recu = await recevoir(env.DB,p,mission,automateActif(env));
      return repondre(recu.deja_recue ? 200 : 201,recu);
    } catch {
      return refus(503, "Opération non confirmée. Réessayez plus tard.");
    }
  }
};
