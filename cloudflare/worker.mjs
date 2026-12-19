import { automate, automateActif, cleAutomate, cleEdition } from "./automate.mjs";
import { edition } from "./edition.mjs";
import { veille } from "./veille.mjs";
import { marches } from "./marches.mjs";
import { paiements } from "./paiements.mjs";
import { territoires } from "./territoires.mjs";
import { rectifications } from "./rectifications.mjs";
import { chercherReference } from "./references.mjs";
import { autorisee, transition } from "./origines.mjs";
import { relecture, acces, authentifier } from "./relecture.mjs";
import { confidentialite, droits } from "./droits.mjs";
import { minimiser } from "./minimisation.mjs";
import { reservations, formatMission } from "./reservations.mjs";
import { validerFormulaire } from "./.gen/lib/depot.mts";
import { recevoir, verifierDepot } from "./depots.mjs";
import { lire } from "./lire-corps.mjs";
import fiches from "./.gen/fiches.json" with { type: "json" };
import contrats from "./.gen/contrats.json" with { type: "json" };

const MAX_OCTETS = 12_000;
const tropLong = "Le formulaire dépasse la taille maximale autorisée.";
const temporaire = "Trop de demandes en peu de temps. Réessayez dans une minute.";

export default {
  async fetch(request, env) {
    const headers = new Headers({ "Cache-Control":"no-store", Vary:"Origin" });
    const repondre = (status, body) => Response.json(body, { status, headers });
    const refus = (status, message) => repondre(status, { message });
    const url = new URL(request.url);
    const route = url.pathname;
    if (route==="/api/veille-publique" || route==="/api/veille-interne") return veille(request,env,lire);
    if (route==="/api/edition") return edition(request,env,lire);
    if (route==="/api/marches") return marches(request,env,lire);
    if (route==="/api/paiements") return paiements(request,env,lire);
    if (route==="/api/territoires") return territoires(request,env,lire);
    if (route==="/api/rectifications") return rectifications(request,env,lire);
    if (route==="/api/automate") {
      const resultat = await automate(request,env,lire);
      // Une panne de maintenance ne doit ni bloquer les accusés ni exposer
      // les données. Les dossiers non traités restent éligibles au prochain lot.
      if (resultat.ok && request.method==="GET" && !url.searchParams.has("suivi"))
        await minimiser(env.DB).catch(()=>{});
      return resultat;
    }
    const resume = route==="/api/droits/resume";
    const boite = route==="/api/confidentialite", gestion = route==="/api/droits" || resume;
    const prive = route==="/api/relecture" || route==="/api/acces" || gestion;
    const depot = route==="/api/propositions";
    if ((!depot && !boite && !prive && route!=="/api/missions") || (url.search && route!=="/api/relecture") ||
        ((gestion || boite) && /[?#]/.test(request.url))) {
      return refus(404,"Adresse inconnue.");
    }
    const origine = request.headers.get("Origin");
    if (!autorisee(origine,env)) return refus(403,"Origine refusée.");
    const methodes = resume ? ["GET"] : depot || boite ? ["POST"] : ["GET","POST"];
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
    if (boite && request.headers.has("Authorization")) return refus(403,"Aucune clé d’administration sur cette route.");
    if (gestion || boite) {
      headers.set("X-Content-Type-Options","nosniff");
      if (gestion) headers.set("Vary","Origin, Authorization");
      if (request.method==="POST" && !/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(request.headers.get("Content-Type") || ""))
        return refus(415,"Envoyez la demande au format JSON.");
    }
    if (request.method==="POST" && !/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return refus(415, "Envoyez un formulaire au format JSON.");
    }
    function ralentir() {
      headers.set("Retry-After", "60");
      return refus(429, temporaire);
    }
    try {
      let hash;
      // Les limites de lecture sont distinctes des capacités de dépôt citoyen.
      if (depot) {
        if (!(await env.ENVOIS.limit({key:"propositions"})).success) return ralentir();
      } else {
        if (!(await env.LECTURES.limit({key:route})).success) return ralentir();
        if (prive) {
          if (cleAutomate(request,env) || cleEdition(request,env)) return refus(403,"Cette clé ne donne aucun droit de relecture.");
          hash = await authentifier(request);
          if (!hash) return refus(401,"Clé de relecture requise.");
          const limite = route==="/api/acces" && request.method==="POST" ? env.CAMPAGNE : env.ENVOIS;
          if (!(await limite.limit({key:route+"/"+hash})).success) return ralentir();
        } else if (!boite && request.method==="POST" && !(await env.ENVOIS.limit({key:route})).success) {
          return ralentir();
        }
      }
      let data;
      if (request.method==="POST") {
        const { contenu, erreur } = await lire(request,boite || gestion ? 8192 : MAX_OCTETS);
        if (erreur) return refus(erreur, erreur===413 ? tropLong : "Formulaire illisible.");
        data = contenu;
      }
      if (gestion || boite) {
        const resultat = gestion ? await droits(env.DB,hash,request.method,data,resume) : await confidentialite(data,env);
        if (resume && resultat.ok) {
          try { await minimiser(env.DB); }
          catch { headers.set("X-Entretien","a-reprendre"); }
          headers.set("Access-Control-Expose-Headers","X-Entretien");
        }
        headers.forEach((v,k)=>resultat.headers.set(k,v));
        if (resultat.status===429) resultat.headers.set("Retry-After","60");
        return resultat;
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
      // Les missions et les fiches changent entre deux déploiements. Une référence
      // disparue ou trop récente ne fait jamais perdre une pièce.
      if (mission!=="" && !formatMission(mission)) return refus(400,"Mission inconnue. Actualisez la liste des missions.");
      const idSaisi=typeof formulaire.fiche==="string" ? formulaire.fiche.trim() : "";
      const cible=!idSaisi ? undefined : Object.hasOwn(fiches,idSaisi) ? fiches[idSaisi] :
        Object.hasOwn(contrats,idSaisi) ? contrats[idSaisi] : await chercherReference(idSaisi,transition(env)).catch(()=>undefined);
      if (idSaisi && !cible) delete formulaire.fiche;
      const p = validerFormulaire(formulaire,()=>cible);
      if (typeof p === "string") return refus(400,p);
      const erreur = verifierDepot(p);
      if (erreur) return refus(400,erreur);
      if (!(await env.CAMPAGNE.limit({key:(p.code || p.fiche)+"/"+p.annee})).success) return ralentir();
      const recu = await recevoir(env.DB,p,mission,automateActif(env));
      if (!recu) {
        headers.set("Retry-After","600");
        return refus(429,"Capacité de relecture temporairement atteinte. Conservez votre brouillon et réessayez plus tard.");
      }
      return repondre(recu.deja_recue ? 200 : 201,recu);
    } catch {
      return refus(503, "Opération non confirmée. Réessayez plus tard.");
    }
  }
};
