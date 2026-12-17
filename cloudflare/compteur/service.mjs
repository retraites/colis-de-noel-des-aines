// Ce Worker n’a accès qu’à la base des totaux. Ne jamais journaliser la requête.
const site = "https://colisnoelretraites.fr";
const hote = "https://colis-visites.collectif-colis-aines.workers.dev";
const calendrier = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Paris", year:"numeric",month:"2-digit",day:"2-digit"});
export const jourParis = instant => calendrier.format(instant);
export const seuil = jour => new Date(Date.parse(jour) - 89*86400000).toISOString().slice(0,10);

const protections = {
  "Cache-Control":"private, no-store, max-age=0",
  "Referrer-Policy":"no-referrer",
  "X-Robots-Tag":"noindex, nofollow, noarchive",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY",
  "Cross-Origin-Resource-Policy":"same-origin",
  "Permissions-Policy":"camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};
const retour = (status, contenu=null, entetes={}) => new Response(contenu,{status,headers:{...protections,...entetes}});
const publicSeul = {"Access-Control-Allow-Origin":site,"Vary":"Origin","Cross-Origin-Resource-Policy":"cross-origin"};

async function autorise(entete, empreinte) {
  if (!/^[0-9a-f]{64}$/.test(empreinte || "") || !/^Bearer [0-9a-f]{64}$/.test(entete || "")) return false;
  const somme = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(entete.slice(7)));
  const octets = new Uint8Array(somme);
  let ecart = 0;
  for (let i=0;i<32;i++) ecart |= octets[i] ^ parseInt(empreinte.slice(2*i,2*i+2),16);
  return ecart === 0;
}

export async function nettoyer(env,instant) {
  await env.COMPTEUR.prepare("DELETE FROM frequentation WHERE jour < ?").bind(seuil(jourParis(instant))).run();
}

export async function servir(req,env,html,instant=Date.now()) {
  try {
    const url = new URL(req.url);
    if (url.origin !== hote || url.search || url.hash) return retour(404);
    if (url.pathname === "/tableau" && req.method==="GET") {
      const nonce = crypto.randomUUID().replaceAll("-","");
      return retour(200,html.replaceAll("__NONCE__",nonce),{
        "Content-Type":"text/html; charset=utf-8",
        "Content-Security-Policy":protections["Content-Security-Policy"]+
          "; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; connect-src 'self'; img-src data:"
      });
    }
    if(req.method!=="POST" || (req.headers.get("content-length")||"0")!=="0")
      return retour(404);
    // Workers peut représenter un POST vide par un flux déjà terminé.
    // Refuser tout contenu dès le premier bloc, sans le décoder ni le stocker.
    if(req.body) {
      const lecteur=req.body.getReader();
      if(!(await lecteur.read()).done) {
        await lecteur.cancel();
        return retour(404);
      }
    }
    const jour = jourParis(instant);
    if(url.pathname==="/entree") {
      if(req.headers.get("origin")!==site || req.headers.has("authorization") ||
         req.headers.has("cookie") || req.headers.has("referer") || req.headers.has("content-type")) return retour(403);
      if(req.headers.get("DNT")==="1" || req.headers.get("Sec-GPC")==="1") return retour(204,null,publicSeul);
      // Limite commune à tous les visiteurs du point de présence, sans clé par personne.
      if (!(await env.ENTREES.limit({key:"total"})).success) return retour(204,null,publicSeul);
      await env.COMPTEUR.prepare(
        "INSERT INTO frequentation(jour,visites) VALUES (?,1) ON CONFLICT(jour) DO UPDATE SET visites=visites+1 WHERE visites<50000"
      ).bind(jour).run();
      return retour(204,null,publicSeul);
    }
    if(url.pathname!=="/bilan") return retour(404);
    if(req.headers.get("origin")!==hote || req.headers.has("cookie")) return retour(403);
    if(!(await env.OUVERTURES.limit({key:"tableau"})).success) return retour(429);
    if(!await autorise(req.headers.get("authorization"),env.EMPREINTE_TABLEAU)) return retour(401);
    const {results}=await env.COMPTEUR.prepare(
      "SELECT jour, visites FROM frequentation WHERE jour BETWEEN ? AND ? ORDER BY jour DESC LIMIT 90"
    ).bind(seuil(jour),jour).all();
    return retour(200,JSON.stringify({jour,jours:results}),{"Content-Type":"application/json; charset=utf-8"});
  } catch {
    return retour(503);
  }
}
