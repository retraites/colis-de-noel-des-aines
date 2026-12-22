import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rendre } from "../work/rendu-autonome/rendu.js";
import { fichierFragment, contenuValide, recomposer, remplir } from "./lire-fragment.mjs";
import { pages, descriptions } from "./pages.mjs";
import { application } from "./http.mjs";
import { ouvrir } from "./redaction.mjs";
import annonces from "../public/donnees/campagnes.json" with {type:"json"};
import marches from "../public/donnees/marches.json" with {type:"json"};
const liens = new Set(), p = "https://exemple.invalid/projet/";
const erreur = readFileSync("out/404.html", "utf8");
assert.match(erreur, /name="robots" content="noindex"/);
assert.match(erreur, /action="\/seniors\.html#recherche"/);
assert.match(erreur, /href="\/#registre"/);
assert.match(erreur, /name="saisie" value="1"/);
assert.doesNotMatch(erreur, /<script\b/i);
const plafond = marches.find(m => m.id === "boamp-25-3529");
if (plafond?.amount != null && plafond.code) {
  const commune = await rendre("commune", new URLSearchParams({code:plafond.code,annee:String(plafond.year)}).toString());
  assert.ok(commune.includes(plafond.amountKind) && (!plafond.period || commune.includes(plafond.period)),
    "La nature et la période du plafond de Clamart doivent accompagner son montant.");
}
// Ce qui sert aux habitants passe avant les chiffres que le collectif cherche encore.
const sansChiffre = annonces.find(c => c.code && c.eligibility && c.q==null && c.amount==null &&
  annonces.filter(a => a.code===c.code && a.year===c.year).length===1);
if (sansChiffre) {
  const dossier = await rendre("commune", new URLSearchParams({code:sansChiffre.code,annee:String(sansChiffre.year)}).toString());
  const campagne = dossier.slice(dossier.indexOf('<article class="dc-campagne"'), dossier.indexOf("</article>"));
  const fiche = await rendre("fiche", new URLSearchParams({id:sansChiffre.id}).toString());
  for (const [page,manque] of [[campagne,/[Nn]ombre de colis inconnus?</],[fiche,/>À documenter : /]]) {
    const rang = page.indexOf("Bénéficiaires");
    assert.ok(rang>0 && rang<page.search(manque), sansChiffre.id);
  }
}
const cas = { commune:"code=62099&annee=2024", fiche:"id="+annonces[0].id,
  marche:"id="+marches[0].id, seniors:"q=78000&saisie=1", export:"fichier=%2Fapi%2Fannuaire%2F2025" };
const controles = { missions:"Missions de", relecture:"Clé personnelle", index:"Rechercher", commune:"Beaurains", alertes:"Importer un fichier",
  seniors:"Versailles", contribuer:"Télécharger la proposition", methode:"tarifs.csv", fiche:"Voir", couverture:"Couverture" };
assert.equal(new Set(Object.values(descriptions)).size, Object.keys(pages).length);
for(const nom of Object.keys(pages)) {
  const h=await rendre(nom,cas[nom]);
  assert.ok(h.includes('id="contenu"') && !h.includes("Fiche introuvable"),nom);
  if(controles[nom]) assert.ok(h.includes(controles[nom]),nom);
  const html=readFileSync("out/"+nom+".html","utf8");
  assert.ok(html.includes('<meta name="description" content="'+descriptions[nom]+'">'),nom+" sans description propre");
  for (const [,lien] of (h+html).matchAll(/(?:href|src|action)="([^"]+)"/g)) {
    if (/^(https?:|#|mailto:|data:)/.test(lien)) continue;
    const url=new URL(lien.replaceAll("&amp;","&"),p+nom+".html");
    assert.ok(url.href.startsWith(p),nom+" sort du sous-dossier avec "+lien);
    const cible=url.pathname.slice("/projet/".length);
    assert.ok(existsSync(resolve("out",cible)),nom+" introuvable "+cible);
    liens.add(cible);
  }
  console.log(nom,"OK");
}
for (const fichier of readdirSync("out/assets").filter(n => n.endsWith(".js"))) {
  const js=readFileSync("out/assets/"+fichier,"utf8");
  assert.doesNotMatch(js,/chatgpt\.site|signin-with-chatgpt|oai-authenticated|cloudflare:workers|\/api\/alertes|REDACTION_EMAIL/i);
}
const manifeste=JSON.parse(readFileSync("out/.vite/manifest.json","utf8"));
const accueil=readFileSync("out/index.html","utf8");
assert.match(accueil,/class="atlas-apercu"/);
assert.match(accueil,/class="atlas-direct"><script>\(function activerPoints\(/);
assert.ok(accueil.indexOf('class="atlas-direct"') < accueil.indexOf('./visuels/carte-mobile.webp'));
assert.ok(accueil.includes("[data-panneau-direct]"));
assert.match(accueil, /html:has\(#registre:target\)\s*\{\s*scroll-behavior:\s*auto/);
for(const format of ["mobile","moyenne","large"]){
  assert.ok(accueil.includes("./visuels/carte-"+format+".webp"));
  assert.ok(existsSync("out/visuels/carte-"+format+".webp"));
}
assert.ok(accueil.includes(manifeste["../interface/carte-communale.tsx"].file));
assert.ok(!accueil.includes("/* CARTE_JS */"));
const contribution = readFileSync("out/contribuer.html","utf8");
assert.ok(contribution.includes('rel="modulepreload" href="./'+manifeste["proposer.tsx"].file+'"'));
assert.doesNotMatch(contribution, /rel="modulepreload" href="[^"]*\/(catalogue|marches|carte-communale)-/);
for (const [module,nom] of [["details","activer"],["suggestions","suggestions"],["suggestions","rechercher"],["suggestions","preparer"]]) {
  const cible=Object.values(manifeste).find(entree=>entree.name===module&&entree.isEntry);
  const produit=readFileSync("out/"+cible.file,"utf8");
  assert.match(produit,new RegExp("export\\s*\\{[^}]*\\b"+nom+"\\b"),module+" inaccessible au démarrage");
}
const moduleMissions=JSON.parse(readFileSync("out/.vite/participation.json","utf8"))["participer.tsx"];
const entreeMissions=readFileSync("out/missions.html","utf8");
const liensModules=[...entreeMissions.matchAll(/<link rel="modulepreload" href="\.\/([^"]+)"/g)].map(m=>m[1]);
assert.deepEqual(liensModules,[moduleMissions.file],"Les missions doivent garder un module initial autonome");
assert.equal(moduleMissions.imports?.length || 0,0);
assert.match(readFileSync("out/"+moduleMissions.file,"utf8"),/export\s*\{[^}]*\bactiver\b/);
const apercu=JSON.parse(entreeMissions.match(/<script id="missions-initiales" type="application\/json">([^<]+)<\/script>/)[1]);
const {missions}=JSON.parse(readFileSync("out/donnees/missions.json","utf8"));
assert.equal(apercu.total,missions.length);
assert.deepEqual(apercu.pieces,missions.slice(0,8));
assert.equal((entreeMissions.match(/<article class="panel mi-carte"/g)||[]).length,Math.min(2,missions.length));
const exportsPublics=readFileSync("out/export.html","utf8");
for (const fichier of ["preuves.json","missions.json","licence.txt"]) {
  assert.ok(exportsPublics.includes("donnees/"+fichier), "Lien manquant dans les exports "+fichier);
  assert.ok(existsSync(resolve("out/donnees",fichier)), "Export manquant "+fichier);
}
const catalogue=JSON.parse(readFileSync("out/donnees/preuves.json","utf8"));
assert.equal(catalogue.preuves.filter(p=>p.nature==="campagne").length,annonces.length);
assert.equal(catalogue.preuves.filter(p=>p.nature==="marche").length,marches.length);
assert.deepEqual(apercu.annees,[...new Set(missions.map(m=>m.annee).filter(Boolean))].sort((a,b)=>b-a));
const total = Object.create(null);
const communesAttendues = new Set(JSON.parse(readFileSync("out/donnees/communes.json","utf8")).map(c=>c[0]));
for (const fichier of readdirSync("out/fiches")) {
  const type = fichier.split("-")[0];
  const {debut,commun,corps,fin,modele,sansFiche}=JSON.parse(readFileSync("out/fiches/"+fichier,"utf8"));
  for (const [id,morceaux] of Object.entries(corps)) {
    const fiche=recomposer(commun,morceaux);
    assert.equal(fichierFragment(type,id), fichier);
    assert.ok(contenuValide(debut+fiche+fin) && !fiche.includes("<h1>Fiche introuvable</h1>"),id);
    total[type]=(total[type]||0)+1;
    // Le dossier communal donne lui-même les campagnes, la recherche y renvoie.
    assert.ok(!fiche.includes("seniors.html?q="),id);
    if (type==="commune") communesAttendues.delete(id);
  }
  for (const [code,valeurs] of Object.entries(sansFiche || {})) {
    assert.ok(type==="commune" && !Object.hasOwn(corps,code) && fichierFragment(type,code)===fichier,code);
    assert.ok(contenuValide(debut+remplir(modele,valeurs)+fin),code);
    communesAttendues.delete(code);
  }
}
assert.deepEqual([...communesAttendues],[],"Chaque commune doit s'ouvrir sans charger tout le registre");
assert.equal(total.fiche,annonces.length);
assert.equal(total.marche,marches.length);
assert.ok(total.commune && total.annuel);
console.log("Dossiers vérifiés",total);
const db=ouvrir(":memory:");
const app=application(db);
for (const lien of liens) assert.equal((await app(new Request("https://test.invalid/"+lien,{method:"HEAD"}))).status,200,lien);
const config=await (await app(new Request("https://test.invalid/configuration.json"))).json();
assert.equal(config.depot,"./api/propositions");
assert.equal(JSON.parse(readFileSync("out/configuration.json","utf8")).depot,"");
db.close();
console.log(liens.size,"destinations vérifiées, sous-dossier, serveur et fichiers statiques.");
