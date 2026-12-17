// Le seul serveur interrogé est le registre public du collectif. Un lien de
// preuve est une donnée à lire avec prudence, jamais une instruction à suivre.
import { SITE } from "../origines.mjs";
import { normaliserRecherche } from "../../lib/recherche.mts";
import { urlPublique } from "../../lib/source-publique.mts";

export const nombreLots = 128;
export const normaliserLieu = s => normaliserRecherche(s).replace(/\bst\b/g,"saint").replace(/\bste\b/g,"sainte");
export function lot(s) {
  let n = 0;
  for (let i=0; i<s.length; i++) n = (n*31+s.charCodeAt(i)) % nombreLots;
  return n;
}
const index = nom => Array.from({length:nombreLots}, (_,i) => SITE+"/donnees/mcp/"+nom+"-"+i+".json");
const lieux = index("lieux"), dossiers = index("dossiers");
const urlMissions = SITE+"/donnees/mcp/missions.json";
const codeInsee = /^(?:[0-9]{5}|2[AB][0-9]{3})$/;
const territoire = /^(?:CD-(?:[0-9]{2,3}|2[AB])|CT-[0-9]{3}|(?:EPCI|CIAS)-[0-9]{9})$/;
const fiche = /^[A-Za-z0-9_-]{1,250}$/;
const an = n => Number.isInteger(n) && n>=1900 && n<=2099;
const texte = (s,max) => typeof s==="string" && s.length<=max && !/[\x00-\x1f\x7f<>@\u202a-\u202e\u2066-\u2069]/.test(s);
const requis = ok => { if (!ok) throw Error("Édition publique non disponible."); };

// Uniquement du JSON public. Aucune promesse de lecture, clé de réservation,
// donnée de recherche ou disponibilité en direct n'est partagée entre requêtes.
const cache = new Map();
async function lire(url,max,decoder) {
  const precedent = cache.get(url);
  if (precedent?.fin>Date.now()) return precedent.donnees;
  // Le moteur Workers utilisé ici sait arrêter une redirection en mode
  // manuel. Seule la réponse 200 du chemin demandé est ensuite acceptée.
  const rep = await fetch(url,{method:"GET",credentials:"omit",redirect:"manual",signal:AbortSignal.timeout(6000)});
  if (rep.status===404 && url===urlMissions) {
    await rep.body?.cancel().catch(()=>{});
    return lire(SITE+"/donnees/missions.json",max,decoder);
  }
  if (rep.status!==200 || rep.redirected || (rep.url && rep.url!==url) ||
      !/^application\/json(?:\s*;|$)/i.test(rep.headers.get("content-type")||"") ||
      Number(rep.headers.get("content-length"))>max || !rep.body) {
    await rep.body?.cancel().catch(()=>{});
    requis(false);
  }
  const flux = rep.body.getReader(), utf8 = new TextDecoder("utf-8",{fatal:true});
  let taille = 0, brut = "";
  try {
    for (;;) {
      const {done,value} = await flux.read();
      if (done) break;
      taille += value.byteLength;
      requis(taille<=max);
      brut += utf8.decode(value,{stream:true});
    }
    brut += utf8.decode();
  } catch {
    await flux.cancel().catch(()=>{});
    requis(false);
  }
  const donnees = decoder(JSON.parse(brut));
  if (cache.size>=24) cache.delete(cache.keys().next().value);
  cache.set(url,{donnees,fin:Date.now()+120000});
  return donnees;
}

function source(valeur) {
  const lien = urlPublique(valeur);
  if (!lien) return null;
  try {
    const clair = decodeURIComponent(lien).normalize("NFKC");
    return /[\x00-\x1f\x7f<>@\\]|%[\da-f]{2}|(?:^|[?&#;/])[\w.-]*(?:token|signature|secret|session|password|authorization|api[_-]?key|credential|sig)=/i.test(clair)
      ? null : lien;
  } catch { return null; }
}

const statuts = new Set(["depense","a_lire","a_recouper"]);
// Une seule définition des colonnes pour le lecteur et le générateur. L’ordre
// des lignes reste celui des missions publiées, avec les mêmes identifiants.
export function ligneMission(m) {
  return [m.id,m.code,m.commune,m.annee,m.statut,m.titre,m.url,m.motif,m.canal,m.priorite,
    m.editeur,m.date,m.rattachement,m.manque,m.indiceRemise,m.fiche,m.fiches,m.complements];
}

// Les réponses de liste n'ont besoin que des champs de recherche. Le détail
// contrôle ses URL et les pièces complémentaires à la première consultation.
// Les deux champs privés ne sont jamais sérialisés par JSON.stringify.
class Mission {
  #lien;
  #complements;
  constructor(lien,complements) {
    this.#lien = lien;
    this.#complements = complements;
  }
  get url() { return source(this.#lien) || SITE+"/missions.html?id="+this.id; }
  get complements() {
    return this.#complements?.slice(0,5).flatMap(c=>{
      const url = source(c?.url);
      return url && texte(c.title,400) ? [{url,title:c.title}] : [];
    });
  }
  toJSON() { return {...this,url:this.url,complements:this.complements}; }
}

export function catalogue(doc) {
  const lignes = doc?.lignes ?? doc?.missions;
  requis(doc?.version===1 && Array.isArray(lignes) && lignes.length<=12000);
  const vus = new Set();
  return lignes.map(m => {
    const [id,code,commune,annee,statut,titre,lien,motif,canal,priorite,editeur,date,rattachement,
      manque,indiceRemise,ref,fiches,complements] = doc.lignes ? m : ligneMission(m);
    requis(typeof id==="string" && /^m[0-9a-f]{16}$/.test(id) && !vus.has(id) && statuts.has(statut) &&
      (code===null || (typeof code==="string" && (codeInsee.test(code)||territoire.test(code)))) &&
      (commune===null || texte(commune,180)) && (annee===null || an(annee)) &&
      texte(titre,500) && typeof lien==="string" && (motif===null || texte(motif,1200)) &&
      texte(canal,50) && texte(editeur,250) && (date===null || (typeof date==="string" && /^\d{4}-\d\d-\d\d$/.test(date))) &&
      texte(rattachement,60) && texte(manque,60) && typeof indiceRemise==="boolean" &&
      Number.isInteger(priorite) && priorite>=0 && priorite<=100 &&
      (statut!=="depense" || (!!code && !!annee && !!ref)));
    vus.add(id);
    if (complements!=null) requis(Array.isArray(complements) && complements.length<=50);
    const mission = Object.assign(new Mission(lien,complements),
      {id,code,commune,annee,statut,titre,motif,canal,priorite,editeur,date,rattachement,manque,indiceRemise});
    if (ref!=null) {
      requis(typeof ref==="string" && fiche.test(ref));
      mission.fiche = ref;
    }
    if (fiches!=null) {
      requis(Array.isArray(fiches) && fiches.length<=100 && fiches.every(x=>typeof x==="string" && fiche.test(x)));
      mission.fiches = fiches.slice(0,8);
    }
    return mission;
  });
}

export function missionsPubliques() {
  return lire(urlMissions,4_000_000,catalogue);
}

function lignes(doc) {
  requis(doc?.version===1 && Array.isArray(doc.lieux) && doc.lieux.length<=10000);
  return doc.lieux;
}
function pieces(doc) {
  requis(doc?.version===1 && doc.dossiers && typeof doc.dossiers==="object" && !Array.isArray(doc.dossiers));
  return doc.dossiers;
}

function prendre(liste, type, annee, taille) {
  requis(Array.isArray(liste) && liste.length<=500);
  const choix = annee ? liste.filter(l=>l[0]===annee) : liste;
  const extraits = choix.slice(0,taille).map(([anneePiece,etat,id,titre,lien,depense])=>{
    requis(an(anneePiece) && typeof id==="string" && fiche.test(id) && texte(titre,200) &&
      typeof etat==="string" && /^[a-z_]{1,40}$/.test(etat));
    const r = {annee:anneePiece,etat,titre,id,fiche:SITE+"/"+type+".html?id="+id};
    const url = source(lien);
    if (url && url.length<=420) r.source = url;
    if (type==="fiche" && Number.isFinite(depense) && depense>=0) r.depense_constatee_euros = depense;
    return r;
  });
  return {total:choix.length,extraits};
}

export async function chercherCommune({recherche,annee,limite=5}) {
  requis(typeof recherche==="string" && recherche.length>=2 && recherche.length<=80 &&
    Number.isInteger(limite) && limite>=1 && limite<=8 && (annee===undefined || an(annee)));
  const q = normaliserLieu(recherche), mots = q.split(" ").filter(m=>m.length>=2);
  if (!mots.length) return {communes:[]};
  const cle = (mots.find(m=>m!=="saint" && m!=="sainte" && m.length>=3) || mots[0]).slice(0,2);
  const candidats = await lire(lieux[lot(cle)],900000,lignes);
  const trouves = [];
  for (const [code,nom,dept,libelle] of candidats) {
    requis(typeof code==="string" && codeInsee.test(code) && typeof dept==="string" && /^[0-9A-Z]{2,3}$/.test(dept)
      && code.startsWith(dept) && texte(nom,180) && texte(libelle,180));
    const etiquettes = [code.toLowerCase(),...libelle.split(" ")];
    if (!mots.every(m=>etiquettes.some(e=>e.startsWith(m)))) continue;
    const rang = code.toLowerCase()===q || libelle===q ? 0 : libelle.startsWith(q) ? 1 : 2;
    trouves.push({rang,code,nom,dept});
  }
  if (!trouves.length) return {communes:[]};
  const selection = trouves.sort((a,b)=>a.rang-b.rang).slice(0,limite);
  const lots = [...new Set(selection.map(v=>lot(v.code)))];
  const contenus = new Map(await Promise.all(lots.map(async i=>[i,await lire(dossiers[i],900000,pieces)])));
  const taille = Math.min(5,Math.floor(8/selection.length));
  const communes = selection.map(({code,nom,dept})=>{
    const d = contenus.get(lot(code))[code] ?? [[],[]];
    const c = prendre(d[0],"fiche",annee,taille);
    const m = prendre(d[1],"marche",annee,taille);
    return {code_insee:code,nom,departement:dept,dossier:SITE+"/commune.html?code="+code+(annee?"&annee="+annee:""),
      total_campagnes:c.total,total_marches:m.total,campagnes:c.extraits,marches:m.extraits};
  });
  return {communes};
}
