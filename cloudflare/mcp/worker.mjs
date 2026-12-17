import { SITE } from "../origines.mjs";
import { lire } from "../lire-corps.mjs";
import { transporter } from "./transport.mjs";
import { outils, appeler, instructions } from "./outils.mjs";

const hote = "https://mcp.colisnoelretraites.fr";
const secours = "https://colis-mcp.collectif-colis-aines.workers.dev";
const origines = new Set([hote,secours,SITE]);
const entetes = "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name";
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const headers = new Headers({"Cache-Control":"no-store", Vary:"Origin",
      "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"});
    const vide = status => new Response(null,{status,headers});
    // Les clients serveur n’envoient généralement aucune origine. Pour le Web,
    // aucun joker, aucune origine opaque ou locale et aucune session acceptée.
    if (![hote,secours].includes(url.origin) || (origin!==null && !origines.has(origin))) return vide(403);
    if (/[?#]/.test(request.url)) return vide(400);
    if (url.pathname==="/" && request.method==="GET") {
      headers.set("Location",SITE+"/missions.html#mcp");
      return vide(302);
    }
    if (url.pathname!=="/mcp") return vide(404);
    if (request.headers.has("Authorization") || request.headers.has("Mcp-Session-Id")) return vide(400);
    if (origin) headers.set("Access-Control-Allow-Origin",origin);
    if (request.method==="OPTIONS") {
      if (!origin || request.headers.get("Access-Control-Request-Method")!=="POST") return vide(403);
      headers.set("Access-Control-Allow-Methods","POST");
      headers.set("Access-Control-Allow-Headers",entetes);
      return vide(204);
    }
    try {
      if (!(await env.REQUETES.limit({key:"mcp"})).success) {
        headers.set("Retry-After","60");
        return vide(429);
      }
      const rep = await transporter(request,{outils,instructions,lire,appeler:(nom,p)=>appeler(env,nom,p)});
      rep.headers.forEach((v,k)=>headers.set(k,v));
      return new Response(rep.body,{status:rep.status,headers});
    } catch { return vide(503); }
  }
};
