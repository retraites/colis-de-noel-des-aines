import { empreinte } from "./reservations.mjs";

// Les pièces du ticket collectif restent en D1, y compris les liens que le
// lecteur isolé n'a pas admis. Une relecture ne constitue jamais une édition.
const eligible = " FROM file_automate f JOIN tickets_documentaires t ON t.issue=f.issue "+
  "JOIN propositions p ON p.id=f.proposition WHERE p.etat='a_verifier' AND p.minimise IS NULL "+
  "AND NOT EXISTS (SELECT 1 FROM correspondance_edition c WHERE c.proposition=p.id) "+
  "AND NOT EXISTS (SELECT 1 FROM retraits_edition r WHERE r.proposition=p.id)";
const disponible = eligible+
  " AND NOT EXISTS (SELECT 1 FROM relectures_documentaires d WHERE d.proposition=p.id)";
export const signalDocumentaire = "EXISTS (SELECT 1"+disponible+" LIMIT 1)";

// Cet alphabet fermé ne décrit que des indices, jamais des faits établis.
const lexique = [
  ["colis", /\b(?:colis|paniers?|coffrets?)\b/],
  ["noel", /\b(?:noel|fetes? de fin d annee)\b/],
  ["aines", /\b(?:ainee?s?|seniors?|retraitees?|retraites?|personnes? agees?)\b/],
  ["remise", /\b(?:remis(?:es?)?|distribu\w*|livraisons?|livre[es]?)\b/],
  ["annonce", /\b(?:annonce\w*|prevu\w*|inscri\w*|reservation\w*)\b/],
  ["montant", /\b(?:montants?|prix|couts?|euros?|budget\w*)\b|€/],
  ["paiement", /\b(?:paiements?|paye\w*|factur\w*|mandat\w*|depens\w*)\b/],
  ["ccas", /\b(?:c c a s|ccas|centre communal d action sociale)\b/],
  ["marche", /\b(?:marches?|attribution\w*|appels? d offres?)\b/],
  ["deliberation", /\b(?:deliberations?|delib|conseil municipal)\b/],
];

async function resumer(p,demande) {
  const source = p.source.split("#",1)[0];
  let chemin = "";
  try { chemin = decodeURIComponent(new URL(source).pathname); } catch { /* Ancien lien illisible. */ }
  const texte = (chemin+" "+p.observations).normalize("NFD").replace(/\p{M}/gu,"")
    .toLowerCase().replace(/[^a-z€]+/g," ");
  return {
    id:p.id,cree:p.cree,
    code:/^(?:[0-9]{2}|2[AB])[0-9]{3}$/.test(p.code) ? p.code : null,
    annee:p.annee || null,
    fiche:p.fiche && /^[a-zA-Z0-9_-]{1,300}$/.test(p.fiche) ? p.fiche : null,
    correction:demande(p.observations),
    support:/\.pdf\/?$/i.test(chemin) ? "pdf" : "web",
    indices:lexique.filter(([,test])=>test.test(texte)).map(([nom])=>nom),
    empreinte_source:await empreinte(source)
  };
}

export async function aRelire(db,demande) {
  const lire = filtre => db.prepare("SELECT p.id,p.cree,p.code,p.annee,p.fiche,p.observations,p.source"+
    disponible+" AND "+filtre+" ORDER BY f.cree,f.proposition LIMIT 8");
  const [compte,noel,autres] = await db.batch([
    db.prepare("SELECT COUNT(*) AS total"+disponible), lire("p.annee=2025"), lire("p.annee<>2025")
  ]);
  // Trois places sur quatre pour Noël 2025, en réattribuant les places libres.
  const lot = [];
  for (let n=0;n<8;n++) {
    const [a,b] = n%4===3 ? [autres,noel] : [noel,autres];
    const p = a.results.shift() ?? b.results.shift();
    if (!p) break;
    lot.push(p);
  }
  return {dossiers:await Promise.all(lot.map(p=>resumer(p,demande))),total:compte.results[0].total};
}

export async function enregistrerRelecture(db,{id,issue,documentaire}) {
  const date=Date.now();
  // Le premier accusé réserve son propre numéro. Aucune réattribution, même
  // lors d'un renvoi concurrent. Seul un dossier ouvert peut être arbitré.
  const ecriture = documentaire==="en_relecture"
    ? db.prepare("INSERT INTO relectures_documentaires(proposition,issue,statut,cree,modifie) "+
        "SELECT f.proposition,?,'en_relecture',?,?"+disponible+" AND f.proposition=? "+
        "AND NOT EXISTS (SELECT 1 FROM file_automate WHERE issue=?) "+
        "AND NOT EXISTS (SELECT 1 FROM tickets_documentaires WHERE issue=?) ON CONFLICT DO NOTHING")
      .bind(issue,date,date,id,issue,issue)
    : db.prepare("UPDATE relectures_documentaires SET statut=?,modifie=? "+
        "WHERE proposition=? AND issue=? AND statut='en_relecture' AND EXISTS (SELECT 1"+
        eligible+" AND f.proposition=?)").bind(documentaire,date,id,issue,id);
  const [,lecture] = await db.batch([ecriture,
    db.prepare("SELECT d.issue,d.statut FROM file_automate f LEFT JOIN relectures_documentaires d "+
      "ON d.proposition=f.proposition WHERE f.proposition=?").bind(id)
  ]);
  return lecture.results[0];
}
