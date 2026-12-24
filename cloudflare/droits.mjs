// Canal indépendant. Ni la référence d'une contribution ni une clé de
// relecture ne servent à retrouver une correspondance confidentielle.
const motifs = new Set(["acces","rectification","effacement","opposition","limitation","autre"]);
const jour = 86_400_000;
const retention = 90 * jour;
const admin = "EXISTS (SELECT 1 FROM relecteurs WHERE empreinte=? AND actif=1 AND role='admin')";
const expiration = "DELETE FROM demandes_droits WHERE expiration>0 AND expiration<=?";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const consigne = "Saisissez entre 10 et 1 200 caractères de texte, sans coordonnées, lien ni clé secrète.";
const succes = () => Response.json({ok:true});
const erreur = (status,message) => Response.json({message},{status});
const introuvable = () => erreur(404,"Demande introuvable ou expirée.");
const exact = (p,cles) => p && typeof p==="object" && !Array.isArray(p) &&
  Object.keys(p).length===cles.length && cles.every(k=>Object.hasOwn(p,k));

function texte(brut) {
  if (typeof brut!=="string") return null;
  const valeur = brut.replace(/\r\n?/g,"\n").trim().normalize("NFC");
  const n = [...valeur].length;
  if (n<10 || n>1200) return null;
  // Les références UUID, dates, accents et retours à la ligne sont permis.
  const clair = valeur.normalize("NFKC");
  // Dix chiffres d'une référence ne forment pas un numéro de téléphone.
  const sansReference = clair.replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/gi,"référence");
  if (/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f@]|[a-f0-9]{64}/iu.test(clair) ||
      /(?:https?:|ftp:|mailto:|javascript:|data:text\/|www\.|\]\s*\(|<\s*\/?[a-z][^>]*>)/i.test(clair) ||
      /(?:^|[^\p{L}\d.-])(?:[\p{L}\d-]{1,63}\.)+[\p{L}]{2,63}(?![\p{L}\d-])/iu.test(clair) ||
      /(?:^|[^\d])(?:(?:\+|00)33[\s.-]?(?:\(0\))?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\d)/u.test(sansReference))
    return null;
  return valeur;
}

async function empreinte(secret) {
  const octets = new TextEncoder().encode("confidentialite-v1\0"+secret);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",octets));
  return Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
}

// Le routeur a contrôlé l'origine, la taille et la méthode avant cet appel.
export async function confidentialite(p,env) {
  const depot = p?.action==="deposer";
  if ((!depot && p?.action!=="consulter") ||
      !exact(p,depot ? ["action","motif","message","secret"] : ["action","secret"]) ||
      typeof p.secret!=="string" || !/^[0-9a-f]{64}$/.test(p.secret))
    return erreur(400,"Vérifiez la demande et la clé de consultation.");
  // Deux compteurs indépendants, sans adresse réseau ni secret dans les clés.
  const limite = depot ? env.CAMPAGNE : env.ENVOIS;
  if (!(await limite.limit({key:"confidentialite/"+p.action})).success)
    return erreur(429,"Trop de demandes. Réessayez dans une minute.");
  const db = env.DB, hash = await empreinte(p.secret), maintenant = Date.now();
  const purge = db.prepare(expiration).bind(maintenant);
  if (!depot) {
    const [,lecture] = await db.batch([purge,db.prepare(
      "SELECT reponse,cree,expiration FROM demandes_droits WHERE empreinte=?").bind(hash)]);
    const entree = lecture.results[0];
    return entree ? Response.json(entree) : introuvable();
  }
  const message = texte(p.message);
  if (!motifs.has(p.motif) || !message) return erreur(400,consigne);
  // Les plafonds ne comptent que les écritures. Un réessai, même concurrent,
  // rend le même accusé et ne prolonge jamais le délai d'une réponse.
  const [,,lecture] = await db.batch([purge,db.prepare(
    "INSERT INTO demandes_droits (id,empreinte,motif,message,cree) SELECT ?,?,?,?,? " +
    "WHERE NOT EXISTS (SELECT 1 FROM demandes_droits WHERE cree>? LIMIT 1 OFFSET 59) " +
    "AND NOT EXISTS (SELECT 1 FROM demandes_droits WHERE cree>? LIMIT 1 OFFSET 199) " +
    "ON CONFLICT(empreinte) DO NOTHING")
    .bind(crypto.randomUUID(),hash,p.motif,message,maintenant,maintenant-3_600_000,maintenant-jour),
    db.prepare("SELECT (motif=? AND message=?) AS identique FROM demandes_droits WHERE empreinte=?")
      .bind(p.motif,message,hash)]);
  const recu = lecture.results[0];
  if (!recu) return erreur(429,"Capacité temporairement atteinte. Conservez votre demande et réessayez plus tard.");
  return recu.identique ? succes() : erreur(409,"Cette clé correspond déjà à une autre demande.");
}

export async function droits(db,hash,methode,p,resume=false) {
  const qui = db.prepare("SELECT role FROM relecteurs WHERE empreinte=? AND actif=1").bind(hash);
  const maintenant = Date.now();
  const purge = db.prepare(expiration+" AND "+admin).bind(maintenant,hash);
  const requetes = [qui,purge];
  if (resume) {
    requetes.push(db.prepare("SELECT COUNT(*) AS n,MIN(cree) AS debut FROM demandes_droits " +
      "WHERE reponse IS NULL AND "+admin).bind(hash));
  } else if (methode==="GET") {
    requetes.push(db.prepare("SELECT id,motif,message,cree,reponse,expiration FROM demandes_droits WHERE " +
      admin+" ORDER BY (reponse IS NOT NULL),cree,id LIMIT 50").bind(hash));
  } else {
    const reponse = texte(p?.reponse);
    if (exact(p,["id","reponse"]) && typeof p.id==="string" && uuid.test(p.id) && reponse) {
      requetes.push(db.prepare("UPDATE demandes_droits SET reponse=?,expiration=? " +
        "WHERE id=? AND reponse IS NULL AND "+admin).bind(reponse,maintenant+retention,p.id,hash),
        db.prepare("SELECT (reponse=?) AS identique FROM demandes_droits WHERE id=? AND "+admin)
          .bind(reponse,p.id,hash));
    }
  }
  // Vérifier le rôle dans la transaction ET dans chaque requête pour
  // qu'aucune donnée ne soit lue ni modifiée après une révocation.
  const [moi,,liste,lecture] = await db.batch(requetes);
  if (!moi.results.length) return erreur(401,"Clé absente, invalide ou désactivée.");
  if (moi.results[0].role!=="admin") return erreur(403,"Accès réservé à l’administration.");
  if (resume) {
    const {n,debut} = liste.results[0];
    return Response.json({enAttente:n,ancienneteJours:n ? Math.max(0,Math.floor((maintenant-debut)/jour)) : null});
  }
  if (methode==="GET") return Response.json({demandes:liste.results});
  if (!lecture) return erreur(400,consigne);
  const recu = lecture.results[0];
  if (!recu) return introuvable();
  return recu.identique ? succes() : erreur(409,"Une réponse définitive a déjà été donnée.");
}
