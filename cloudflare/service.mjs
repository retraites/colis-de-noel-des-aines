import { WorkerEntrypoint } from "cloudflare:workers";
import { traiter } from "./relais-mcp.mjs";
export { default } from "./worker.mjs";

// Cette classe nommée est uniquement accessible par liaison de service Cloudflare.
// Le point d’entrée HTTP historique conserve ses propres règles d’origine et ses clés.
export class RelaisAgents extends WorkerEntrypoint {
  async executer(action, demande) {
    try { return await traiter(this.env,action,demande); }
    catch { return {erreur:"Service de contribution temporairement indisponible."}; }
  }
}
