import {readFile, writeFile, readdir, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pages} from './pages.mjs';
import {preparerPWA} from './pwa.mjs';
import {metadonnees} from './reseaux.mjs';
import {rendre} from '../work/rendu-autonome/rendu.js';
import {genererMissions} from '../scripts/missions.mjs';
import {publierIndexMCP} from './index-mcp.mjs';

import {stylesInitiaux} from "./styles.mjs";
import {genererFragments} from "./fragments.mjs";
import {genererReperes} from "./reperes-carte.mjs";
import {genererApercus} from "./apercu-carte.mjs";
import {compterEntree} from "./frequentation.mjs";
import {genererQR} from "./generer-qr.mjs";
import {publierDossiers} from "./dossiers-publics.mjs";
import {publierPreuves} from "./preuves.mjs";
const {missions}=genererMissions();
const sortie=new URL('../out/',import.meta.url);
const lire=(p)=>readFile(new URL(p,sortie),'utf8');
const cssURL=(await readdir(new URL('assets/',sortie))).find(t=>t.endsWith('.css'));
const css=(await lire('assets/'+cssURL)).replaceAll('../visuels/','./visuels/').replaceAll('../fonts/','./fonts/').replaceAll('../carte/','./carte/').replaceAll('../favicon','./favicon');
const [{classes}]=await Promise.all([genererFragments(sortie,missions),genererReperes(sortie),genererQR(sortie),publierIndexMCP(sortie,missions)]);
const {garde:gardeApercu,points}=await genererApercus(sortie);
const neige=await lire("visuels/neige.svg");
const motif="data:image/svg+xml,"+encodeURIComponent(neige.replace(/>\s+</g,"><").trim()).replaceAll("'","%27");
const fichier=async p=>readFile(new URL(p,import.meta.url),"utf8");
const manifest=JSON.parse(await lire('.vite/manifest.json'));
// Des indications de téléchargement pour la seule carte initiale. La frise
// d'accueil et le formulaire de recherche gardent la priorité sur le registre.
const avancement=new Set();
function ajouterModule(cle) {
 const entree=manifest[cle];
 if(!entree || avancement.has(entree.file))return;
 avancement.add(entree.file);
 for(const dep of entree.imports || [])ajouterModule(dep);
}
ajouterModule("registre.tsx");
ajouterModule("../interface/carte-communale.tsx");
const carteJS=[...avancement].filter(nom=>/\/(?:registre|carte-communale|postal|couverture|recherche-seniors)-/.test(nom));
if(Object.values(manifest).some(m=>m.name==="catalogue" && avancement.has(m.file)))throw Error("Le registre initial charge les sources détaillées");
const chunk=nom=>"./"+Object.values(manifest).find(t=>t.name===nom&&t.isEntry).file;
// Démarrer en parallèle les dépendances des écrans interactifs. Ne jamais
// précharger les imports dynamiques du catalogue, des cartes ou des exports.
function modulesInitiaux(page){
  if(page==="missions")return '<link rel="modulepreload" href="'+clientMissions+'">';
  if(page!=="relecture" && page!=="contribuer")return "";
  const modules=new Set();
  function visiter(entree){
    if(!entree||modules.has(entree.file))return;
    modules.add(entree.file);
    for(const nom of entree.imports||[])visiter(manifest[nom]);
  }
  visiter(manifest["index.html"]);
  visiter(manifest[(page==="contribuer" ? "proposer" : page)+".tsx"]);
  if(page==="relecture")visiter(manifest["acces.tsx"]);
  return [...modules].map(url=>'<link rel="modulepreload" href="./'+url+'">').join("");
}
const clientMissions="./"+JSON.parse(await lire(".vite/participation.json"))["participer.tsx"].file;
const lecteur=(await fichier('lire-fragment.mjs')).replaceAll("export ","")+
  "\ntry { ("+compterEntree.toString()+")(); } catch {}";
const code=lecteur+'\n'+(await fichier('demarrage.mjs')).replace("__REGISTRE__",chunk("registre")).replace("__SUGGESTIONS__",chunk("suggestions")).replace("__FICHE__",chunk("details")).replace("__APPLICATION__",chunk("index")).replace("__PARTICIPATION__",clientMissions).replace("__STYLES__","./assets/"+cssURL).replace("/* CARTE_JS */ []",JSON.stringify(carteJS));
const facades=Object.keys(pages);
for(const page of facades) {
 const source=await lire(page+'.html');
 const donnees=page==="missions"?{total:missions.length,pieces:missions.slice(0,8),annees:[...new Set(missions.map(m=>m.annee).filter(Boolean))].sort((a,b)=>b-a)}:undefined;
 const bloc=donnees ? '<script id="missions-initiales" type="application/json">'+JSON.stringify(donnees).replaceAll("<","\\u003c")+'</script>' : "";
 const model=await rendre(page,"",donnees);
 const apercu=model.match(/^(?:<link\b[^>]+>)+/)?.[0] || '';
 const brut=model.slice(apercu.length);
 const corps=page==="index" ? brut.replace('<div class="atlas-direct"></div>',
   ()=>'<div class="atlas-direct">'+points+'</div>') : brut;
 if(page==="index" && corps===brut)throw Error("Emplacement des points absent");
 const initial=stylesInitiaux(css,corps,classes.get(page),page).replaceAll("url(./visuels/neige.svg)",'url("'+motif+'")');
 const html=source.replace(/<script type="module"[^>]+><\/script>/g,"").replace(/<link rel="modulepreload"[^>]*>/g,"").replace('</body>',()=>bloc+'<script type="module">'+code+'</script></body>').replace('<link rel="icon"',()=> (page==='index'||page==='seniors'?'<link rel="preload" as="image" type="image/avif" media="(max-width: 700px)" href="./visuels/noel-mobile.avif" fetchpriority="high"><link rel="preload" as="image" type="image/avif" media="(min-width: 701px)" href="./visuels/noel-large.avif" fetchpriority="high">':'')+'<link rel="icon"').replace(/<link rel="stylesheet".+?>/,()=>apercu+modulesInitiaux(page)+'\n    <style>'+initial+'</style>')
 .replace('<div id="panier"><p role="status">Ouverture du registre…</p></div>',()=>'<div id="panier" data-prerendu="1">'+corps+'</div>')
 .replace(/<noscript>.*?<\/noscript>/,'')
 .replace('</head>',()=>metadonnees(page)+(page==="index" ? gardeApercu : "")+'</head>');
 if(!html.includes('id="contenu"')) throw Error(page+' sans contenu');
 await writeFile(new URL(page+'.html',sortie),html);
}
await Promise.all([preparerPWA(sortie),publierDossiers(sortie,cssURL,code),publierPreuves(sortie)]);
console.log(facades.length+' pages pré-rendues.');

// GitHub Pages n'accepte pas plus de 1 Go. Seul le poids du site entier compte, et
// il faut garder de quoi l'empaqueter avant l'envoi.
const fichiers=(await readdir(sortie,{recursive:true,withFileTypes:true})).filter(f=>f.isFile());
let poids=0;
for(let n=0;n<fichiers.length;n+=256) {
 for(const {size} of await Promise.all(fichiers.slice(n,n+256).map(f=>stat(join(f.parentPath,f.name)))))poids+=size;
}
console.log("Site complet, "+Math.ceil(poids/1e6)+" Mo sur 950.");
if(poids>950_000_000)throw Error("Le site dépasse 950 Mo.");
