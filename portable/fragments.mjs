import { readFile,mkdir,writeFile } from "node:fs/promises";
import { resolve,join } from "node:path";
import { fileURLToPath } from "node:url";
import { classesHtml } from "./styles.mjs";
import { rendre } from "../work/rendu-autonome/rendu.js";
import { fichierFragment,contenuValide } from "./lire-fragment.mjs";
import { rangerLot } from "./ranger-lot.mjs";
import { modeleSansFiche,valeurs } from "./communes-sans-fiche.mjs";

// Ne jamais inclure les brouillons, les résultats des votes ou des données de session.
const racine = fileURLToPath(new URL("../",import.meta.url));
const donnees = async nom => JSON.parse(await readFile(join(racine,"public","donnees",nom+".json"),"utf8"));
const defaut = join(racine,"out");

export async function genererFragments(destination=defaut,missions=[]) {
  const dossier = resolve(destination instanceof URL ? fileURLToPath(destination) : destination,"fiches");
  const [campagnes,marches,controles,communes,paiements] = await Promise.all(
    ["campagnes","marches","journal-verifications","communes","paiements"].map(donnees)
  );
  // Le dossier communal accepte aussi les anciens codes et les collectivités
  // dotées d'une campagne. Les organismes sans dossier restent en rendu direct.
  const historiques = new Set(campagnes.map(c=>c.code).filter(Boolean));
  const actuelles = new Set(communes.map(c=>c[0]));
  const codes = new Set([...historiques,...[...marches,...controles].map(c=>c.code).filter(code=>actuelles.has(code))]);
  const annees=await donnees("millesimes-communes");
  const annuels=new Set();
  for (const piece of [...campagnes,...marches,...controles,...missions,...paiements]) {
    const {code}=piece, an=piece.year||piece.annee;
    if (actuelles.has(code)) codes.add(code);
    if (codes.has(code)&&Object.hasOwn(annees,an)) annuels.add(code+"_"+an);
  }
  let autres = communes.filter(([code])=>!codes.has(code));
  const modele = await modeleSansFiche(autres,async code=>{
    const html = await rendre("commune","code="+code);
    return html.slice(html.indexOf("<main"),html.lastIndexOf("</main>")+7);
  });
  if (!modele) {
    for (const [code] of autres) codes.add(code);
    autres = [];
  }
  const sansFiche = Map.groupBy(autres,([code])=>fichierFragment("commune",code));
  const raccourcis = new Map([...campagnes,...marches].map(({id,city,code,year,org})=>[id,{city,code,year,org}]));
  const classes = new Map();
  const groupes = new Map();
  for (const [page,ids] of [["fiche",campagnes.map(c=>c.id)],["marche",marches.map(m=>m.id)],["commune",codes],["annuel",annuels]]) {
    for (const id of ids) {
      const nom = fichierFragment(page,id);
      if (!nom) throw Error("Identifiant de page non pris en charge dans "+page);
      if (!groupes.has(nom)) groupes.set(nom,{page,ids:[]});
      groupes.get(nom).ids.push(id);
    }
  }

  await mkdir(dossier,{recursive:true});
  let octets=0, nombre=0;
  // Seul le lot en cours reste en mémoire. L'en-tête, le pied de page et le balisage
  // répété sont stockés une seule fois, puis recollés sans altérer la structure à hydrater.
  for (const [nom,{page:type,ids}] of groupes) {
    const annuel=type==="annuel",page=annuel?"commune":type;
    if (!classes.has(page)) classes.set(page,new Set());
    const lot = {debut:null,fin:null,corps:Object.create(null)};
    for (const id of ids) {
      const query = annuel ? new URLSearchParams({code:id.slice(0,-5),annee:id.slice(-4)}) :
        new URLSearchParams([[page==="commune"?"code":"id",id]]);
      const html = (await rendre(page,query.toString())).replace(/^(?:<link\b(?=[^>]*\brel="preload")[^>]*>)+/,"");
      if (annuel && html.includes("<h1>Fiche introuvable</h1>")) continue;
      const debut = html.indexOf("<main"), fin = html.lastIndexOf("</main>")+7;
      if (debut<1 || fin<=debut || !contenuValide(html) || Object.hasOwn(lot.corps,id)) {
        throw Error("Rendu invalide ou dupliqué pour "+page+" "+id);
      }
      lot.debut ??= html.slice(0,debut);
      lot.fin ??= html.slice(fin);
      if (lot.debut!==html.slice(0,debut) || lot.fin!==html.slice(fin)) throw Error("Habillage variable dans "+nom);
      lot.corps[id]=html.slice(debut,fin);
      classesHtml(lot.corps[id],classes.get(page));
      if(page!=="commune"){lot.references??=Object.create(null);lot.references[id]=raccourcis.get(id)}
      nombre++;
    }
    if (!lot.debut) continue;
    if (sansFiche.has(nom)) {
      lot.modele = modele;
      classesHtml(modele,classes.get("commune"));
      lot.sansFiche = Object.fromEntries(sansFiche.get(nom).map(commune=>[commune[0],valeurs(commune)]));
    }
    const json=JSON.stringify({...lot,...rangerLot(lot.corps)});
    octets+=Buffer.byteLength(json);
    await writeFile(join(dossier,nom),json);
  }
  console.log(nombre+" pages détaillées et "+autres.length+" communes sans fiche dans "+groupes.size+" lots, "+(octets/1e6).toFixed(1)+" Mo.");
  return {nombre,lots:groupes.size,octets,classes};
}
