import { readFile, realpath } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { deposer, repertoire } from "./redaction.mjs";

const types = { ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".webmanifest":"application/manifest+json",
  ".jpg":"image/jpeg", ".xml":"application/xml; charset=utf-8", ".txt":"text/plain; charset=utf-8",
  ".js":"text/javascript; charset=utf-8", ".mjs":"text/javascript; charset=utf-8", ".json":"application/json", ".geojson":"application/geo+json",
  ".svg":"image/svg+xml", ".avif":"image/avif", ".webp":"image/webp", ".png":"image/png", ".woff2":"font/woff2",
  ".csv":"text/csv; charset=utf-8", ".zip":"application/zip", ".md":"text/plain; charset=utf-8" };

async function fichierPublic(route, head) {
  if (route === "/") route = "/index.html";
  const type = types[extname(route)];
  if (type && !route.includes("\\") && !route.includes("\0")) {
    const chemin = await realpath(resolve(repertoire, "." + route)).catch(() => "");
    if (chemin.startsWith(repertoire + sep)) {
      if (route === "/configuration.json") {
        const configuration = JSON.parse(await readFile(chemin, "utf8"));
        return Response.json({ ...configuration, depot: "./api/propositions" }, { headers: { "Cache-Control":"no-store" } });
      }
      return new Response(head ? null : await readFile(chemin), {
        headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" },
      });
    }
  }
  return new Response("Ressource introuvable", { status: 404 });
}

export function application(db, origine = process.env.PANIER_ORIGINE || "") {
  const volumes = new Map();
  return async (request, adresse = "local") => {
    const url = new URL(request.url);
    let route;
    try { route = decodeURIComponent(url.pathname); }
    catch { return new Response(null, {status:400}); }
    if (route !== "/api/propositions") {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status:405 });
      return fichierPublic(route, request.method === "HEAD");
    }
    const source = request.headers.get("origin");
    const headers = { "Cache-Control": "private, no-store", "Vary": "Origin" };
    const reponse = (message, status) => Response.json({ message }, { status, headers });
    if (source && origine && source === origine) {
      headers["Access-Control-Allow-Origin"] = origine;
      headers["Access-Control-Allow-Headers"] = "Content-Type";
      headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    } else if (request.headers.get("sec-fetch-site") === "cross-site" || (source && source !== url.origin)) {
      return reponse("Origine non autorisée.", 403);
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return reponse("Méthode non autorisée.", 405);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || ""))
      return reponse("JSON attendu.", 415);
    if (Number(request.headers.get("content-length")) > 12000) return reponse("Proposition trop longue.", 413);
    const maintenant = Date.now();
    for (const [cle, valeur] of volumes) if (valeur.expire <= maintenant) volumes.delete(cle);
    const compteur = volumes.get(adresse) || { n: 0, expire: maintenant + 3600000 };
    if (++compteur.n > 15) return reponse("Limite atteinte. Réessayez plus tard.", 429);
    volumes.set(adresse, compteur);
    let objet;
    try {
      const corps = await request.arrayBuffer();
      if (corps.byteLength > 12000) return reponse("Proposition trop longue.", 413);
      objet = JSON.parse(new TextDecoder().decode(corps));
    } catch { return reponse("Fichier illisible.", 400); }
    const { status, body } = await deposer(db, objet);
    return Response.json(body, { status, headers });
  };
}
