import {test} from "node:test";
import assert from "node:assert/strict";
import {lignesRegistre} from "../portable/catalogue-registre.mjs";
import {classerCampagnes} from "../lib/carte-territoires.mts";
import {depenseConstatee} from "../lib/dossier-communal.mts";
import campagnes from "../public/donnees/campagnes.json" with {type:"json"};
import centres from "../data/centres-campagnes.json" with {type:"json"};

test("Le registre léger garde tout le contenu des points, des listes et des filtres",()=>{
  const lignes=lignesRegistre(campagnes);
  assert.equal(lignes.length,campagnes.length);
  for(const [i,c] of campagnes.entries()){
    const r=lignes[i];
    for (const nom of ["id","code","city","dept","region","org","title","family","year","q","approx",
      "stage","amount","amountKind","tax","unit","unitKind","unitTax","eligibility","tarifs"]) {
      assert.deepEqual(r[nom],c[nom]);
    }
    assert.ok(!("sources" in r) && !("note" in r) && !("observations" in r));
    assert.equal(depenseConstatee(r),depenseConstatee(c));
  }
  const groupes=liste=>JSON.stringify(classerCampagnes(liste,centres,""),
    (k,v)=>k==="fiches"||k==="aLocaliser"?v.map(c=>c.id):v);
  assert.equal(groupes(lignes),groupes(campagnes));
});
