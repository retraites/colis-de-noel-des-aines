// Rendu de la vue initiale seulement. Les autres sélections passent directement à Leaflet.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { classerCampagnes } from "../lib/carte-territoires.mts";
import { vuesCarte, cadreDuFond } from "../lib/carte-contours.mts";
import { indexCommunes } from "../lib/carte-groupes.mts";
import { etiquettes } from "../lib/carte-libelles.mts";
import { ecartGroupes, emplacement, espacement, margesCarte, stylesCarte } from "../lib/carte-disposition.mts";
import { filtresAvances, registreInitial } from "../lib/navigation-registre.mts";
import { normaliserRecherche } from "../lib/recherche.mts";
import { activerPoints } from "./points-directs.mjs";

// La réserve latérale du fond laisse l’écran rogner les pays voisins, sans
// étirer la carte ni couper de communes selon les proportions du conteneur.
export const formats = [
  {nom:"mobile", x:356, y:402, largeur:464},
  {nom:"moyenne", x:590, y:408, largeur:744},
  {nom:"large", x:900, y:576, largeur:1056},
];

// Exécuté avant le premier affichage du registre, y compris depuis un lien
// partagé. Les paramètres de suivi et le tri ne modifient pas la géographie.
export function masqueApercu(recherche, annees) {
  const u = new URLSearchParams(recherche);
  const page = Number(u.get("page"));
  return ["communes","marches"].includes(u.get("vue")) || u.get("affichage") === "liste" ||
    (!u.has("affichage") && Number.isSafeInteger(page) && page > 1) ||
    ["q","region","departement","statut"].some(k => !!u.get(k)) ||
    annees.includes(u.get("annee")) || ["depense","1"].includes(u.get("montant")) ||
    ["noel","festif","festif-solidaire"].includes(u.get("famille"));
}

// Web Mercator, même cadrage et même arrondi au dixième de zoom que fitBounds.
function projection(cadre, taille) {
  const [s, o, n, e] = cadre;
  const {gauche, droite, haut, bas} = margesCarte(taille.x, "metropole");
  const x = lon => 256 * (0.5 + lon / 360);
  const y = lat => 128 * (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI);
  const facteur = Math.min((taille.x - gauche - droite) / (x(e) - x(o)),
    (taille.y - haut - bas) / (y(s) - y(n)));
  const zoom = Math.floor(Math.round(Math.log2(facteur) * 1000) / 100) / 10;
  const k = 2 ** zoom;
  const ox = Math.round(((x(o) + x(e)) * k + droite - gauche - taille.x) / 2);
  const oy = Math.round(((y(s) + y(n)) * k + bas - haut - taille.y) / 2);
  const projeter = (lat, lon) => ({x: Math.round(x(lon) * k) - ox, y: Math.round(y(lat) * k) - oy});
  return {projeter, zoom};
}

export function disposer(vue, fond, taille) {
  const cadre = cadreDuFond(fond, "metropole");
  const inclure = (lat,lon) => {
    cadre[0] = Math.min(cadre[0],lat);
    cadre[1] = Math.min(cadre[1],lon);
    cadre[2] = Math.max(cadre[2],lat);
    cadre[3] = Math.max(cadre[3],lon);
  };
  for (const p of vue.points) inclure(p.lat,p.lon);
  for (const {cadre:[s,o,n,e]} of vue.surfaces) { inclure(s,o); inclure(n,e); }
  const {projeter, zoom} = projection(cadre, taille);
  const {x,y} = taille;
  const interdits = [
    {gauche:x-79, droite:x+9, haut:-9, bas:127},
    {gauche:x-77, droite:x+9, haut:97, bas:183},
    {gauche:-14, droite:124, haut:y-46, bas:y+14},
  ];
  const placer = (lat,lon) => emplacement(projeter(lat,lon), taille, interdits);
  const territoires = vue.surfaces.map(surface => {
    const pos = placer(...surface.ancre);
    interdits.push({gauche:pos.x-espacement, droite:pos.x+espacement,
      haut:pos.y-espacement, bas:pos.y+espacement});
    return {surface, pos};
  });
  const [s,o,n,e] = cadre;
  const groupes = indexCommunes(vue.points).groupes([o,s,e,n], zoom, placer,
    ecartGroupes(x, zoom, vue.points.length <= 8));
  if (groupes.reduce((s,g)=>s+g.nombre,0) !== vue.points.length) throw Error("Aperçu incomplet");
  return {projeter, zoom, groupes, territoires};
}

function tracer(ctx, geo, projeter, style) {
  const {type, coordinates} = geo;
  const ferme = type.endsWith("Polygon");
  const lignes = type === "MultiPolygon" ? coordinates.flat() :
    type === "LineString" ? [coordinates] : coordinates;
  ctx.beginPath();
  for (const ligne of lignes) {
    let precedent;
    for (const [lon,lat] of ligne) {
      const p = projeter(lat,lon);
      if (!precedent) ctx.moveTo(p.x,p.y);
      else if (p.x !== precedent.x || p.y !== precedent.y) ctx.lineTo(p.x,p.y);
      precedent = p;
    }
    if (ferme) ctx.closePath();
  }
  if (style.fillColor) {
    ctx.fillStyle = style.fillColor;
    ctx.fill("evenodd");
  }
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.weight;
  ctx.stroke();
}

function dessiner(vue, fond, villes, taille, plan) {
  const {projeter, zoom, groupes, territoires} = plan;
  const {x, y, largeur} = taille;
  const densite = taille.nom === "mobile" ? 2 : 1.5;
  const canvas = createCanvas(largeur * densite, y * densite);
  const ctx = canvas.getContext("2d");
  ctx.scale(densite, densite);
  ctx.fillStyle = "#e0edef";
  ctx.fillRect(0,0,largeur,y);
  ctx.translate((largeur-x)/2,0);
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const reserves = [{x:x-63,y:6,w:58,h:165},{x:0,y:y-30,w:109,h:30}];
  for (const f of fond.features) {
    const nature = f.properties.nature;
    if (nature !== "limite" || zoom >= 6) tracer(ctx, f.geometry, projeter, stylesCarte[nature]);
  }
  for (const {surface, pos} of territoires) {
    tracer(ctx, surface.geo, projeter, {color:"#633993",weight:2,fillColor:"#9560cf42"});
    reserves.push({x:pos.x-13,y:pos.y-13,w:26,h:26});
  }
  function pastille(pos, largeur, hauteur, fond, bord, epaisseur) {
    ctx.beginPath();
    ctx.roundRect(pos.x-largeur/2, pos.y-hauteur/2, largeur, hauteur, hauteur/2);
    ctx.fillStyle = fond;
    ctx.fill();
    ctx.lineWidth = epaisseur + 3;
    ctx.strokeStyle = "#fffdf6";
    ctx.stroke();
    ctx.lineWidth = epaisseur;
    ctx.strokeStyle = bord;
    ctx.stroke();
  }
  ctx.font = "700 11px CarteSans";
  for (const {pos, nombre, villes} of groupes) {
    const texte = nombre.toLocaleString("fr-FR");
    const w = nombre > 1 ? Math.max(23, Math.ceil(ctx.measureText(texte).width)+8) : 12;
    const h = nombre > 1 ? 23 : 12;
    reserves.push({x:pos.x-w/2-2,y:pos.y-h/2-2,w:w+4,h:h+4});
    if (nombre > 1) {
      pastille(pos, w-1, h-1, "#e3efe4", "#64947b", 1);
      ctx.fillStyle = "#184738";
      ctx.fillText(texte,pos.x,pos.y);
    } else if (villes[0].remise) pastille(pos,11,11,"#286047","#174b37",1);
    else pastille(pos,9.5,9.5,"#fff5e0","#a2542e",2.5);
  }
  for (const {pos} of territoires) {
    ctx.save();
    ctx.translate(pos.x,pos.y);
    ctx.rotate(Math.PI/4);
    ctx.beginPath();
    ctx.roundRect(-6.5,-6.5,13,13,3);
    ctx.fillStyle = "#583584";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fffefa";
    ctx.stroke();
    ctx.restore();
  }
  const polices = {ville:"700 12px CarteSans",pays:"600 11px CarteSans",mer:"15px CarteMer"};
  const couleurs = {ville:"#344a40",pays:"#69705e",mer:"#567b82"};
  const campagnes = vue.points.map(p=>[p.lon,p.lat,p.nom,9]);
  const labels = etiquettes("metropole", villes, campagnes, zoom, taille, reserves, projeter, (nom,genre) => {
    ctx.font = polices[genre];
    return ctx.measureText(nom).width;
  });
  for (const {nom,genre,x,y,w,ancre} of labels) {
    const texte = genre === "pays" ? nom.toUpperCase() : nom;
    ctx.font = polices[genre];
    ctx.strokeStyle = genre === "mer" ? "#e0edef" : "#fffef7";
    ctx.lineWidth = 2.5;
    ctx.strokeText(texte,x+w/2,y+9);
    ctx.fillStyle = couleurs[genre];
    ctx.fillText(texte,x+w/2,y+9);
    if (ancre) pastille(ancre,3,3,"#59665c","#59665c",1);
  }
  return canvas.encode("webp", 82);
}

// Une seule ligne par commune pour les trois cadrages. Le numéro de groupe
// désigne exactement la pastille dessinée, même si les dimensions changent.
export function indexApercus(vue, plans, departements) {
  const ordre = new Intl.Collator("fr",{sensitivity:"base"});
  const villes = [...vue.points].sort((a,b) => ordre.compare(a.nom,b.nom) || a.code.localeCompare(b.code));
  const index = new Map(villes.map(p => [p.code, [p.code, p.nom, +p.remise]]));
  const fiches = {};
  const archives = {};
  const extraire = p => { fiches[p.code] = p.fiches.map(f => [f.year,f.id,f.title]); };
  for (const p of villes) {
    const autres = p.fiches.filter(f => f.code && f.code !== p.code);
    if (autres.length) archives[p.code] = autres.map(f => [f.code,f.city,f.year]);
  }
  const zones = vue.surfaces.map(s => {
    extraire(s);
    return [s.code,s.nom,s.type];
  });
  const cadres = plans.map(({groupes, territoires}, i) => {
    const {x,y,largeur} = formats[i];
    const position = ({pos}) => [pos.x-x/2, pos.y-y/2];
    groupes.forEach((g,n) => {
      if (g.nombre === 1) extraire(g.villes[0]);
      for (const p of g.villes) {
        const ligne = index.get(p.code);
        if (ligne?.length !== i+3) throw Error("Commune en double dans l’aperçu");
        ligne.push(n);
      }
    });
    if (villes.some(p=>index.get(p.code).length !== i+4)) throw Error("Groupe absent de l’aperçu");
    return {largeur, hauteur:y, groupes:groupes.map(position), territoires:territoires.map(position)};
  });
  const depts = Object.fromEntries(villes.map(p=>[p.code.slice(0,2), departements[p.dept]?.[0] || p.dept]));
  return {communes:[...index.values()], cadres, zones, fiches, archives, depts};
}

export function scriptPoints(donnees) {
  // Les noms et les titres sont des données. Ils ne doivent jamais pouvoir
  // terminer le script ou insérer du balisage dans la page.
  const index = JSON.stringify(donnees).replaceAll("<","\\u003c");
  return '<script>(' + activerPoints.toString() + ')(document.currentScript.parentElement,' +
    index + ',' + normaliserRecherche.toString() + ')</script>';
}

export async function genererApercus(sortie) {
  const json = async chemin => JSON.parse(await readFile(new URL(chemin, import.meta.url)));
  const [campagnes, centres, fond, villes, departements] = await Promise.all([
    json("../public/donnees/campagnes.json"), json("../data/centres-campagnes.json"),
    json("../public/donnees/carte/metropole.geojson"), json(new URL("donnees/carte/reperes-metropole.json",sortie)),
    json("../data/departements.json"),
  ]);
  const {tab, vues} = registreInitial(0);
  const {f, affichage} = vues.campagnes;
  if (tab !== "campagnes" || affichage !== "carte" || f.year || f.q || filtresAvances(f).length) {
    throw Error("Adapter l’aperçu au nouveau filtre initial du registre");
  }
  const {territoires, collectivites} = classerCampagnes(campagnes, centres, f.year);
  const vue = vuesCarte(territoires, collectivites).get("metropole");
  for (const [nom, alias] of [["dm-sans","CarteSans"],["dm-serif-italic","CarteMer"]]) {
    const police = new URL("../public/fonts/"+nom+".woff2",import.meta.url);
    if (!GlobalFonts.registerFromPath(fileURLToPath(police), alias)) throw Error("Police du fond absente");
  }
  await mkdir(new URL("visuels/",sortie),{recursive:true});
  const plans = formats.map(format=>disposer(vue, fond, format));
  await Promise.all(formats.map(async (format,i) => {
    const webp = await dessiner(vue, fond, villes, format, plans[i]);
    await writeFile(new URL("visuels/carte-"+format.nom+".webp", sortie), webp);
  }));
  const annees = [...new Set(campagnes.map(c=>String(c.year)))].filter(a=>/^\d{4}$/.test(a));
  const garde = '<script>if(location.search && (' + masqueApercu.toString() + ')(location.search,' +
    JSON.stringify(annees) + '))document.documentElement.setAttribute("data-criteres","")</script>';
  return {garde, points:scriptPoints(indexApercus(vue, plans, departements))};
}
