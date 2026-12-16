import { createServer } from "node:http";
import { ouvrir } from "./redaction.mjs";
import { application } from "./http.mjs";

const db = ouvrir();
const traiter = application(db);
const serveur = createServer(async (req, res) => {
  try {
    let taille = 0;
    const parties = [];
    for await (const partie of req) {
      taille += partie.length;
      if (taille > 12000) { res.writeHead(413); res.end(); return; }
      parties.push(partie);
    }
    const methode = req.method || "GET";
    const domaine = process.env.PANIER_URL || "http://" + (req.headers.host || "localhost");
    const url = new URL(domaine);
    if (!req.url?.startsWith("/") || req.url.startsWith("//")) { res.writeHead(400); res.end(); return; }
    const request = new Request(url.origin + req.url, {
      method: methode, headers: req.headers,
      body: ["GET", "HEAD"].includes(methode) ? undefined : Buffer.concat(parties),
    });
    const rep = await traiter(request, req.socket.remoteAddress);
    res.writeHead(rep.status, Object.fromEntries(rep.headers));
    res.end(methode === "HEAD" ? undefined : Buffer.from(await rep.arrayBuffer()));
  } catch {
    res.writeHead(500, { "Content-Type":"application/json" });
    res.end(JSON.stringify({ message: "Service momentanément indisponible." }));
  }
});
serveur.listen(Number(process.env.PORT || 8080), process.env.HOST || "127.0.0.1");
serveur.on("close", () => db.close());
