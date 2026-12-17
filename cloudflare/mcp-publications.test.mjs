import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { construireMissions } from "../scripts/missions.mjs";
import { lotsPublics } from "../portable/index-mcp.mjs";
import { catalogue, ligneMission, lot } from "./mcp/publications.mjs";

const base = "https://colisnoelretraites.fr/donnees/";
const mission = {
  id:"m0000000000000001",titre:"Colis de Noël",statut:"depense",code:"91114",commune:"Brunoy",
  fiche:"91114-2025-colis",annee:2025,motif:"Dépense à établir",priorite:0,editeur:"CCAS",
  url:"https://mairie.example.org/colis.pdf?utm_source=exemple#page=5",
  canal:"registre",date:null,rattachement:"relu",manque:"depense",indiceRemise:false,
  complements:[{title:"Annexe",url:"https://mairie.example.org/annexe.pdf",interne:"privé"}],
  interne:"privé"
};
const lecture = n => import("./mcp/publications.mjs?test="+n);
const json = contenu => Response.json(contenu);

test("Toutes les missions, années et identifiants de l’édition publique sont conservés sans out/",async()=>{
  const [pieces,campagnes,paiements] = await Promise.all(["collecte/file-documentaire","campagnes","paiements"]
    .map(async nom=>JSON.parse(await readFile(new URL("../public/donnees/"+nom+".json",import.meta.url),"utf8"))));
  const publication = construireMissions(pieces,campagnes,paiements);
  const index = JSON.stringify({version:1,lignes:catalogue(publication).map(ligneMission)});
  const resultat = catalogue(JSON.parse(index));
  assert.deepEqual(resultat.map(x=>[x.id,x.code,x.annee,x.fiche]),publication.missions.map(x=>[x.id,x.code,x.annee,x.fiche]));
  for (const m of resultat) assert.ok(m.url.startsWith("https://"));
  assert.ok(Buffer.byteLength(index)<4000000);
});

test("Lecture sans identifiants, cache public et champs strictement limités",async t=>{
  const {missionsPubliques} = await lecture("liste");
  const urls = [];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    urls.push(url);
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"manual");
    assert.ok(options.signal);
    assert.equal(options.headers,undefined);
    return json({version:1,missions:[mission]});
  });
  const a = await missionsPubliques(), b = await missionsPubliques();
  assert.equal(a,b);
  assert.deepEqual(urls,[base+"mcp/missions.json"]);
  assert.equal(a[0].url,"https://mairie.example.org/colis.pdf#page=5");
  assert.equal(a[0].complements[0].title,"Annexe");
  assert.equal(a[0].interne,undefined);
  assert.ok(!JSON.stringify(a).includes("privé"));
});

test("Une ancienne pièce non admissible renvoie à la mission. Aucun lien fourni n’est ouvert",async t=>{
  const {missionsPubliques} = await lecture("ancien");
  const urls = [];
  t.mock.method(globalThis,"fetch",async url=>{
    urls.push(url);
    if(url===base+"mcp/missions.json") return new Response(null,{status:404});
    return json({version:1,missions:[{...mission,url:"http://exemple.org/page",
      complements:[{title:"Refus",url:"https://exemple.org/a?token=prive"}]}]});
  });
  const [m] = await missionsPubliques();
  assert.deepEqual(urls,[base+"mcp/missions.json",base+"missions.json"]);
  assert.equal(m.url,"https://colisnoelretraites.fr/missions.html?id="+mission.id);
  assert.deepEqual(m.complements,[]);
  for (const url of ["https://127.0.0.1/a","https://user@exemple.org","javascript:alerte()",
    "https://exemple.org/a?signature=prive","https://exemple.org/a?%74oken=prive"]) {
    assert.equal(catalogue({version:1,missions:[{...mission,url}]})[0].url,m.url);
  }
});

test("Rejet des réponses hors périmètre, trop grandes ou incohérentes, sans les cacher",async t=>{
  const {missionsPubliques} = await lecture("invalide");
  const detour = json({version:1,missions:[]});
  Object.defineProperty(detour,"url",{value:"https://ailleurs.example.org/donnees/"});
  const cas = [
    detour, Response.redirect("https://ailleurs.example.org"), new Response("[]"),
    new Response("{}",{headers:{"Content-Type":"application/json","Content-Length":"4000001"}}),
    new Response(" ".repeat(4000001)+'{"version":1,"missions":[]}',{headers:{"Content-Type":"application/json"}}),
    json({version:1,missions:[mission,mission]}),json({version:2,missions:[mission]}),
    json({version:1,missions:[{...mission,statut:"publie"}]}),
    json({version:1,missions:[{...mission,id:"../interne"}]}),
    json({version:1,missions:[{...mission,commune:"<script>"}]})
  ];
  t.mock.method(globalThis,"fetch",async ()=>cas.shift());
  for (let i=cas.length;i>0;i--) await assert.rejects(missionsPubliques());
});

test("La recherche cible uniquement les lots publics et distingue dépenses, commandes et marchés",async t=>{
  const {chercherCommune} = await lecture("dossier");
  const c = {id:"fiche-de-test",year:2025,code:"97411",title:"Colis",stage:"distribue",amount:8000,amountKind:"commande",
    sources:[{url:"https://mairie.example.org/2025.pdf"}],observation:"privé"};
  const lots = lotsPublics([["97411","Saint-Denis","974"],["93066","Saint-Denis","93"],["2A004","Ajaccio","2A"]],
    [{...c,id:"fiche-2026",year:2026,amountKind:"depense"},c],[{...c,id:"marche",stage:"attribution",amountKind:"depense"}]);
  const urls = [];
  t.mock.method(globalThis,"fetch",async url=>{
    urls.push(url);
    const m = /\/mcp\/(lieux|dossiers)-(\d+)\.json$/.exec(url);
    assert.ok(m && url.startsWith(base));
    return json({version:1,[m[1]]:lots[Number(m[2])][m[1]]});
  });
  const [r] = (await chercherCommune({recherche:"St-Dénis 974"})).communes;
  assert.equal(r.code_insee,"97411");
  assert.equal(r.campagnes[0].annee,2025);
  assert.equal(r.campagnes[0].source,c.sources[0].url);
  assert.equal(r.campagnes[0].depense_constatee_euros,undefined);
  assert.equal(r.campagnes[1].depense_constatee_euros,8000);
  assert.equal(r.marches[0].depense_constatee_euros,undefined);
  assert.ok(!JSON.stringify(r).includes("privé"));
  const [an] = (await chercherCommune({recherche:"97411",annee:2026})).communes;
  assert.equal(an.campagnes.length,1);
  assert.equal(an.marches.length,0);
  assert.equal(an.dossier,"https://colisnoelretraites.fr/commune.html?code=97411&annee=2026");
  assert.equal((await chercherCommune({recherche:"2a004"})).communes[0].nom,"Ajaccio");
  assert.equal((await chercherCommune({recherche:"saint denis",limite:1})).communes.length,1);
  assert.deepEqual(await chercherCommune({recherche:"../hors-domaine"}),{communes:[]});
  assert.ok(urls.includes(base+"mcp/dossiers-"+lot("97411")+".json"));
  await assert.rejects(chercherCommune({recherche:"Saint",limite:100}));
});
