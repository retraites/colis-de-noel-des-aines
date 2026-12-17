// Pour les agents qui peuvent exécuter un client MCP en JavaScript.
// Les clés et le brouillon restent dans l'appelant, sans fichier ni journal.
import { setTimeout as patienter } from "node:timers/promises";

const temporaires = new Set(["capacite","source","piece","campagne","indisponible","file","debit"]);

export async function proposerAvecReprises(client, piece, {
  autorise, expiration, signal, attendre = patienter
} = {}) {
  if (typeof autorise !== "function" || piece?.confirmer !== true)
    throw new TypeError("Mandat explicite et confirmation requis.");
  const demande = Object.freeze(structuredClone(piece));
  const fin = demande.mission ? Date.parse(expiration) : Infinity;
  if (demande.mission && (!demande.cle || !Number.isFinite(fin)))
    throw new TypeError("Clé et date d’expiration de la réservation requises.");
  let reponse;
  for (let essai=0; essai<=3; essai++) {
    signal?.throwIfAborted();
    if (await autorise() !== true) throw new Error("Autorisation absente ou retirée.");
    signal?.throwIfAborted();
    if (Date.now()>=fin) throw new Error("Réservation expirée. Conservez votre brouillon.");
    // Une exception réseau laisse le résultat incertain. La transmettre sans renvoi.
    reponse = await client.callTool({name:"proposer_preuve", arguments:{...demande}});
    const r = reponse?.structuredContent;
    if (essai===3 || reponse?.isError!==true || r?.reessayer!==true ||
        !temporaires.has(r.motif) || "deposee" in r || "statut" in r || "cle_suivi" in r ||
        !Number.isSafeInteger(r.delai_secondes) || r.delai_secondes<1 || r.delai_secondes>86400)
      return reponse;
    const ms = r.delai_secondes*1000 + Math.floor(Math.random()*2000);
    if (Date.now()+ms+5000>=fin) return reponse;
    await attendre(ms,undefined,{signal});
  }
  return reponse;
}
