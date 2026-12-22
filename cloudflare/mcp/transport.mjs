// Streamable HTTP sans session. Le point d’entrée vérifie l’origine et les quotas.
// https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
const moderne = "2026-07-28";
const anciennes = ["2025-11-25", "2025-06-18", "2025-03-26"];
const versions = [moderne, ...anciennes];
const serveur = {
  name: "colis-noel-retraites", version: "1.1.0", title: "Les colis de Noël des aînés",
  websiteUrl: "https://colisnoelretraites.fr/missions.html",
};
const versionMeta = "io.modelcontextprotocol/protocolVersion";
const capacitesMeta = "io.modelcontextprotocol/clientCapabilities";
const infoMeta = "io.modelcontextprotocol/clientInfo";
const reponseMeta = { "io.modelcontextprotocol/serverInfo": serveur };
// La version 2026-07-28 exige ces deux champs sur la découverte et la liste des
// outils. Un client strict refuse la liste sans eux. Contenu public et fixe
// entre deux déploiements, donc réutilisable cinq minutes.
const validite = { ttlMs: 300_000, cacheScope: "public" };
const objet = v => v !== null && typeof v === "object" && !Array.isArray(v);
const seulement = (v, champs) => Object.keys(v).every(c => champs.includes(c));
const identifiant = id => Number.isSafeInteger(id) ||
  (typeof id === "string" && id.length <= 256 && !/[\x00-\x1f\x7f]/.test(id));

// Le serveur n’accepte que ses propres schémas plats de primitives. Une clé
// inconnue ou un type non géré ne doit jamais pouvoir atteindre un dépôt.
function verifier(schema, args) {
  const champs = schema.properties;
  for (const nom of schema.required || []) {
    if (!Object.hasOwn(args, nom)) return "Champ obligatoire manquant — " + nom + ".";
  }
  for (const [nom, valeur] of Object.entries(args)) {
    if (!Object.hasOwn(champs, nom)) return "Champ inconnu. Consultez la description de l’outil.";
    const regle = champs[nom];
    let valide = false;
    if (regle.type === "string" && typeof valeur === "string") {
      const taille = [...valeur].length;
      valide = taille >= (regle.minLength ?? 0) && taille <= (regle.maxLength ?? Infinity) &&
        (!regle.pattern || new RegExp(regle.pattern, "u").test(valeur));
    } else if (regle.type === "integer") {
      valide = Number.isSafeInteger(valeur) &&
        valeur >= (regle.minimum ?? -Infinity) && valeur <= (regle.maximum ?? Infinity);
    } else if (regle.type === "boolean") {
      valide = typeof valeur === "boolean";
    }
    if (!valide || (regle.enum && !regle.enum.includes(valeur))) {
      return "Valeur invalide pour le champ « " + nom + " ».";
    }
  }
}

function nomEntete(texte) {
  if (!texte?.startsWith("=?base64?") || !texte.endsWith("?=")) return texte;
  try {
    const octets = Uint8Array.from(atob(texte.slice(9, -2)), c => c.charCodeAt(0));
    return new TextDecoder("utf-8", {fatal:true}).decode(octets);
  } catch { return null; }
}

function accepteJSON(accept) {
  if (!accept) return true;
  return accept.split(",").some(partie => {
    const [type, ...parametres] = partie.trim().toLowerCase().split(";");
    return ["*/*", "application/*", "application/json"].includes(type.trim()) &&
      !parametres.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
}

// Une erreur de l’outil peut contenir des détails privés. Seules les
// indications de reprise prévues par le contrat sont transmises au client.
const motifs = new Set(["capacite","source","piece","campagne","reservation","indisponible","debit","file","mission"]);
function refus({erreur,motif,reessayer,delai_secondes}) {
  if (typeof erreur !== "string" || !erreur || erreur.length > 512 ||
      /[\x00-\x1f\x7f<>@]|https?:\/\/|[a-f0-9]{64}/i.test(erreur)) throw new Error();
  const sortie = {content:[{type:"text",text:erreur}],isError:true};
  if (motif === undefined && reessayer === undefined && delai_secondes === undefined) return sortie;
  if (!motifs.has(motif) || typeof reessayer !== "boolean") throw new Error();
  sortie.structuredContent = {erreur,motif,reessayer};
  if (reessayer) {
    if (motif === "reservation" || motif === "mission" || !Number.isSafeInteger(delai_secondes) ||
        delai_secondes < 1 || delai_secondes > 86400) throw new Error();
    sortie.structuredContent.delai_secondes = delai_secondes;
    // Certaines applications ne montrent que content au modèle.
    const unite = delai_secondes === 1 ? "seconde" : "secondes";
    sortie.content[0].text += " Attendez au moins " + delai_secondes + " " + unite + " avant une reprise (reessayer=true).";
  } else {
    sortie.content[0].text += " Ne relancez pas automatiquement.";
  }
  return sortie;
}

export async function transporter(request, {outils, appeler, instructions, lire}) {
  if (request.method !== "POST") return new Response(null, {status:405, headers:{Allow:"POST"}});
  const h = request.headers;
  if (!/^application\/json(?:\s*;|$)/i.test(h.get("Content-Type") || "")) return new Response(null, {status:415});
  if (!accepteJSON(h.get("Accept"))) return new Response(null, {status:406});

  let id;
  const erreur = (code, message, status = 200, data) =>
    Response.json({jsonrpc:"2.0", id, error:{code, message, data}}, {status});
  const invalide = () => erreur(-32600, "Requête JSON-RPC invalide.", 400);
  const parametres = () => erreur(-32602, "Paramètres MCP invalides.", 400);
  const incoherent = () => erreur(-32020, "En-têtes MCP manquants ou incohérents.", 400);
  try {
    const {contenu:rpc, erreur:e} = await lire(request, 12_000);
    if (e === 413) return erreur(-32600, "Requête trop volumineuse.", 413);
    if (e) return erreur(-32700, "JSON illisible.", 400);
    if (!objet(rpc) || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string" ||
        !rpc.method || !seulement(rpc, ["jsonrpc", "id", "method", "params"])) return invalide();
    const {method, params:p = {}} = rpc;
    if (rpc.id === undefined) {
      // Ne jamais exécuter un appel d’outil comme notification.
      const accepte = method.startsWith("notifications/") && objet(p);
      return new Response(null, {status:accepte ? 202 : 400});
    }
    if (!identifiant(rpc.id)) return invalide();
    id = rpc.id;
    if (!objet(p) || (p._meta !== undefined && !objet(p._meta))) return parametres();

    const version = h.get("MCP-Protocol-Version");
    const corps = p._meta?.[versionMeta];
    const actuel = version === moderne || corps !== undefined || method === "server/discover";
    if (corps !== undefined && typeof corps !== "string") return parametres();
    if (corps !== undefined && corps !== version) return incoherent();
    if (version !== null && !versions.includes(version)) {
      const requested = /^\d{4}-\d{2}-\d{2}$/.test(version) ? version : undefined;
      return erreur(-32022, "Version MCP non prise en charge.", 400, {supported:versions, requested});
    }
    if (actuel && (corps !== moderne || !objet(p._meta?.[capacitesMeta]) ||
        (p._meta[infoMeta] !== undefined && !objet(p._meta[infoMeta])))) return parametres();
    const methode = h.get("Mcp-Method");
    if ((actuel || methode !== null) && methode !== method) return incoherent();
    const nom = h.get("Mcp-Name");
    if (method === "tools/call" && (actuel || nom !== null) &&
        (nom === null || nomEntete(nom) !== p.name)) return incoherent();

    const resultat = valeur => Response.json({
      jsonrpc:"2.0", id,
      result: actuel ? {...valeur, resultType:"complete", _meta:reponseMeta} : valeur,
    });
    const capacites = {capabilities:{tools:{listChanged:false}}, instructions};
    if (method === "server/discover") return resultat({...capacites, ...validite, supportedVersions:versions});
    if (method === "initialize" && !actuel) {
      if (typeof p.protocolVersion !== "string" || !p.protocolVersion ||
          (p.clientInfo !== undefined && !objet(p.clientInfo)) ||
          (p.capabilities !== undefined && !objet(p.capabilities))) return parametres();
      const protocolVersion = anciennes.includes(p.protocolVersion) ? p.protocolVersion : anciennes[0];
      return resultat({...capacites, protocolVersion, serverInfo:serveur});
    }
    if (method === "ping") return resultat({});
    if (method === "tools/list") {
      if (p.cursor !== undefined && p.cursor !== "") return parametres();
      return resultat({tools:outils, ...(actuel && validite)});
    }
    if (method !== "tools/call") return erreur(-32601, "Méthode MCP inconnue.", actuel ? 404 : 200);
    const {name, arguments:args = {}} = p;
    if (typeof name !== "string" || !objet(args) ||
        !seulement(p, ["name","arguments","_meta"])) return parametres();
    const outil = outils.find(outil => outil.name === name);
    if (!outil) return erreur(-32602, "Outil inconnu.");
    const message = verifier(outil.inputSchema, args);
    if (message) return resultat(refus({erreur:message}));
    const valeur = await appeler(name, args);
    if (!objet(valeur)) throw new Error();
    if (Object.hasOwn(valeur,"erreur")) return resultat(refus(valeur));
    return resultat({content:[{type:"text", text:JSON.stringify(valeur)}], structuredContent:valeur, isError:false});
  } catch {
    // Les erreurs internes peuvent contenir des détails du stockage ou du réseau.
    return erreur(-32603, "Résultat incertain. Conservez le brouillon. Ne relancez pas automatiquement.");
  }
}
