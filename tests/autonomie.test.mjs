import { test } from "node:test";
import assert from "node:assert/strict";
import { relatif } from "../lib/chemins.mts";
import { changerSuivis, lireSauvegarde, nouvellesFiches, reunirSuivis, sauvegarde } from "../lib/suivis-locaux.mts";
import { ouvrir, exporter, importer, decider } from "../portable/redaction.mjs";
import { application } from "../portable/http.mjs";

const code = "62099";
const villes = new Map([[code, [code, "Beaurains", "62"]], ["18262", ["18262", "Thauvenay","18"]]]);
const fiches = [{code, id:"initiale",year:2025}, {code:"18262",id:"ailleurs",year:2024}];
const avant = changerSuivis([], { action: "suivre", code }, fiches);

test("Suivis locaux transférables sans données de compte, y compris les archives et acquittements tardifs", () => {
  const exporte = JSON.stringify(sauvegarde(avant));
  assert.deepEqual(Object.keys(JSON.parse(exporte).suivis[0]), ["code","lues"]);
  const autre = lireSauvegarde(exporte);
  assert.deepEqual(autre, avant);
  assert.deepEqual(nouvellesFiches(autre, villes, fiches)[0].nouvelles, []);
  const maj = [...fiches, {code,id:"ancienne",year:2010}, {code,id:"recente",year:2026}];
  const confirme = changerSuivis(autre, {action:"suivre",code}, maj);
  assert.deepEqual(confirme, avant);
  const lu = changerSuivis(confirme, { action:"lire",code,ids:["ancienne","ailleurs"] }, maj);
  assert.deepEqual(lu[0].lues, ["initiale","ancienne"]);
  assert.deepEqual(nouvellesFiches(lu,villes,maj)[0].nouvelles.map(f => f.id), ["recente"]);
  assert.deepEqual(changerSuivis(lu,{action:"retirer",code},maj), []);
  const fusion = reunirSuivis(lu,[...autre, {code:"18262",lues:[]}],villes);
  assert.equal(fusion.length,2);
  assert.deepEqual(fusion[0],lu[0]);
  assert.deepEqual(reunirSuivis(fusion,fusion,villes),fusion);
  assert.throws(() => reunirSuivis(lu,[{code:"99999",lues:[]}],villes));
  assert.equal(lu.length,1);
});

test("Rejet des sauvegardes inconnues ou incohérentes avant toute écriture", () => {
  for (const data of [null, {}, {...sauvegarde([]),version:2}, sauvegarde([null]), sauvegarde([{code,lues:[true]}]),
    sauvegarde([...avant,...avant]), sauvegarde([{code:"__proto__",lues:[]}]), sauvegarde([{code,lues:["../../x"]}])])
    assert.throws(() => lireSauvegarde(JSON.stringify(data)));
  assert.throws(() => lireSauvegarde("{"));
});

test("Les chemins et les liens de partage fonctionnent à la racine et sous un préfixe", () => {
  for (const base of ["https://exemple.org/","https://exemple.org/panier-public/"]) {
    for (const [adresse, fichier] of [["/#registre","index.html#registre"],["/fiche/a-b#sources","fiche.html?id=a-b#sources"],
      ["/commune/2A004?annee=2024#base","commune.html?code=2A004&annee=2024#base"],
      ["/marches.csv","marches.csv"],["/donnees/communes.json","donnees/communes.json"],["/seniors?q=01400#recherche","seniors.html?q=01400#recherche"]]) {
      assert.equal(new URL(relatif(adresse),base + "alertes.html").href,base+fichier);
    }
    assert.equal(relatif(base),base);
  }
  assert.equal(relatif("#registre"),"#registre");
});

const depot = {
  code_insee: code, commune:"Beaurains", annee:"2024", organisme:"CCAS",
  source:"https://mairie.example/conseil.pdf", observations:"Les aînés de 70 ans reçoivent un colis pour Noël.",
  fiche:"", reference:"proposition-locale-0001",
};
const deposer = (http, objet, origin="https://panier.example") =>
  http(new Request("https://panier.example/api/propositions", {method:"POST",
    headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(objet)}));

test("Serveur facultatif sans compte, réception, doublon, modération privée et transfert JSON réversible", async t => {
  const base=ouvrir(":memory:"), seconde=ouvrir(":memory:");
  t.after(() => {base.close(); seconde.close();});
  const http=application(base,"https://statique.example");
  assert.equal((await deposer(http,depot,"https://ailleurs.example")).status,403);
  assert.equal((await deposer(http,{...depot,etat:"integree"})).status,400);
  const r=await deposer(http,depot,"https://statique.example");
  assert.equal(r.status,201);
  assert.equal(r.headers.get("access-control-allow-origin"),"https://statique.example");
  const recu=await r.json();
  assert.equal(recu.etat,"a_verifier");
  assert.equal((await deposer(http,depot)).status,200);
  assert.equal((await http(new Request("https://panier.example/api/propositions"))).status,405);
  assert.equal((await http(new Request("https://panier.example/prive/redaction.sqlite"))).status,404);
  assert.equal((await http(new Request("https://panier.example/api/relecture/export"))).status,404);
  assert.throws(() => decider(base,recu.id,"integree","à relire","inconnue"));
  decider(base,recu.id,"retenue","Décision vérifiée.");
  const original=JSON.parse(JSON.stringify(exporter(base)));
  assert.equal(original.propositions.length,1);
  assert.equal(original.decisions[0].apres,"retenue");
  assert.deepEqual(await importer(seconde,original),{ajouts:1,historique:1});
  assert.deepEqual(await importer(seconde,original),{ajouts:0,historique:0});
  assert.deepEqual(JSON.parse(JSON.stringify(exporter(seconde))),original);
  const p=original.propositions[0];
  await assert.rejects(importer(seconde,{...original,propositions:[{...p,id:"nouvelle"},{...p,etat:"classee"}]}));
  assert.equal(exporter(seconde).propositions.length,1);
  const fichier={ format:"panier-public/proposition",version:1,proposition:depot };
  assert.deepEqual(await importer(seconde,fichier),{ajouts:0});
  assert.deepEqual(await importer(seconde,{...fichier, proposition:{...depot,source:"https://mairie.example/second.pdf"}}),{ajouts:1});
  assert.equal(exporter(seconde).propositions[1].etat,"a_verifier");
});
