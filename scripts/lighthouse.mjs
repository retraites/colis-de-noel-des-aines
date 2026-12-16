// Exécuter depuis la racine du dépôt. Le navigateur n'emploie aucun profil personnel.
import { readFile, mkdir, writeFile, appendFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { pages } from "../portable/pages.mjs";

const dossier = new URL("../work/lighthouse/",import.meta.url);
const resolve = createRequire(new URL("package.json",dossier)).resolve;
const moduleLocal = nom => import(pathToFileURL(resolve(nom)));
const [{default:lighthouse},{launch}] = await Promise.all([moduleLocal("lighthouse"),moduleLocal("chrome-launcher")]);
const lire = async nom => JSON.parse(await readFile(new URL("../public/donnees/"+nom+".json",import.meta.url),"utf8"));
const [campagnes,marches] = await Promise.all([lire("campagnes"),lire("marches")]);
const exemple = campagnes.find(c=>c.id==="91114-2024-colis-gourmands-de-fin-dannee-des-aines") || campagnes.find(c=>c.code);
const site = "https://colisnoelretraites.fr/";
const ancien = "https://retraites.github.io/colis-de-noel-des-aines/";
const sonder = url => fetch(url, {method:"HEAD", redirect:"manual", credentials:"omit",
  cache:"no-store", signal:AbortSignal.timeout(12000)});
async function siteActif() {
  const controle = "?controle="+randomBytes(8).toString("hex");
  const rep = await sonder(ancien+controle);
  if (rep.status===200) return ancien;
  if ([404,410].includes(rep.status)) return site;
  const racine = site.slice(0,-1);
  if ([301,302,307,308].includes(rep.status) &&
      [racine,site,racine+controle,site+controle].includes(rep.headers.get("location"))) return site;
  throw Error("Adresse de publication Pages non vérifiable.");
}
let base = await siteActif();
const variantes = {
  index:"",
  fiche:"fiche.html?id="+encodeURIComponent(exemple.id),
  marche:"marche.html?id="+encodeURIComponent(marches[0].id),
  commune:"commune.html?code="+encodeURIComponent(exemple.code),
  export:"export.html?fichier="+encodeURIComponent("/api/annuaire/2025"),
};
const cibles = Object.entries(pages).map(([page,titre])=>[page,titre,variantes[page]??page+".html"]);
for(const nom of ["commune","fiche","marche","export"]) cibles.push([nom+"-index",pages[nom]+" sans sélection",nom+".html"]);
cibles.push(["commune-annee","Dossier communal annuel","commune.html?code=29108&annee=2026"]);
// Comparer les mêmes pages à des positions différentes, sans toucher
// aux paramètres de Lighthouse, aux notes ou au seuil de réussite.
const inverse=process.env.ORDRE_AUDIT==="inverse";
if(inverse)cibles.reverse();
const bureau=process.argv.includes("--bureau");
const appareil=bureau ? "ordinateur" : "mobile";
const profil=bureau ? (await moduleLocal("lighthouse/core/config/desktop-config.js")).default : undefined;
const filtres = process.argv.slice(2).filter(t=>t!=="--bureau");
if(filtres.some(n=>!cibles.some(([p])=>p===n))) throw Error("Page inconnue.");
const sortie=new URL(appareil+"/",dossier);
await mkdir(sortie,{recursive:true});
const lignes = [
  "## Lighthouse "+appareil+" sur le site en ligne","",
  "Ordre de visite "+(inverse?"inversé":"habituel")+". Première page — "+cibles.find(([p])=>!filtres.length||filtres.includes(p))[1]+".","",
  "Un chargement par URL, avec un exemple de chaque famille de dossiers et un contrôle des pages sans sélection. Les résultats peuvent varier selon le réseau et le processeur.","",
  "| Page | Performance | Accessibilité | Bonnes pratiques | SEO | Navigation par agent | LCP (s) |",
  "|:--|--:|--:|--:|--:|--:|--:|"
];
const criteres=["performance","accessibility","best-practices","seo","agentic-browsing"];
const chrome = await launch({chromeFlags:["--headless=new","--disable-extensions","--no-first-run","--disable-sync","--disable-background-networking","--disable-default-apps","--disable-default-browser-check","--no-service-autorun"],logLevel:"error"});
let ecarts=0, echecs=0;
try {
  for(const [nom,titre,suffixe] of cibles) {
    if(filtres.length && !filtres.includes(nom))continue;
    let url=base+suffixe;
    try {
      let rep=await sonder(url);
      if(base===ancien && [301,302,307,308].includes(rep.status) && rep.headers.get("location")===site+suffixe) {
        base=site;
        url=base+suffixe;
        rep=await sonder(url);
      }
      if (rep.status!==200) throw Error("Page inaccessible ou redirigée");
      const {lhr} = await lighthouse(url,{port:chrome.port,output:"json",logLevel:"error",maxWaitForLoad:35000},profil);
      if(lhr.runtimeError || lhr.finalDisplayedUrl!==url || lhr.audits["http-status-code"].score!==1)throw Error("Navigation impossible");
      await writeFile(new URL(nom+".json",sortie),JSON.stringify(lhr));
      const scores=criteres.map(c=>{
        const s=lhr.categories[c]?.score;
        if(!Number.isFinite(s))throw Error("Catégorie absente");
        return Math.round(100*s);
      });
      if(scores.some(s=>s<100)){
        ecarts++;
        const longues=lhr.audits["long-tasks"].details?.items||[];
        for(const t of longues.slice(0,3)) console.log(nom,"tâche longue",Math.round(t.duration)+" ms",String(t.url||"").split("?")[0].slice(0,112));
        for(const cle of criteres){
          const categorie=lhr.categories[cle];
          for (const ref of categorie.auditRefs){
            const test=lhr.audits[ref.id];
            if(ref.weight>0 && test?.score!=null && test.score<1){
              console.log(nom,ref.id,test.displayValue||test.explanation||"",test.details?.items?.[0]?.node?.selector||"");
            }
          }
        }
      }
      const lcp=(lhr.audits["largest-contentful-paint"].numericValue/1000).toFixed(2);
      lignes.push("| ["+titre+"]("+url+") | "+scores.join(" | ")+" | "+lcp+" |");
    } catch (err) {
      console.error("Échec sur "+nom+" ("+err.name+")");
      echecs++;
      lignes.push("| ["+titre+"]("+url+") | Échec | — | — | — | — | — |");
    }
    console.log(lignes.at(-1));
  }
} finally { await chrome.kill(); }
lignes.push("","Pages sous l’objectif de 100 dans toutes les catégories — "+ecarts+". Audits incomplets — "+echecs+".","");
const synthese=lignes.join("\n");
await writeFile(new URL("rapport.md",sortie),synthese);
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,synthese);
if(ecarts||echecs)process.exitCode=1;
