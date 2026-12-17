import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadImage } from "@napi-rs/canvas";
import campagnes from "../public/donnees/campagnes.json" with {type:"json"};
import centres from "../data/centres-campagnes.json" with {type:"json"};
import { classerCampagnes } from "../lib/carte-territoires.mts";
import { vuesCarte } from "../lib/carte-contours.mts";
import { etiquettes } from "../lib/carte-libelles.mts";
import { genererReperes } from "../portable/reperes-carte.mjs";
import { disposer, formats, genererApercus, masqueApercu, indexApercus, scriptPoints } from "../portable/apercu-carte.mjs";
import { lireVue } from "../lib/navigation-registre.mts";

test("Les paramètres de partage conservent l’aperçu, les vrais filtres attendent leurs propres points", () => {
  const annees = [...new Set(campagnes.map(c=>c.year))];
  for (const q of ["", "?utm_source=x", "?fbclid=exemple&affichage=carte", "?vue=campagnes&annee=toutes",
    "?affichage=carte&page=2&tri=nom", "?annee=0000", "?page=2", "?vue=communes", "?vue=marches",
    "?affichage=liste", "?montant=depense", "?famille=festif", "?q=a", "?statut=distribue",
    "?region=Occitanie", "?departement=87&affichage=carte", "?utm_source=x&annee=2025"]) {
    const {tab,vue:{affichage,f}} = lireVue(q, [2026], annees);
    const masque = tab !== "campagnes" || affichage !== "carte" || !!(f.year || f.region || f.dept || f.stage || f.family || f.money || f.q);
    assert.equal(masqueApercu(q, annees.map(String)), masque, q);
  }
});

test("Chaque format de l’aperçu conserve exactement les communes et territoires de la vue initiale", async () => {
  const geo = JSON.parse(await readFile(new URL("../public/donnees/carte/metropole.geojson",import.meta.url)));
  const {territoires, collectivites} = classerCampagnes(campagnes, centres, "");
  const vue = vuesCarte(territoires, collectivites).get("metropole");
  const plans = formats.map(taille=>disposer(vue,geo,taille));
  const index = indexApercus(vue, plans, {});
  assert.equal(index.communes.length, vue.points.length);
  for (const [i, taille] of formats.entries()) {
    const plan = plans[i];
    const cadre = index.cadres[i];
    assert.equal(cadre.largeur, taille.largeur);
    assert.equal(cadre.hauteur, taille.y);
    for (const [n,{pos,villes,nombre}] of plan.groupes.entries()) {
      const presents = index.communes.filter(ligne=>ligne[3+i]===n);
      assert.equal(presents.length,nombre);
      assert.deepEqual(presents.map(ligne=>ligne[0]).sort(),villes.map(v=>v.code).sort());
      assert.deepEqual(cadre.groupes[n],[pos.x-taille.x/2,pos.y-taille.y/2]);
      if (nombre===1) assert.deepEqual(index.fiches[villes[0].code].map(f=>f[1]),villes[0].fiches.map(f=>f.id));
    }
    for (const [n,{pos,surface}] of plan.territoires.entries()) {
      assert.equal(index.zones[n][0],surface.code);
      assert.deepEqual(cadre.territoires[n],[pos.x-taille.x/2,pos.y-taille.y/2]);
      assert.deepEqual(index.fiches[surface.code].map(f=>f[1]),surface.fiches.map(f=>f.id));
    }
    const codes = plan.groupes.flatMap(g => g.villes.map(p => p.code));
    assert.deepEqual(codes.sort(), vue.points.map(p => p.code).sort());
    assert.deepEqual(plan.territoires.map(t=>t.surface.code), vue.surfaces.map(t=>t.code));
    for (const {pos} of [...plan.groupes, ...plan.territoires]) {
      assert.ok(pos.x >= 16 && pos.x <= taille.x - 16 && pos.y >= 16 && pos.y <= taille.y - 16);
    }
    assert.ok(plan.projeter(50,2).y < plan.projeter(43,2).y);
    assert.ok(plan.projeter(48,-4).x < plan.projeter(48,7).x);
  }
});

test("Un nom ou un titre ne peut pas interrompre le script des repères", () => {
  const script=scriptPoints({nom:"</script><img src=x>",titre:"'&<b>\n\u2028"});
  assert.equal(script.match(/<\/script>/gi).length,1);
  assert.ok(!script.includes("<img"));
  assert.ok(!script.includes("<b>"));
  assert.doesNotThrow(()=>new Function(script.slice(8,-9)));
});

test("Les villes ne masquent ni un repère de campagne ni un autre libellé", () => {
  const point = [1,2,"Ville",3];
  const nommer = zones => etiquettes("test",[point,point],[],5,{x:300,y:150},zones,
    ()=>({x:100,y:60}),()=>42);
  assert.equal(nommer([]).length,1);
  assert.equal(nommer([{x:0,y:0,w:300,h:150}]).length,0);
});

test("Les aperçus locaux sont des images WebP légères adaptées aux proportions de la carte", async t => {
  const dossier = await mkdtemp(join(tmpdir(),"carte-colis-"));
  t.after(() => rm(dossier,{recursive:true,force:true}));
  const sortie = pathToFileURL(dossier+"/");
  await genererReperes(sortie);
  await genererApercus(sortie);
  await Promise.all(formats.map(async format => {
    const fichier = await readFile(new URL("visuels/carte-"+format.nom+".webp",sortie));
    assert.equal(fichier.toString("ascii",8,12), "WEBP");
    assert.ok(fichier.length < 120*1024);
    const image = await loadImage(fichier);
    assert.equal(image.width/image.height,format.largeur/format.y);
    assert.ok(image.height > format.y);
  }));
});
