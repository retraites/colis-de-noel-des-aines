import { empreinteDepot } from "./.gen/lib/depot.mts";
import { sansCoordonnees } from "./.gen/lib/source-publique.mts";

// Le Worker n'ouvre pas les liens. Le téléchargement éventuel reste soumis
// aux vérifications du destinataire, notamment pour le DNS et les redirections.
const raccourci = /(?:^|\.)(?:bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|ow\.ly|rb\.gy|shorturl\.at|urlr\.me)$/;
const local = /(?:^|\.)(?:test|localtest\.me|localhost\.direct|lvh\.me|nip\.io|sslip\.io)$/;
const secret = /(?:gh[pousr]_|github_pat_)[a-z0-9_]+|\bbearer\s+|(?:^|[?&#;/])(?:[\w.-]*token|password|passwd|secret|signature|sig|authorization|api[_-]?key|session(?:id)?|x-amz-credential|x-goog-credential)\s*=/i;
const programme = /\.(?:exe|msi|scr|cmd|bat|com|hta|lnk|jar|apk|dmg|ps1|vbs|js|mjs|docm|xlsm|pptm)(?:$|[?#;&/])/i;

export function verifierDepot(p) {
  for (const texte of [p.organisme,p.observations]) {
    const clair = texte.normalize("NFKC");
    if (sansCoordonnees(clair)!==clair || /[@\p{Cf}]/u.test(clair))
      return "Retirez les coordonnées personnelles et les mentions de comptes.";
    if (/(?:https?:\/\/|www\.|mailto:|javascript:|data:text\/|\]\s*\(|<\s*\/?[a-z][^>]*>)/i.test(clair))
      return "Réservez le champ du lien au document public et écrivez les précisions en texte simple.";
  }
  const u = new URL(p.source);
  const erreur = "Indiquez le lien HTTPS direct du document public, sans redirection ni donnée privée.";
  let clair;
  try { clair = decodeURIComponent(u.pathname + u.search + u.hash).normalize("NFKC"); }
  catch { return erreur; }
  if (raccourci.test(u.hostname) || local.test(u.hostname) || /[\p{Cc}\p{Cf}\\@<>]|%[\da-f]{2}/iu.test(clair) ||
      secret.test(clair) || programme.test(clair) ||
      /(?:https?:|javascript:|data:text\/|(?:^|[?&#=])\s*\/\/)/i.test(clair) ||
      /[?&#](?:redirect(?:_?ur[il])?|return_?url|forward|next|destination|target|url)\s*=/i.test(clair)) {
    return erreur;
  }
}

const heure = 3_600_000;
export const plafonds = Object.freeze({
  dixMinutes: 60, heure: 150, reserve: 30, hote: 24, campagne: 8,
  document: 6, precisionsParJour: 2, fileDouzeHeures: 240,
});
async function empreinte(champs) {
  const octets = new TextEncoder().encode(JSON.stringify(champs));
  const valeur = await crypto.subtle.digest("SHA-256",octets);
  return Array.from(new Uint8Array(valeur),b=>b.toString(16).padStart(2,"0")).join("");
}

async function identifiants(p) {
  const u = new URL(p.source);
  const hote = u.hostname.replace(/^www\./,"");
  const chemin = u.pathname.replace(/%[\da-f]{2}/gi, code => {
    const c = String.fromCharCode(parseInt(code.slice(1),16));
    return /[a-z0-9_.~-]/i.test(c) ? c : code.toUpperCase();
  }).replace(/\/+$/,"");
  // Un bulletin peut renseigner plusieurs pages, années ou communes. Garder
  // les identifiants de document des portails et ignorer les ancres libres.
  const page = Number(/^#page=(\d{1,5})(?:&|$)/i.exec(u.hash)?.[1]) || 0;
  u.searchParams.sort();
  const cle = [hote,chemin,u.searchParams.toString()];
  // Ne pas confondre deux corrections dont seul le signe ou la virgule change.
  const note = p.observations.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim().replace(/[.!?]+$/u,"");
  const [hash,document,preuve,precision] = await Promise.all([
    empreinteDepot(p),empreinte(/\.pdf$/i.test(chemin) ? [hote,chemin] : cle),
    empreinte([...cle,p.code,p.fiche || "",p.annee,page]),
    note ? empreinte(note) : "",
  ]);
  return {hash,hote,document,preuve,precision};
}

export async function recevoir(db,p,mission,relayer,agent=null) {
  const {hash,hote,document,preuve,precision} = await identifiants(p);
  const id = agent?.id ?? crypto.randomUUID(), maintenant = Date.now(), debut = maintenant - heure;
  const lieu = p.code || p.fiche, annee = p.annee ?? 0;
  // Une proposition sans précision peut réutiliser le premier reçu. Une
  // correction différente garde son propre dossier, dans la limite prévue.
  const connu = "SELECT id FROM propositions WHERE empreinte=? OR " +
    "(preuve=? AND (precision_piece=? OR ?='')) OR " +
    "(preuve IS NULL AND COALESCE(code,fiche)=? AND COALESCE(fiche,'')=? AND annee=? " +
    "AND source=? AND (observations=? OR ?='')) " +
    "ORDER BY cree,id LIMIT 1";
  const cles = [hash,preuve,precision,precision,lieu,p.fiche || "",annee,p.source,p.observations,precision];

  // Fenêtres glissantes sur les seules écritures acceptées. D1 exécute le lot
  // dans une transaction. Ne pas lire un compteur avant de décider d'insérer.
  const limites = [], valeurs = [];
  function plafond(condition, params, maximum, table="propositions") {
    limites.push("NOT EXISTS (SELECT 1 FROM "+table+" WHERE "+condition+" LIMIT 1 OFFSET ?)");
    valeurs.push(...params,maximum-1);
  }
  plafond("preuve=? AND cree>?",[preuve,maintenant-24*heure],plafonds.precisionsParJour);
  plafond("document=? AND cree>?",[document,debut],plafonds.document);
  plafond("COALESCE(code,fiche)=? AND annee=? AND cree>?",[lieu,annee,debut],plafonds.campagne);
  plafond("hote_document=? AND cree>?",[hote,debut],plafonds.hote);
  // Les agents passent aussi par tous les compteurs communs. Conserver de
  // la marge pour le formulaire si de nombreux clients se connectent ensemble.
  plafond("cree>?",[maintenant-600_000],agent ? 40 : plafonds.dixMinutes);
  if (agent) plafond("cree>?",[debut],100);
  if (agent && mission) {
    limites.push("EXISTS (SELECT 1 FROM reservations WHERE id=? AND empreinte=? AND expiration>?)");
    valeurs.push(mission,agent.bail,maintenant);
  }
  // En fin de capacité, donner une chance aux lieux encore sans dépôt récent.
  limites.push("NOT EXISTS (SELECT 1 FROM propositions WHERE cree>? LIMIT 1 OFFSET " +
    "(CASE WHEN EXISTS (SELECT 1 FROM propositions WHERE COALESCE(code,fiche)=? AND cree>?) THEN ? ELSE ? END))");
  valeurs.push(debut,lieu,debut,plafonds.heure-plafonds.reserve-1,plafonds.heure-1);
  if (relayer) plafond("issue IS NULL AND cree>?",[maintenant-12*heure],agent ? 180 : plafonds.fileDouzeHeures,"file_automate");

  const [, lecture] = await db.batch([
    db.prepare("INSERT INTO propositions " +
      "(id,empreinte,code,commune,annee,organisme,source,observations,fiche,cree,hote_document,document,preuve,precision_piece) " +
      "SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS ("+connu+") AND "+limites.join(" AND ") +
      " ON CONFLICT(empreinte) DO NOTHING")
      .bind(id,hash,p.code,p.commune,annee,p.organisme,p.source,p.observations,p.fiche || null,
        maintenant,hote,document,preuve,precision,...cles,...valeurs),
    db.prepare(connu).bind(...cles),
    // Un ancien reçu et un refus ne doivent jamais alimenter la file.
    ...(relayer ? [db.prepare("INSERT INTO file_automate (proposition,cree) " +
      "SELECT id,cree FROM propositions WHERE id=?").bind(id)] : []),
    ...(agent && mission ? [
      db.prepare("INSERT INTO missions_proposees (proposition,mission) SELECT id,? FROM propositions WHERE id=?").bind(mission,id),
      db.prepare("DELETE FROM reservations WHERE id=? AND empreinte=? AND EXISTS (SELECT 1 FROM propositions WHERE id=?)")
        .bind(mission,agent.bail,id),
    ] : mission ? [db.prepare("INSERT INTO missions_proposees (proposition,mission) SELECT id,? FROM propositions " +
      "WHERE empreinte=? ON CONFLICT(proposition) DO NOTHING").bind(mission,hash)] : []),
  ]);
  const recu = lecture.results[0]?.id;
  if (!recu) return null;
  return {id:recu,deja_recue:recu!==id,commune:p.commune,annee:p.annee,etat:"a_verifier"};
}
