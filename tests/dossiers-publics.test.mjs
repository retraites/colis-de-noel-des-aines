import test from "node:test";
import assert from "node:assert/strict";
import { resumer, sitemap } from "../portable/dossiers-publics.mjs";
import { anneesDossier } from "../lib/dossier-communal.mts";
import { metadonnees, site } from "../portable/reseaux.mjs";
import { sujet } from "../public/partager.js";

const commune=["2A001","Commune & îles","2A"];
const fiche={code:commune[0],city:commune[1],year:2025,stage:"distribue",amount:1234.56,amountKind:"depense",tax:"TTC"};
const resume=(campagnes, paiements=[])=>resumer(commune,campagnes,[],paiements,2026);

test("L’aperçu communal distingue un paiement des budgets, des commandes et des montants ambigus",()=>{
  assert.match(resume([fiche]).depense,/1\s234,56\s€ TTC/);
  assert.match(resume([fiche]).texte,/Remise attestée/);
  for(const montant of ["budget","commande","estime","devis"]){
    const annonce=resume([{...fiche,amountKind:montant}]);
    assert.equal(annonce.depense,"");
    assert.doesNotMatch(annonce.texte,/234/);
  }
  for(const bilan of [
    resume([fiche,fiche]),resume([{...fiche,city:"Ancienne commune"}]),
    resume([fiche],[{annee:2025,centimes:456}]),
  ]){
    assert.equal(bilan.depense,"");
    assert.equal(bilan.personnaliser,false);
    assert.doesNotMatch(bilan.texte,/234/);
  }
  const autre=resume([{...fiche,year:2024}]);
  assert.ok(autre.documente && !autre.remise && !autre.depense);
  assert.equal(resume([]).documente,false);
  assert.throws(()=>resumer(["../","nom","99"],[],[],[]));
});

test("L’aperçu communal parle du même Noël que la page",()=>{
  const annonce={...fiche,year:2026,stage:"annonce",amount:null,amountKind:null};
  const ancienne={...fiche,year:2011};
  for(const [lignes,debut] of [
    [[fiche,annonce,ancienne],/^Noël 2026 .* Remise à confirmer/],[[ancienne,fiche],/^Noël 2025 .* Remise attestée/],
    [[ancienne],/^Noël 2026 .* Distribution à documenter/],[[],/^Noël 2026 .* Distribution à documenter/],
  ]){
    const apercu=resume(lignes);
    assert.match(apercu.texte,debut);
    assert.equal(apercu.annee,anneesDossier(lignes,[],"",true,2026)[0].annee);
  }
  assert.equal(resume([],[{annee:2025,centimes:456}]).annee,2025);
});

test("Le plan du site renvoie uniquement aux codes fournis, une seule fois",()=>{
  const plan=sitemap(["2A001","01001"]);
  assert.match(plan,/commune-2A001\.html/);
  assert.equal(plan.split("commune-01001.html").length,2);
  assert.doesNotMatch(plan,/commune\.html|relecture\.html|alertes\.html|commune-75056/);
  assert.throws(()=>sitemap(["2A001","2A001"]));
  assert.throws(()=>sitemap(["2A001?note=privee"]));
});

test("Les liens de partage gardent le dossier et écartent les paramètres privés",()=>{
  const url=site+"commune-2A001.html";
  const {titre,texte}=resume([fiche]);
  for(const page of ["commune.html","commune-2A001.html"]) {
    const partage=sujet(site+page+"?code=2A001&remarque=privée#secret",{titre,texte,code:"2A001",actuelle:true});
    assert.equal(partage.adresse,url);
  }
  const tags=metadonnees("commune",{titre:titre+' "<exemple>"',description:texte,image:site+"visuels/communes/2A001.jpg",url});
  assert.ok(tags.includes('property="og:url" content="'+url+'"'));
  assert.ok(tags.includes('name="twitter:image" content="'+site+'visuels/communes/2A001.jpg"'));
  assert.match(tags,/Commune &amp; îles/);
  assert.doesNotMatch(tags,/<exemple>/);
});
