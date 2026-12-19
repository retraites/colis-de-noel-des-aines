// Ce module reste dans le Worker privé. La façade MCP n'a pas de liaison D1.
import { automateActif } from "./automate.mjs";
import { recevoir, verifierDepot, diagnostiquerRefus } from "./depots.mjs";
import { empreinte, reservations } from "./reservations.mjs";
import { codes, validerFormulaire } from "./.gen/lib/depot.mts";
import { chercherReference } from "./references.mjs";
import fiches from "./.gen/fiches.json" with { type:"json" };

const heure = 3600000;
const erreur = message => ({erreur:message});
const pause = {erreur:"Trop d’appels rapprochés. Conservez votre brouillon.",motif:"debit",reessayer:true,delai_secondes:60};
const reservationPerdue = {erreur:"Réservation absente ou expirée. Déposez la même pièce sans mission ni cle, avec code_insee et annee.",
  motif:"reservation",reessayer:false};
const raisons = Object.freeze({
  capacite:"La file de contributions ou le quota commun est temporairement saturé.",
  file:"La file de vérification est temporairement pleine.",
  source:"Trop de dépôts récents proviennent du même site documentaire.",
  piece:"La limite de dépôts ou de précisions pour ce document ou cette campagne est atteinte.",
  campagne:"La limite de dépôts pour cette campagne est atteinte.",
  indisponible:"Le service ne peut pas accepter ce dépôt pour le moment."
});

function refusTemporaire({motif,delai_secondes},expiration) {
  if (motif==="reservation") return reservationPerdue;
  if (!Object.hasOwn(raisons,motif) || !Number.isSafeInteger(delai_secondes) || delai_secondes<1 || delai_secondes>86400)
    return erreur("Dépôt non enregistré. Gardez votre brouillon.");
  const texte="Dépôt non enregistré. "+raisons[motif];
  if (expiration!==null && expiration<=Date.now()+(delai_secondes+5)*1000)
    return {erreur:texte+" La réservation expirera avant la reprise. Gardez la pièce et vérifiez la mission après le délai de "+delai_secondes+" s.",
      motif,reessayer:false};
  return {erreur:texte,motif,reessayer:true,delai_secondes};
}
const cleValide = v => typeof v==="string" && /^[a-f0-9]{64}$/.test(v);
const idValide = v => typeof v==="string" && /^m[a-f0-9]{16}$/.test(v);
const aleatoire = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");

// Un secret aléatoire par dépôt. Sa dérivation à sens unique respecte le format
// UUID du registre. Ni l'identifiant interne, ni un ancien reçu de doublon ne
// permettent de retrouver la clé. Aucun jeton en clair dans la base.
async function identifiant(cle) {
  const h = await empreinte("suivi-mcp-v1/"+cle);
  const variante = (8 | (parseInt(h[16],16)&3)).toString(16);
  return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),variante+h.slice(17,20),h.slice(20,32)].join("-");
}

async function suivre(db, cle) {
  const inconnu = erreur("Clé de suivi inconnue ou expirée.");
  if (!cleValide(cle)) return inconnu;
  const [lecture] = await db.batch([db.prepare(
    "SELECT p.etat, f.issue IS NOT NULL AS transmis, t.issue IS NOT NULL AS documentaire, "+
    "d.statut AS relecture, e.statut AS edition, s.statut AS complement FROM propositions p "+
    "LEFT JOIN file_automate f ON f.proposition=p.id "+
    "LEFT JOIN tickets_documentaires t ON t.issue=f.issue "+
    "LEFT JOIN relectures_documentaires d ON d.proposition=f.proposition "+
    "LEFT JOIN suivi_complements s ON s.proposition=d.proposition AND d.statut='a_recouper' "+
    "AND NOT EXISTS (SELECT 1 FROM retraits_edition r WHERE r.proposition=p.id) "+
    "LEFT JOIN correspondance_edition c ON c.proposition=p.id "+
    "LEFT JOIN file_edition e ON e.ref=c.ref WHERE p.id=? AND p.cree>? AND p.minimise IS NULL")
    .bind(await identifiant(cle),Date.now()-90*24*heure)]);
  const r = lecture.results[0];
  if (!r) return inconnu;
  const statut = r.edition==="publie" || r.etat==="integree" ? "publiee"
    : r.etat==="classee" ? "classee"
    : r.edition==="conflit" ? "a_recouper"
    : r.etat==="retenue" || r.edition==="attente" ? "retenue"
    : r.complement==="publiee" ? "publiee"
    : r.complement==="recherche" || r.complement==="seconde_lecture" ? "en_relecture"
    : r.documentaire ? (r.relecture ?? "attente_documentaire") : r.transmis ? "en_relecture" : "recue";
  return {statut};
}

async function reserver(env,action,{id,cle}) {
  if (!idValide(id) || (action==="liberer" && !cleValide(cle))) return erreur("Mission ou clé invalide.");
  if (!(await env.ENVOIS.limit({key:"/api/missions"})).success) return pause;
  const req = new Request("https://interne.invalid/api/missions",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({id,action,cle})});
  const rep = await reservations(req,env,true);
  if (!rep.ok) return erreur(rep.status===409 ? "Mission indisponible, clé incorrecte ou expirée." : "Réservation non confirmée.");
  const corps = await rep.json();
  return action==="liberer" ? {id,liberee:true} : {id,cle:corps.cle,expiration:new Date(corps.expiration).toISOString()};
}

async function deposer(env,{piece, mission}) {
  if (!(await env.ENVOIS.limit({key:"propositions"})).success) return pause;
  if (!automateActif(env)) return erreur("Relecture indisponible. Gardez votre brouillon.");
  if (!piece || typeof piece!=="object" || typeof piece.source!=="string") return erreur("Lien direct requis.");
  const id = mission?.id || "";
  if (id !== (piece.mission || "") || (id && (!idValide(id) || !cleValide(piece.cle))) || (!id && piece.cle))
    return erreur("Précisez la mission et sa clé, ou omettez les deux pour une découverte hors mission.");
  const code = piece.code_insee || mission?.code;
  const annee = piece.annee ?? mission?.annee;
  if (!Number.isInteger(annee) || !code) return erreur("Précisez le code INSEE et l’année des colis.");
  if ((mission?.code && mission.code!==code) || (mission?.annee && mission.annee!==annee))
    return erreur("La commune et l’année doivent correspondre à la mission. Pour une autre découverte, déposez hors mission.");
  // La référence vient de la mission publique et jamais d'une URL du client.
  const fiche = mission?.fiche;
  const trouvee = fiche && (Object.hasOwn(fiches,fiche) ? fiches[fiche] : await chercherReference(fiche).catch(()=>undefined));
  // Une fiche publiée depuis le dernier déploiement manque ici. La commune et l’année suffisent.
  const cible = trouvee?.code===code && trouvee.year===annee ? trouvee : undefined;
  const commune = cible?.city || codes.get(code)?.[1];
  if (!commune) return erreur("Lieu non reconnu. Vérifiez le dossier public.");
  const formulaire = {commune,annee,source:piece.source,observations:piece.observations ?? "",
    organisme:piece.organisme ?? "",...(cible ? {fiche} : {code_insee:code})};
  const p = validerFormulaire(formulaire,()=>cible);
  if (typeof p==="string") return erreur(p);
  const refus = verifierDepot(p);
  if (refus) return erreur(refus);
  if (p.observations.length>750 || p.organisme.length>150 ||
      /[a-f0-9]{64}|(?:gh[pousr]_|github_pat_)[a-z0-9_]+|\bbearer\s+/i.test(
        [p.observations,p.organisme,decodeURIComponent(p.source)].join(" ")))
    return erreur("Retirez les secrets et réduisez les précisions au fait vérifié.");
  const bail = id ? await empreinte(piece.cle) : null;
  let expiration = null;
  if (id) {
    const [r] = await env.DB.batch([env.DB.prepare(
      "SELECT expiration FROM reservations WHERE id=? AND empreinte=? AND expiration>?").bind(id,bail,Date.now())]);
    if (!r.results.length) return reservationPerdue;
    expiration=r.results[0].expiration;
  }
  if (piece.confirmer!==true)
    return {deposee:false,simulation:true,message:"Format accepté. Rien n’a été transmis à la relecture. Après autorisation, répétez avec confirmer à true."};
  if (!(await env.CAMPAGNE.limit({key:(p.code || p.fiche)+"/"+p.annee})).success) return pause;
  const cle = aleatoire();
  const recu = await recevoir(env.DB,p,id,true,{id:await identifiant(cle),bail});
  // Seul un refus certain, après la transaction, autorise une reprise.
  // Une perte de réponse ne doit jamais provoquer un second envoi automatique.
  if (!recu) return refusTemporaire(await diagnostiquerRefus(env.DB,p,id,bail),expiration);
  if (recu.deja_recue) return {deposee:false,message:"Aucun nouveau dépôt. Évitez les doublons. Libérez votre éventuelle réservation."};
  return {deposee:true,statut:"recue",cle_suivi:cle,duree_suivi_jours:90,
    message:"Preuve reçue pour relecture privée. Conservez la clé dans votre client. La publication dépend de la vérification."};
}

export async function traiter(env, action, params) {
  if (!(await env.LECTURES.limit({key:"mcp/liaison"})).success) return pause;
  switch (action) {
    case "places": {
      const rep = await reservations(new Request("https://interne.invalid/api/missions"),env,true);
      if (!rep.ok) return erreur("Disponibilités momentanément inconnues.");
      return rep.json();
    }
    case "reserver": case "liberer": return reserver(env,action,params);
    case "proposer": return deposer(env,params);
    case "suivre": return suivre(env.DB,params.cle_suivi);
    default: return erreur("Opération inconnue.");
  }
}
