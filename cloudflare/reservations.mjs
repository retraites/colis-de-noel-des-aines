import missions from "./.gen/missions.json" with { type: "json" };

const ids = new Set(missions);
export const missionConnue = id => ids.has(id);
const duree = 2 * 60 * 60 * 1000;
const hex = octets => Array.from(octets,b => b.toString(16).padStart(2,"0")).join("");
const json = (contenu, status=200) => Response.json(contenu,{status,headers:{"Cache-Control":"no-store"}});
const echec = (status,message) => json({message},status);

export async function empreinte(cle) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(cle))));
}

// Seule la liaison interne peut fournir une mission vérifiée dans l’édition
// publiée après la construction de l’index statique du formulaire.
export async function reservations(request,env,agent=false) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/missions") return echec(404,"Adresse inconnue.");
  if (url.search) return echec(400,"Ne transmettez rien dans l’adresse de la requête.");
  try {
    const db = env.DB;
    if (request.method === "GET") {
      const [actives,proposees] = await db.batch([
        db.prepare("SELECT id,expiration FROM reservations WHERE expiration>? ORDER BY expiration,id").bind(Date.now()),
        db.prepare("SELECT DISTINCT m.mission FROM missions_proposees m JOIN propositions p ON p.id=m.proposition " +
          "WHERE p.etat<>? ORDER BY m.mission").bind("classee")
      ]);
      // Les pièces retirées lors d’une nouvelle édition ne sont plus proposées.
      return json({
        reservations:actives.results.filter(r => agent || ids.has(r.id)),
        proposees:proposees.results.map(r=>r.mission).filter(id => agent || missionConnue(id))
      });
    }
    if (request.method !== "POST") return echec(405,"Utilisez GET ou POST.");
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return echec(415,"Envoyez une demande au format JSON.");
    }
    const p = await request.json().catch(() => null);
    if (!p || !(agent ? typeof p.id==="string" && /^m[a-f0-9]{16}$/.test(p.id) : ids.has(p.id)) || !["reserver","liberer"].includes(p.action) ||
        Object.keys(p).some(k => !["id","action","cle"].includes(k))) {
      return echec(400,"Mission ou action inconnue. Actualisez la liste des missions.");
    }
    const {id} = p;
    if (p.action === "reserver") {
      if ("cle" in p) return echec(400,"La clé est créée lors de la réservation.");
      const cle = hex(crypto.getRandomValues(new Uint8Array(32)));
      const hash = await empreinte(cle);
      const maintenant = Date.now();
      const expiration = maintenant+duree;
      // Le nettoyage et l'attribution sont atomiques. Deux demandes concurrentes
      // ne peuvent donc pas recevoir toutes les deux une clé valide.
      const [, ajout] = await db.batch([
        db.prepare("DELETE FROM reservations WHERE expiration<=?").bind(maintenant),
        db.prepare("INSERT INTO reservations(id,empreinte,expiration) SELECT ?1,?2,?3 WHERE NOT EXISTS (" +
          "SELECT 1 FROM missions_proposees m JOIN propositions p ON p.id=m.proposition " +
          "WHERE m.mission=?1 AND p.etat<>'classee') " +
          (agent ? "AND NOT EXISTS (SELECT 1 FROM reservations LIMIT 1 OFFSET 199) " : "") +
          "ON CONFLICT(id) DO NOTHING RETURNING id").bind(id,hash,expiration)
      ]);
      if (!ajout.results.length) return echec(409,"Mission indisponible ou limite de réservations atteinte.");
      return json({id,cle,expiration});
    }
    if (typeof p.cle!=="string" || !/^[0-9a-f]{64}$/.test(p.cle)) {
      return echec(400,"La clé de réservation est absente ou invalide.");
    }
    const hash = await empreinte(p.cle);
    const [suppression] = await db.batch([
      db.prepare("DELETE FROM reservations WHERE id=? AND empreinte=? AND expiration>? RETURNING id")
        .bind(id,hash,Date.now())
    ]);
    if (!suppression.results.length) return echec(409,"La réservation a expiré ou la clé ne correspond pas.");
    return json({id,liberee:true});
  } catch {
    return echec(503,"Réservations momentanément indisponibles. Actualisez la liste avant de réessayer.");
  }
}
