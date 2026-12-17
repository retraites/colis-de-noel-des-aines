// Extraits du registre préparés à chaque publication GitHub Pages. Le serveur
// MCP n'a pas à parcourir les 35 000 communes et toutes les pièces à chaque question.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { catalogue, ligneMission, lot, nombreLots, normaliserLieu } from "../cloudflare/mcp/publications.mjs";
import { depenseConstatee, noelPrioritaire } from "../lib/dossier-communal.mts";
import { urlPublique } from "../lib/source-publique.mts";

export function lotsPublics(communes,campagnes,marches) {
  const lots = Array.from({length:nombreLots},()=>({lieux:[],dossiers:Object.create(null)}));
  const noms = new Map(communes.map(c=>[c[0],c]));
  for (const [type,lignes] of [campagnes,marches].entries()) {
    for (const r of lignes) {
      // Inclure les communes historiques. Les collectivités non communales
      // conservent leurs identifiants propres dans la liste des missions.
      if (!/^(?:\d{5}|2[AB]\d{3})$/.test(r.code)) continue;
      if (!noms.has(r.code)) noms.set(r.code,[r.code,r.city,r.dept]);
      const {dossiers} = lots[lot(r.code)];
      const d = dossiers[r.code] ??= [[],[]];
      const lien = r.sources.map(s=>urlPublique(s.url)).find(u=>u && u.length<=420) || null;
      const titre = r.title.length<=150 ? r.title : r.title.slice(0,149)+"…";
      // Un marché, un plafond ou une commande ne prouvent pas le paiement.
      d[type].push([r.year,r.stage,r.id,titre,lien,type===0 && depenseConstatee(r) ? r.amount : null]);
    }
  }
  for (const [code,nom,dept] of noms.values()) {
    const libelle = normaliserLieu(nom);
    const mots = [code.toLowerCase(),...libelle.split(" ")].filter(m=>m.length>=2);
    const numeros = new Set(mots.map(m=>lot(m.slice(0,2))));
    for (const i of numeros) lots[i].lieux.push([code,nom,dept,libelle]);
  }
  const ordre = new Intl.Collator("fr",{sensitivity:"base"});
  for (const {lieux,dossiers} of lots) {
    lieux.sort((a,b)=>ordre.compare(a[1],b[1]) || a[0].localeCompare(b[0]));
    for (const d of Object.values(dossiers)) for (const liste of d) {
      liste.sort((a,b)=>Number(b[0]===noelPrioritaire)-Number(a[0]===noelPrioritaire)||b[0]-a[0]);
    }
  }
  return lots;
}

export async function publierIndexMCP(sortie,missions) {
  const dossier = new URL("donnees/mcp/",sortie);
  const [communes,campagnes,marches] = await Promise.all(["communes","campagnes","marches"].map(async nom=>
    JSON.parse(await readFile(new URL("donnees/"+nom+".json",sortie),"utf8"))));
  const lots = lotsPublics(communes,campagnes,marches);
  await mkdir(dossier,{recursive:true});
  const lignes = catalogue({version:1,missions}).map(ligneMission);
  const index = JSON.stringify({version:1,lignes});
  if (Buffer.byteLength(index)>4000000) throw Error("Taille des missions à revoir.");
  await writeFile(new URL("missions.json",dossier),index);
  for (const [i,contenu] of lots.entries()) {
    await Promise.all(["lieux","dossiers"].map(async type=>{
      const texte = JSON.stringify({version:1,[type]:contenu[type]});
      if (Buffer.byteLength(texte)>900000 || (type==="lieux" && contenu.lieux.length>10000)) {
        throw Error("Découpage des lots publics à revoir.");
      }
      await writeFile(new URL(type+"-"+i+".json",dossier),texte);
    }));
  }
}
