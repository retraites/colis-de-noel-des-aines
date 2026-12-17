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
  dixMinutes: 90, heure: 210, reserve: 30, hote: 60, campagne: 8,
  document: 6, precisionsParJour: 2, fileDouzeHeures: 480, fileTotale: 600,
  mcp: Object.freeze({dixMinutes: 60, heure: 150, hote: 48, fileDouzeHeures: 360, fileTotale: 480}),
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

// Une seule définition des fenêtres pour l'écriture et le diagnostic. Chaque
// compteur inclut les deux canaux. Le MCP laisse de la place au formulaire.
function fenetres(p,{hote,document,preuve},agent,relayer,maintenant) {
  const max = agent ? plafonds.mcp : plafonds;
  const liste = [
    {motif:"capacite", duree:600_000, plafond:max.dixMinutes},
    {motif:"source", duree:heure, plafond:max.hote, filtre:"hote_document=?", valeurs:[hote]},
    {motif:"piece", duree:heure, plafond:plafonds.campagne,
      filtre:"COALESCE(code,fiche)=? AND annee=?", valeurs:[p.code || p.fiche,p.annee ?? 0]},
    {motif:"piece", duree:heure, plafond:plafonds.document, filtre:"document=?", valeurs:[document]},
    {motif:"piece", duree:24*heure, plafond:plafonds.precisionsParJour, filtre:"preuve=?", valeurs:[preuve]},
  ];
  if (agent) liste.push({motif:"capacite", duree:heure, plafond:max.heure});
  if (relayer) {
    // Même si le traitement en aval s'arrête pendant plusieurs jours, borner
    // aussi la file toutes anciennetés confondues. Seul un accusé la libère.
    const file = {motif:"capacite",table:"file_automate",filtre:"issue IS NULL"};
    liste.push({...file,duree:12*heure,plafond:max.fileDouzeHeures}, {...file,plafond:max.fileTotale});
  }
  return liste.map(({motif,duree,plafond,table="propositions",filtre,valeurs=[]})=>{
    const clauses = filtre ? [filtre] : [];
    if (duree) {
      clauses.push("cree>?");
      valeurs.push(maintenant-duree);
    }
    valeurs.push(plafond-1);
    return {motif,duree,selection:" FROM "+table+" WHERE "+clauses.join(" AND "),valeurs};
  });
}

const reservation = "EXISTS (SELECT 1 FROM reservations WHERE id=? AND empreinte=? AND expiration>?)";

// Exclusivement après un refus MCP. Le diagnostic peut changer entre deux
// appels, il ne réserve aucune place et ne permet jamais d'autoriser l'écriture.
export async function diagnostiquerRefus(db,p,mission,bail) {
  const identite = await identifiants(p);
  const maintenant = Date.now();
  const liste = fenetres(p,identite,true,true,maintenant);
  const valeurs = mission ? [mission,bail,maintenant] : [];
  const colonnes = [mission ? reservation+" AS valide" : "1 AS valide"];
  for (const [i,f] of liste.entries()) {
    // Le N-ième envoi le plus récent doit sortir de la fenêtre, même si le
    // formulaire a déjà utilisé une partie de sa réserve. Utiliser les index.
    colonnes.push("(SELECT cree"+f.selection+" ORDER BY cree DESC LIMIT 1 OFFSET ?) AS t"+i);
    valeurs.push(...f.valeurs);
  }
  const [lecture] = await db.batch([db.prepare("SELECT "+colonnes.join(",")).bind(...valeurs)]);
  const ligne = lecture.results[0];
  if (!ligne.valide) return {motif:"reservation",delai_secondes:0};
  // Ne renvoyer ni compteur, ni date exacte, ni information permettant de
  // distinguer un document, une précision ou une campagne déjà signalée.
  let motif = "indisponible", attente = 0;
  for (const [i,f] of liste.entries()) {
    const date = ligne["t"+i];
    if (date == null) continue;
    // Pour la borne absolue, à défaut de connaître l'heure du prochain
    // accusé, ne réexaminer la capacité qu'après une heure.
    const reste = f.duree ? Math.min(date+f.duree-maintenant,f.duree) : heure;
    if (reste>attente) {
      motif = f.motif;
      attente = reste;
    }
  }
  return {motif,delai_secondes:60*Math.max(1,Math.ceil(attente/60_000))};
}

export async function recevoir(db,p,mission,relayer,agent=null) {
  const identite = await identifiants(p);
  const {hash,hote,document,preuve,precision} = identite;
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
  for (const f of fenetres(p,identite,agent,relayer,maintenant)) {
    limites.push("NOT EXISTS (SELECT 1"+f.selection+" LIMIT 1 OFFSET ?)");
    valeurs.push(...f.valeurs);
  }
  if (agent && mission) {
    limites.push(reservation);
    valeurs.push(mission,agent.bail,maintenant);
  }
  // En fin de capacité, donner une chance aux lieux encore sans dépôt récent.
  limites.push("NOT EXISTS (SELECT 1 FROM propositions WHERE cree>? LIMIT 1 OFFSET " +
    "(CASE WHEN EXISTS (SELECT 1 FROM propositions WHERE COALESCE(code,fiche)=? AND cree>?) THEN ? ELSE ? END))");
  valeurs.push(debut,lieu,debut,plafonds.heure-plafonds.reserve-1,plafonds.heure-1);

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
