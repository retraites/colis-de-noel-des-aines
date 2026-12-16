import { empreinteDepot, validerFormulaire } from "./.gen/lib/depot.mts";
import { sansCoordonnees } from "./.gen/lib/source-publique.mts";
import fiches from "./.gen/fiches.json" with { type: "json" };

const MAX_OCTETS = 12_000;
const tropLong = "Le formulaire dépasse la taille maximale autorisée.";
const temporaire = "Trop de propositions en peu de temps. Réessayez dans une minute.";

// La taille annoncée est facultative. Limiter aussi la lecture effective du flux.
async function lire(request) {
  if (Number(request.headers.get("content-length")) > MAX_OCTETS) return { erreur: 413 };
  if (!request.body) return { erreur: 400 };
  const reader = request.body.getReader();
  const data = new Uint8Array(MAX_OCTETS);
  let longueur = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (longueur + value.byteLength > MAX_OCTETS) {
        await reader.cancel().catch(() => {});
        return { erreur: 413 };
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

async function recevoir(db, p) {
  // La contrainte UNIQUE et le lot transactionnel évitent une double inscription
  // si deux envois identiques arrivent ensemble. Aucun identifiant de visiteur.
  const hash = await empreinteDepot(p);
  const id = crypto.randomUUID();
  const [, lecture] = await db.batch([
    db.prepare(
      "INSERT INTO propositions (id,empreinte,code,commune,annee,organisme,source,observations,fiche,cree) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(empreinte) DO NOTHING"
    ).bind(id,hash,p.code,p.commune,p.annee,p.organisme,p.source,p.observations,p.fiche || null,Date.now()),
    db.prepare("SELECT id FROM propositions WHERE empreinte = ?").bind(hash)
  ]);
  const recu = lecture.results[0].id;
  // Ne jamais divulguer les décisions internes ni le contenu d'un autre envoi.
  return { id: recu, deja_recue: recu !== id, commune: p.commune, annee: p.annee, etat: "a_verifier" };
}

export default {
  async fetch(request, env) {
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
    const repondre = (status, body) => Response.json(body, { status, headers });
    const refus = (status, message) => repondre(status, { message });
    const url = new URL(request.url);
    if (url.pathname !== "/api/propositions" || url.search) return refus(404, "Adresse inconnue.");
    if (!env.ORIGINE || request.headers.get("Origin") !== env.ORIGINE) return refus(403, "Origine refusée.");
    headers.set("Access-Control-Allow-Origin", env.ORIGINE);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    if (request.method === "OPTIONS") {
      if (request.headers.get("Access-Control-Request-Method") !== "POST") return refus(405, "Envoi POST uniquement.");
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      headers.set("Allow", "POST, OPTIONS");
      return refus(405, "Envoi POST uniquement.");
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return refus(415, "Envoyez un formulaire au format JSON.");
    }
    function ralentir() {
      headers.set("Retry-After", "60");
      return refus(429, temporaire);
    }
    try {
      // Les compteurs utilisent des clés collectives. Aucune adresse IP n'est lue.
      if (!(await env.ENVOIS.limit({ key: "propositions" })).success) return ralentir();
      const { contenu, erreur } = await lire(request);
      if (erreur) return refus(erreur, erreur === 413 ? tropLong : "Formulaire illisible.");
      const p = validerFormulaire(contenu, id => Object.hasOwn(fiches, id) ? fiches[id] : undefined);
      if (typeof p === "string") return refus(400, p);
      if (coordonnees(p)) return refus(400, "Retirez les coordonnées personnelles de votre proposition.");
      if (!(await env.CAMPAGNE.limit({ key: (p.code || p.fiche) + "/" + p.annee })).success) return ralentir();
      const recu = await recevoir(env.DB, p);
      return repondre(recu.deja_recue ? 200 : 201, recu);
    } catch {
      return refus(503, "Réception non confirmée. Conservez votre brouillon et réessayez plus tard.");
    }
  }
};
