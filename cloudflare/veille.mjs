// Relais temporaire entre le planificateur et le lecteur de documents publics.
// La clé du lecteur ne donne ni accès aux résultats, ni droit de choisir les URL.
import { cleAutomate, cleVeille } from "./automate.mjs";
import { exact } from "./instantane.mjs";

const headers = {"Cache-Control":"private, no-store", Vary:"Authorization"};
const json = contenu => Response.json(contenu,{headers});
const fin = status => new Response(null,{status,headers});
const duree = 30 * 3600000;
const empreinte = s => typeof s==="string" && /^[a-f0-9]{64}$/.test(s);
const commune = c => typeof c==="string" && /^(?:[0-9]{2}|2[AB])[0-9]{3}$/.test(c);
const objet = d => d!==null && typeof d==="object" && !Array.isArray(d);

function adresse(u,pdf) {
  if(typeof u!=="string" || u.length>2048 ||
     !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}\/[A-Za-z0-9._~%/-]*$/.test(u) ||
     (pdf && !/\.pdf$/i.test(u)))return false;
  try {
    const clair=decodeURIComponent(u);
    return !/[@?#\\%\p{Cc}\p{Cf}]|github_pat_|gh[pousr]_|password|signature|authorization|api[_-]?key|token/iu.test(clair);
  }catch{return false;}
}
function conforme(d) {
  if(!exact(d,["lot","jour","serie","sites","pdf","remplace"]) ||
     !empreinte(d.lot) || (d.remplace!==null && !empreinte(d.remplace)) || d.lot===d.remplace ||
     typeof d.serie!=="string" || !/^[0-9a-f]{32}$/.test(d.serie) ||
     typeof d.jour!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.jour) ||
     !objet(d.sites) || Object.keys(d.sites).length>1792 ||
     !Array.isArray(d.pdf) || d.pdf.length>192)return false;
  return Object.entries(d.sites).every(([c,u])=>commune(c)&&adresse(u,false)) &&
    d.pdf.every(p=> (exact(p,["code","url"]) ||
       (exact(p,["code","url","pages"]) && Array.isArray(p.pages) && p.pages.length>=1 && p.pages.length<=4 &&
        p.pages.every(n=>Number.isInteger(n) && n>=1 && n<=250))) &&
       commune(p.code) && adresse(p.url,true));
}
async function proposer(db,d,maintenant) {
  if(!conforme(d))return fin(400);
  const {remplace, ...commande}=d;
  // La suppression et l'insertion sont conditionnelles dans la même transaction.
  // Une tentative concurrente ne doit ni écraser un lot ni lui rattacher un autre retour.
  const serie=JSON.stringify(commande);
  if(serie.length>1200000)return fin(413);
  const [,r]=await db.batch([
    db.prepare("DELETE FROM veille_lot WHERE lot=?").bind(remplace),
    db.prepare("INSERT OR IGNORE INTO veille_lot(id,lot,cree,commande) VALUES(1,?,?,?) RETURNING lot")
      .bind(d.lot,maintenant,serie)
  ]);
  return fin(r.results.length?204:409);
}
async function deposer(db,d,seuil) {
  if(!exact(d,["lot","releves","resultats"]) || !empreinte(d.lot) || !objet(d.releves) ||
     Object.keys(d.releves).length>1792 || !Array.isArray(d.resultats) || d.resultats.length>192)return fin(400);
  // Aucune donnée reçue ne devient une décision. Le consommateur privé vérifie
  // la signature du plan, le rattachement et le format de chacun des repères.
  const retour=JSON.stringify(d);
  const recu=crypto.randomUUID();
  const requetes=[db.prepare("UPDATE veille_lot SET recu=? WHERE lot=? AND recu IS NULL AND cree>=? RETURNING lot")
    .bind(recu,d.lot,seuil)];
  // Limite D1 par ligne de 2 Mo. Le protocole est textuel et les blocs sont bornés.
  for(let i=0,n=0;i<retour.length;n++){
    let finBloc=Math.min(i+240000,retour.length);
    if(finBloc<retour.length && /[\uD800-\uDBFF]/.test(retour[finBloc-1]))finBloc--;
    requetes.push(db.prepare("INSERT INTO veille_fragments(lot,partie,contenu) " +
      "SELECT lot,?,? FROM veille_lot WHERE lot=? AND recu=?")
      .bind(n,retour.slice(i,finBloc),d.lot,recu));
    i=finBloc;
  }
  const [modif]=await db.batch(requetes);
  return fin(modif.results.length?204:409);
}
export async function veille(request,env,lire){
  const u=new URL(request.url), interne=u.pathname==="/api/veille-interne";
  if(request.headers.has("Origin") || request.headers.has("Sec-Fetch-Site"))return fin(403);
  if(!(interne ? cleAutomate(request,env) : cleVeille(request,env)))return fin(401);
  if(u.search || u.hash)return fin(400);
  const db=env.DB, maintenant=Date.now(), seuil=maintenant-duree;
  try{
    if(!(await env.LECTURES.limit({key:"veille-"+(interne?"plan":"lecture")})).success)return fin(429);
    if(request.method==="GET"){
      if(!interne){
        const [q]=await db.batch([db.prepare(
          "SELECT commande FROM veille_lot WHERE recu IS NULL AND cree>=?").bind(seuil)]);
        if(!q.results.length)return json({lot:null});
        const {lot,sites,pdf}=JSON.parse(q.results[0].commande);
        return json({lot,sites,pdf});
      }
      const [,q,r]=await db.batch([db.prepare("DELETE FROM veille_lot WHERE cree<?").bind(seuil),
        db.prepare("SELECT commande,recu,cree FROM veille_lot"),
        db.prepare("SELECT contenu FROM veille_fragments ORDER BY partie")]);
      if(!q.results.length)return json({lot:null});
      const {commande,recu,cree}=q.results[0];
      return json({...JSON.parse(commande),cree,retour:recu?JSON.parse(r.results.map(v=>v.contenu).join("")):null});
    }
    if(request.method!=="POST")return fin(405);
    if(!/^application\/json(?:$|;)/i.test(request.headers.get("Content-Type")||""))return fin(415);
    const {contenu,erreur}=await lire(request,interne?1500000:4194304);
    if(erreur)return fin(erreur);
    return await (interne?proposer(db,contenu,maintenant):deposer(db,contenu,seuil));
  }catch{return fin(503);}
}
