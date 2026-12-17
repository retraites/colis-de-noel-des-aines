import test from "node:test";
import assert from "node:assert/strict";
import { sujet, destinations } from "../public/partager.js";
import { pages } from "../portable/pages.mjs";
import { metadonnees } from "../portable/reseaux.mjs";
import { readFileSync } from "node:fs";

const racine = "https://exemple.invalid/carte/";
const arrivee = page => racine + page + ".html?code=00000&cle=privee&q=test#confidentiel";
const commune = {code:"2A004", annee:"2025", titre:"Ajaccio", texte:"Un indice à vérifier", etiquette:"Dossier communal"};

test("Seules les références du dossier affiché sont partageables", () => {
  const d = sujet(arrivee("commune"),commune);
  assert.equal(d.adresse, racine+"commune.html?code=2A004&annee=2025");
  for (const page of ["marche","fiche"]) {
    assert.equal(sujet(arrivee(page),{...commune,id:"a-b_1"}).adresse,racine+page+".html?id=a-b_1");
    assert.equal(sujet(arrivee(page),{...commune,id:"a&source=xxx"}).adresse,racine);
  }
  for (const page of ["index","relecture","alertes","confidentialite","commune","inconnue"]) {
    assert.equal(sujet(arrivee(page),null,{titre:"Privé",texte:"Personnel"}).adresse,racine);
  }
  for (const [nom,lien] of destinations(d).liens) {
    const u = new URL(lien);
    assert.ok(["https:","mailto:"].includes(u.protocol));
    assert.ok(decodeURIComponent(lien).includes(d.adresse),nom);
    assert.doesNotMatch(lien,/privee|confidentiel|00000/);
  }
  assert.equal(new URL(destinations(d).liens.find(a=>a[0]==="Facebook")[1]).searchParams.get("u"),d.adresse);
});

test("Toutes les pages proposent l’installation et un aperçu social sans imposer une URL de dossier générique", () => {
  for (const page of Object.keys(pages)) {
    const head = metadonnees(page);
    for (const mot of ["./app.webmanifest","./pwa.js","./partager.js","og:title","og:description","og:image","twitter:card","summary_large_image"]) {
      assert.ok(head.includes(mot),page+" "+mot);
    }
    assert.equal(head.includes('property="og:url"'), !["commune","fiche","marche"].includes(page));
    assert.equal(head.includes("./droits.js"),page==="confidentialite");
    assert.doesNotMatch(head,/<script[^>]+src="https?:|undefined/);
  }
});

test("Les dimensions des PNG correspondent au manifeste et aux métadonnées", () => {
  for (const [nom,w,h=w] of [["visuels/partage-noel",1200,630],["icones/192",192],["icones/apple",180],["icones/512",512],["icones/maskable",512]]) {
    const image = readFileSync(new URL("../public/"+nom+".png",import.meta.url));
    assert.equal(image.readUInt32BE(16),w);
    assert.equal(image.readUInt32BE(20),h);
  }
});
