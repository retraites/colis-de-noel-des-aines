import {readFile, readdir, writeFile} from "node:fs/promises";
import {site, metadonnees} from "./reseaux.mjs";
import {pages} from "./pages.mjs";
import {imagesCommunes} from "./images-communes.mjs";
import {recomposer} from "./lire-fragment.mjs";
import {depenseConstatee, noelEnCours, noelEnTete} from "../lib/dossier-communal.mts";
import edition from "../data/edition.json" with {type:"json"};

const codeValide = /^(?:[0-9]{5}|2[AB][0-9]{3})$/;
const html = s => String(s).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const euros = n => new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR",minimumFractionDigits:0,maximumFractionDigits:2}).format(n);
const fichier = code => "commune-" + code + ".html";
const exclure = new Set(["relecture","alertes","commune","fiche","marche","export"]);

export function resumer([code,nom,departement], campagnes, marches, paiements, enCours) {
  if (!codeValide.test(code) || !nom || typeof nom!=="string") throw Error("Commune invalide");
  const annee = noelEnTete([...campagnes.map(c=>c.year),...paiements.map(p=>p.annee)],enCours);
  const saison = campagnes.filter(c=>c.year===annee);
  const remise = saison.some(c=>c.stage==="distribue");
  // Jamais d’addition de dépenses, ni de mélange d’anciens périmètres.
  const courant = saison.length === 1 && saison[0].city === nom && saison[0].code === code ? saison[0] : null;
  const reglements = paiements.filter(p=>p.annee===annee);
  const total = courant && depenseConstatee(courant) && reglements.every(p=>p.centimes===Math.round(courant.amount*100));
  const depense = total ? euros(courant.amount)+" "+(courant.tax || "· fiscalité non précisée") : "";
  const constate = depense || reglements.length || saison.some(depenseConstatee);
  const situation = remise ? "Remise attestée." : saison.length ? "Remise à confirmer." : "Distribution à documenter.";
  const appel = depense ? "Dépense constatée de " + depense + "." : constate ?
    "Consultez les dépenses et leur périmètre sur les fiches." : remise ?
    "Aidez-nous à retrouver la dépense réelle." : "Avez-vous une source publique à partager ?";
  return {code,nom,departement,annee,remise,depense,
    documente:!!(campagnes.length || marches.length || paiements.length),
    titre:nom+" ("+departement+") · Colis de Noël des aînés",
    texte:"Noël "+annee+" à "+nom+" · "+situation+" "+appel,
    personnaliser:!!(campagnes.length || marches.length) && (!constate || !!depense)};
}

export function sitemap(codes) {
  const adresses=Object.keys(pages).filter(p=>!exclure.has(p)).map(p=>p==="index" ? "" : p+".html");
  for (const code of codes) {
    if (!codeValide.test(code)) throw Error("URL de dossier invalide");
    adresses.push(fichier(code));
  }
  if(adresses.length>50000 || new Set(adresses).size!==adresses.length) throw Error("Plan à scinder ou doublon");
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
    adresses.map(url=>"<url><loc>"+html(site+url)+"</loc></url>").join("\n")+"\n</urlset>\n";
}

function pageLocale(d, css, corps) {
  const canonique=site+fichier(d.code);
  const image = d.personnaliser ? site+"visuels/communes/"+d.code+".jpg" : "";
  const contenu = corps || '<main class="wrap sub-main" id="contenu"><h1>'+html(d.nom)+'</h1><p>'+html(d.texte)+'</p>'+
    '<a href="./contribuer.html?code_insee='+d.code+'&amp;commune='+encodeURIComponent(d.nom)+'&amp;annee='+d.annee+'">Proposer une source</a> · <a href="./index.html">Accueil</a></main>';
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta name="referrer" content="strict-origin-when-cross-origin"><title>'+html(d.titre)+'</title>'+
    '<meta name="description" content="'+html(d.texte)+'"><link rel="canonical" href="'+canonique+'">'+
    (d.documente ? "" : '<meta name="robots" content="noindex,follow">')+
    metadonnees("commune",{titre:d.titre, description:d.texte, image, url:canonique})+
    '<link rel="icon" href="./favicon.svg"><link rel="stylesheet" href="./assets/'+css+'"></head><body>'+
    '<div id="panier"'+(corps?' data-prerendu="1" data-dossier="1"':'')+'>'+contenu+'</div>'+
    '<script type="module" src="./dossier.js"></script></body></html>';
}

export async function publierDossiers(sortie, css, demarrage) {
  const charger=async f=>JSON.parse(await readFile(new URL(f,sortie),"utf8"));
  const [villes, campagnes, marches, paiements, fragments]=await Promise.all([
    ...["communes","campagnes","marches","paiements"].map(n=>charger("donnees/"+n+".json")),
    readdir(new URL("fiches/",sortie))
  ]);
  const index = liste => Map.groupBy(liste,r=>r.code);
  const groupes = [campagnes,marches,paiements].map(index);
  const enCours = noelEnCours(edition.date);
  const dossiers = new Map(villes.map(v=>[v[0],resumer(v,...groupes.map(m=>m.get(v[0])||[]),enCours)]));
  if(dossiers.size!==villes.length) throw Error("Doublon communal");
  const aIndexer=[...dossiers.values()].filter(d=>d.documente);
  const images=aIndexer.filter(d=>d.personnaliser);
  // Garantir que la croissance du registre ne sature pas le stockage Pages.
  // Les remises du Noël mis en avant et leurs dépenses ont priorité sur les images d'archives.
  images.sort((a,b)=>Number(!!b.depense)-Number(!!a.depense)||Number(b.remise)-Number(a.remise)||a.code.localeCompare(b.code));
  for (const d of images.splice(5200)) d.personnaliser=false;
  await Promise.all([
    writeFile(new URL("dossier.js",sortie),demarrage),
    writeFile(new URL("sitemap.xml",sortie),sitemap(aIndexer.map(d=>d.code).sort())),
    writeFile(new URL("robots.txt",sortie),"User-agent: *\nAllow: /\nSitemap: "+site+"sitemap.xml\n"),
  ]);
  let octets=0;
  const ecrire=async(d,corps)=>{
    const texte=pageLocale(d,css,corps);
    octets+=Buffer.byteLength(texte);
    await writeFile(new URL(fichier(d.code),sortie),texte);
  };
  const stockes=new Set();
  for(const f of fragments.filter(n=>/^commune-\d+\.json$/.test(n))){
    const {debut,fin,commun,corps}=await charger("fiches/"+f);
    await Promise.all(Object.entries(corps).map(async([code,morceaux])=>{
      const d=dossiers.get(code);
      if(!d)return;
      stockes.add(code);
      await ecrire(d,debut+recomposer(commun,morceaux)+fin);
    }));
  }
  const manquants=[...dossiers.values()].filter(d=>!stockes.has(d.code));
  if(manquants.some(d=>d.documente))throw Error("Dossier documenté absent du rendu");
  // Les communes sans source ont un lien partageable, exclu du sitemap.
  for(let n=0;n<manquants.length;n+=64)await Promise.all(manquants.slice(n,n+64).map(d=>ecrire(d)));
  await imagesCommunes(sortie,images);
  console.log(dossiers.size+" aperçus locaux, "+aIndexer.length+" dossiers documentés dans le sitemap, "+images.length+" images, "+Math.ceil(octets/1e6)+" Mo HTML.");
}
