import fiches from "./.gen/fiches.json" with { type: "json" };
import { sansCoordonnees } from "./.gen/lib/source-publique.mts";

const json = (body, status=200) => Response.json(body, { status, headers:{"Cache-Control":"no-store"} });
const echec = (status, message) => json({ message }, status);
const interdit = () => echec(401, "Clé de relecture absente, invalide ou désactivée.");
const admins = () => echec(403, "Cette opération est réservée à l’administration.");

export async function authentifier(request) {
  const match = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get("Authorization") || "");
  if (!match) return null;
  return empreinteCle(match[1]);
}
async function empreinteCle(cle) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cle));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

const identite = "SELECT id,role FROM relecteurs WHERE empreinte=? AND actif=1";
const statut = "CASE WHEN p.etat='a_verifier' AND p.pour=1 AND p.contre=1 THEN 'desaccord' ELSE p.etat END";
const vues = {
  file: "p.etat='a_verifier' AND v.id IS NULL",
  attente: "p.etat='a_verifier' AND v.id IS NOT NULL",
  accords: "p.etat='retenue'",
  desaccords: "p.etat='a_verifier' AND p.pour=1 AND p.contre=1",
  classees: "p.etat='classee'",
  integrees: "p.etat='integree'",
};

// Les avis des autres ne sont jamais récupérés pendant un tour avant son propre
// vote. Seuls les administrateurs ont aussi accès aux avis des dossiers clos.
const avis = "CASE WHEN v.id IS NOT NULL OR (r.role='admin' AND p.etat<>'a_verifier') THEN (" +
  "SELECT json_group_array(json_object('relecteur',a.relecteur,'decision',a.decision," +
  "'motif',a.motif,'assiste',a.assiste,'cree',a.cree)) FROM (" +
  "SELECT * FROM journal_relecture j WHERE j.proposition=p.id AND j.tour=p.tour " +
  "AND j.decision IN ('retenir','ecarter') ORDER BY j.cree,j.rowid) a) END AS avis";
const champs = "p.id,p.commune,p.code,NULLIF(p.annee,0) AS annee,p.fiche,p.source,p.organisme,p.observations,p.cree,p.tour," +
  statut + " AS statut,v.decision AS monVote,p.pour+p.contre AS nbVotes," + avis;
const totaux = Object.entries(vues).map(([k,filtre]) => "COUNT(CASE WHEN " + filtre + " THEN 1 END) AS "+k).join(",");

function pagination(valeur, defaut, max) {
  return valeur === null ? defaut :
    /^[1-9]\d{0,6}$/.test(valeur) && Number(valeur) <= max ? Number(valeur) : 0;
}

async function consulter(db, hash, params) {
  const vue = params.get("vue") ?? "file";
  const page = pagination(params.get("page"),1,1_000_000);
  const limite = pagination(params.get("limite"),20,50);
  const commune = (params.get("commune") || "").trim();
  if (!Object.hasOwn(vues,vue) || !page || !limite || commune.length > 180) {
    return echec(400, "Vue, pagination ou commune incorrecte.");
  }
  const filtre = " FROM relecteurs r JOIN propositions p ON r.empreinte=? AND r.actif=1 " +
    "LEFT JOIN journal_relecture v ON v.proposition=p.id AND v.tour=p.tour AND v.relecteur=r.id " +
    "AND v.decision IN ('retenir','ecarter') WHERE 1=1" +
    (commune ? " AND (instr(lower(p.commune),lower(?))>0 OR instr(lower(p.code),lower(?))>0)" : "");
  const args = commune ? [hash,commune,commune] : [hash];
  // Lecture cohérente des droits, compteurs et dossiers dans un même lot D1.
  const [compte, quantites, lot] = await db.batch([
    db.prepare(identite).bind(hash),
    db.prepare("SELECT " + totaux + filtre).bind(...args),
    db.prepare("SELECT " + champs + filtre + " AND " + vues[vue] +
      " ORDER BY p.cree,p.id LIMIT ? OFFSET ?").bind(...args,limite,(page-1)*limite),
  ]);
  const moi = compte.results[0];
  if (!moi) return interdit();
  const compteurs = quantites.results[0];
  const dossiers = lot.results.map(({avis, ...d}) => {
    if (avis) d.avis = JSON.parse(avis).map(a => ({...a, assiste: !!a.assiste}));
    return d;
  });
  const total = compteurs[vue];
  return json({moi,compteurs,dossiers,vue,page,limite,total,pages:Math.max(1,Math.ceil(total/limite))});
}

const actions = {
  retenir: ["motif","assiste"],
  ecarter: ["motif","assiste"],
  integrer: ["fiche"],
  rouvrir: ["motif"]
};
function valide(obj) {
  if (!obj || typeof obj !== "object" || typeof obj.decision !== "string" ||
      !Object.hasOwn(actions,obj.decision) || typeof obj.id !== "string" ||
      !obj.id.trim() || obj.id.length>120 || (obj.tour !== undefined &&
      (!Number.isSafeInteger(obj.tour) || obj.tour<1))) return false;
  const cles = actions[obj.decision];
  if (Object.keys(obj).some(k => !["id","tour","decision", ...cles].includes(k))) return false;
  if (cles.includes("motif") && (typeof obj.motif !== "string" ||
      obj.motif.trim().length<10 || obj.motif.length>1200 || sansCoordonnees(obj.motif)!==obj.motif)) return false;
  if (cles.includes("assiste") && typeof obj.assiste !== "boolean") return false;
  if (cles.includes("fiche") && (typeof obj.fiche !== "string" || !obj.fiche ||
      obj.fiche.length>300 || !Object.hasOwn(fiches,obj.fiche))) return false;
  return true;
}

async function enregistrer(db, hash, acte) {
  const {id, decision, fiche, tour} = acte;
  const vote = decision === "retenir" || decision === "ecarter";
  const entree = crypto.randomUUID();
  const args = [entree,decision,acte.motif?.trim() || null,acte.assiste ? 1 : 0,fiche || null,Date.now(),hash,id];
  let conditions = " AND p.etat<>'integree'";
  if (tour !== undefined) {
    conditions += " AND p.tour=?";
    args.push(tour);
  }
  let maj;
  const changements = [];
  if (vote) {
    conditions += " AND p.etat='a_verifier' AND p.pour+p.contre<3 " +
      "AND NOT EXISTS (SELECT 1 FROM journal_relecture j WHERE j.proposition=p.id " +
      "AND j.tour=p.tour AND j.relecteur=r.id AND j.decision IN ('retenir','ecarter'))";
    maj = decision === "retenir"
      ? "pour=pour+1, etat=CASE WHEN pour=1 THEN 'retenue' ELSE 'a_verifier' END"
      : "contre=contre+1, etat=CASE WHEN contre=1 THEN 'classee' ELSE 'a_verifier' END";
  } else if (decision === "integrer") {
    const cible = fiches[fiche];
    conditions += " AND r.role='admin' AND p.etat='retenue' AND p.pour=2 AND (p.annee=0 OR p.annee=?) ";
    args.push(cible.year);
    if (cible.code && /^(?:\d{5}|2[AB]\d{3})$/.test(cible.code)) {
      conditions += "AND p.code=?";
      args.push(cible.code);
    } else {
      // Un territoire sans code communal doit garder le lien d’origine.
      conditions += "AND p.code IS NULL AND p.commune=? AND p.fiche=?";
      args.push(cible.city,fiche);
    }
    maj = "etat='integree', fiche=?";
    changements.push(fiche);
  } else {
    conditions += " AND r.role='admin' AND (p.etat<>'a_verifier' OR p.pour+p.contre>0)";
    maj = "tour=tour+1, pour=0, contre=0, etat='a_verifier'";
  }

  // Toutes les préconditions de l'action sont vérifiées dans l'INSERT, pas dans
  // une lecture préalable. La mise à jour dépend de l'UUID généré par le serveur
  // pour cette seule décision. D1 annule le lot entier en cas d'erreur.
  const [compte, , , fin] = await db.batch([
    db.prepare(identite).bind(hash),
    db.prepare("INSERT INTO journal_relecture(id,proposition,tour,relecteur,decision,motif,assiste,fiche,cree,avant) " +
      "SELECT ?,p.id,p.tour,r.id,?,?,?,?,?," + statut +
      " FROM propositions p JOIN relecteurs r ON r.empreinte=? AND r.actif=1 WHERE p.id=?" +
      conditions).bind(...args),
    db.prepare("UPDATE propositions SET " + maj +
      " WHERE id=? AND EXISTS (SELECT 1 FROM journal_relecture WHERE id=? AND proposition=propositions.id)")
      .bind(...changements,id,entree),
    db.prepare("SELECT " + statut + " AS statut, p.tour, j.id AS recu FROM propositions p " +
      "LEFT JOIN journal_relecture j ON j.id=? AND j.proposition=p.id WHERE p.id=?").bind(entree,id),
  ]);
  const moi = compte.results[0];
  if (!moi) return interdit();
  if (!vote && moi.role!=="admin") return admins();
  const dossier = fin.results[0];
  if (!dossier) return echec(404, "Dossier introuvable.");
  if (!dossier.recu) {
    if (tour !== undefined && tour !== dossier.tour) return echec(409, "Un nouveau tour de relecture a commencé. Actualisez la file.");
    if (dossier.statut === "integree") return echec(409, "Cette proposition est déjà intégrée.");
    if (vote) return echec(409, "Avis déjà déposé ou relecture terminée. Actualisez la file.");
    if (decision === "integrer") return echec(409, "Il faut deux avis favorables et une fiche de la même commune et de la même année.");
    return echec(409, "Ce dossier attend déjà son premier avis.");
  }
  return json({ id, statut:dossier.statut, decision, tour:dossier.tour });
}

export async function relecture(request, env) {
  try {
    const url = new URL(request.url);
    if (url.pathname !== "/api/relecture") return echec(404, "Adresse inconnue.");
    const hash = await authentifier(request);
    if (!hash) return interdit();
    const params = url.searchParams;
    if ([...params.keys()].some(k => !["vue","commune","page","limite"].includes(k) ||
        params.getAll(k).length!==1)) return echec(400, "Paramètres non reconnus.");
    if (request.method === "GET") return await consulter(env.DB,hash,params);
    if (request.method !== "POST") return echec(405, "Utilisez GET ou POST.");
    if (url.search) return echec(400, "Envoyez la décision uniquement dans le formulaire.");
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
      return echec(415, "Envoyez la décision au format JSON.");
    }
    const acte = await request.json().catch(() => null);
    if (!valide(acte)) return echec(400, "Vérifiez la décision, la fiche et le motif de 10 à 1 200 caractères, sans coordonnées personnelles.");
    return await enregistrer(env.DB,hash,acte);
  } catch {
    return echec(503, "Relecture momentanément indisponible. Actualisez la file avant de réessayer.");
  }
}

// Une seule création par pseudonyme. Le retrait est définitif dans cette API.
export async function acces(request,env) {
  try {
    const url = new URL(request.url);
    if (url.pathname !== "/api/acces" || url.search) return echec(400,"Adresse incorrecte.");
    const hash = await authentifier(request);
    if (!hash) return interdit();
    const db = env.DB;
    const qui = db.prepare(identite).bind(hash);
    const autorise = "EXISTS (SELECT 1 FROM relecteurs a WHERE a.empreinte=? AND a.actif=1 AND a.role='admin')";
    if (request.method === "GET") {
      const [moi,liste] = await db.batch([qui,
        db.prepare("SELECT id,role,actif,cree FROM relecteurs WHERE " + autorise + " ORDER BY cree,id").bind(hash)
      ]);
      if (!moi.results.length) return interdit();
      if (moi.results[0].role!=="admin") return admins();
      return json({membres:liste.results.map(m=>({...m,actif:!!m.actif}))});
    }
    if (request.method !== "POST") return echec(405,"Utilisez GET ou POST.");
    const p = await request.json().catch(()=>null);
    if (!p || typeof p.id!=="string" || !/^[a-z0-9][a-z0-9_-]{2,39}$/i.test(p.id) ||
        !["creer","revoquer"].includes(p.action) || Object.keys(p).some(k=>!["action","id"].includes(k))) {
      return echec(400,"Indiquez un pseudonyme de 3 à 40 caractères, lettres sans accent, chiffres, tirets ou soulignés.");
    }
    const creer = p.action==="creer";
    const cle = creer ? Array.from(crypto.getRandomValues(new Uint8Array(32)), b=>b.toString(16).padStart(2,"0")).join("") : null;
    const requete = creer
      ? db.prepare("INSERT INTO relecteurs (id,empreinte,role,actif,cree) SELECT ?,?,'relecteur',1,? WHERE " +
        autorise + " AND NOT EXISTS (SELECT 1 FROM relecteurs WHERE id=? COLLATE NOCASE) " +
        "ON CONFLICT DO NOTHING RETURNING id").bind(p.id,await empreinteCle(cle),Date.now(),hash,p.id)
      : db.prepare("UPDATE relecteurs SET actif=0 WHERE id=? AND role='relecteur' AND actif=1 AND " +
        autorise + " RETURNING id").bind(p.id,hash);
    const [moi,resultat] = await db.batch([qui,requete]);
    if (!moi.results.length) return interdit();
    if (moi.results[0].role!=="admin") return admins();
    if (!resultat.results.length) return echec(409,creer ? "Ce pseudonyme est déjà utilisé." : "Aucun accès de relecteur actif à révoquer.");
    return json(creer ? {id:p.id,cle} : {id:p.id,actif:false});
  } catch {
    return echec(503,"Gestion des accès momentanément indisponible.");
  }
}
