import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync,readdirSync } from "node:fs";
import service from "./mcp/worker.mjs";
import { traiter } from "./relais-mcp.mjs";
import { recevoir, plafonds } from "./depots.mjs";
import { proposerAvecReprises } from "../scripts/proposer-preuve.mjs";
import { appeler, outils, instructions } from "./mcp/outils.mjs";
import { transporter } from "./mcp/transport.mjs";
import { reservations } from "./reservations.mjs";
import { automate } from "./automate.mjs";
import { lire } from "./lire-corps.mjs";
import ids from "./.gen/missions.json" with { type:"json" };

const id = ids[0];
const calais = {id,commune:"Calais",code:"62193",annee:2025,statut:"depense",titre:"Colis de Noël"};
const publications = {
  missionsPubliques:async()=>[{...calais,id:ids[1],annee:2024},calais],
};
const exemple = {code_insee:"62193",annee:2025,source:"https://mairie.example.org/rapport.pdf#page=3",
  observations:"Le bilan du CCAS atteste la distribution des colis de Noël.",confirmer:true};
const secret = () => randomBytes(32).toString("hex");
const url = "https://mcp.colisnoelretraites.fr/mcp";
const compteur = {limit:async()=>({success:true})};
const sature = {limit:async()=>({success:false})};
function contexte(t) {
  const local = new DatabaseSync(":memory:");
  t.after(()=>local.close());
  const base = new URL("migrations/",import.meta.url);
  for (const nom of readdirSync(base).filter(n=>n.endsWith(".sql")).sort())
    local.exec(readFileSync(new URL(nom,base),"utf8"));
  const DB = {
    prepare(sql) {
      const stmt=local.prepare(sql);
      const exec=(...args)=>()=>({results:stmt.all(...args)});
      return Object.assign(exec(),{bind:exec});
    },
    batch(stmts) {
      local.exec("BEGIN");
      try {const results=stmts.map(stmt=>stmt()); local.exec("COMMIT");return results;}
      catch(e) {local.exec("ROLLBACK");throw e;}
    }
  };
  const prive={DB,CLE_AUTOMATE:secret(),CLE_EDITION:secret(),LECTURES:compteur,ENVOIS:compteur,CAMPAGNE:compteur};
  const env={COLLECTIF:{executer:(nom,p)=>traiter(prive,nom,p)},REQUETES:compteur,OPERATIONS:compteur,NOUVELLES:compteur};
  const outil = (nom,args={})=>appeler(env,nom,args,publications);
  const compter = table=>local.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
  const web = async()=> (await reservations(new Request("https://site.test/api/missions"),prive)).json();
  return {local,prive,env,outil,compter,web};
}
const corps = (nom,args)=>JSON.stringify({jsonrpc:"2.0",method:"tools/call",id:2,params:{name:nom,arguments:args}});
const post = (env,body,options={})=> service.fetch(new Request(options.url || url,{method:"POST",
  headers:{"Content-Type":"application/json",...options.headers},body}),env);
async function outilHTTP(env,nom,args) {
  const r = await post(env,corps(nom,args));
  assert.equal(r.status,200);
  assert.equal(r.headers.get("Cache-Control"),"no-store");
  assert.equal(r.headers.get("Set-Cookie"),null);
  return (await r.json()).result;
}

test("Serveur public sans base, identifiant ni droit de relecture", async t=>{
  const {env,compter}=contexte(t);
  const config=JSON.parse(readFileSync(new URL("mcp/wrangler.jsonc",import.meta.url)));
  assert.equal(config.d1_databases,undefined);
  assert.equal(config.workers_dev,true);
  assert.equal((await post(env,"{}",{url:"https://site.test/mcp"})).status,403);
  assert.equal(config.preview_urls,false);
  assert.equal(config.observability.enabled,false);
  assert.equal(config.services[0].entrypoint,"RelaisAgents");
  const liste=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"});
  const noms=(await (await post(env,liste)).json()).result.tools.map(t=>t.name);
  assert.deepEqual(noms,["chercher_commune","lister_missions","consulter_mission","reserver_mission",
    "liberer_mission","proposer_preuve","suivre_proposition"]);
  for(const origin of ["null","http://localhost:3000","https://mcp.colisnoelretraites.fr.example.org","https://exemple.fr"])
    assert.equal((await post(env,liste,{headers:{origin}})).status,403);
  for(const suffixe of ["/api/relecture","/api/confidentialite","/api/automate","/api/edition","/api/droits"])
    assert.equal((await post(env,liste,{url:new URL(suffixe,url)})).status,404);
  assert.equal((await post(env,liste,{url:url+"?cle=abc"})).status,400);
  assert.equal((await post(env,liste,{headers:{Authorization:"Bearer "+secret()}})).status,400);
  assert.equal((await post(env,"a".repeat(12001))).status,413);
  assert.equal((await post({...env,REQUETES:sature},liste)).status,429);
  assert.equal((await post(env,corps("proposer_preuve",{...exemple,etat:"integree"}))).status,200);
  assert.equal(compter("propositions"),0);
});

test("Réservations partagées, priorité 2025, aucune fuite de clé",async t=>{
  const {outil,web,compter,local}=contexte(t);
  assert.equal((await outil("lister_missions")).missions[0].id,id);
  const r=await outil("reserver_mission",{id});
  assert.match(r.cle,/^[a-f0-9]{64}$/);
  assert.equal((await web()).reservations[0].id,id);
  assert.equal((await outil("lister_missions",{annee:2025})).total,0);
  assert.equal((await outil("consulter_mission",{id})).disponibilite,"reservee");
  assert.ok(!JSON.stringify(await outil("consulter_mission",{id})).includes(r.cle));
  assert.ok((await outil("reserver_mission",{id})).erreur);
  assert.ok((await outil("liberer_mission",{id,cle:secret()})).erreur);
  const p={...exemple,mission:id,cle:r.cle};
  for (const piece of [{...p,cle:secret()},{...p,annee:2024},{...p,code_insee:"91114"},{...p,mission:ids[1]}])
    assert.ok((await outil("proposer_preuve",piece)).erreur);
  assert.equal(compter("propositions"),0);
  assert.equal((await outil("proposer_preuve",{...p,confirmer:false})).simulation,true);
  assert.equal(compter("reservations"),1);
  assert.equal((await outil("proposer_preuve",p)).deposee,true);
  assert.equal(compter("reservations"),0);
  assert.equal((await web()).proposees[0],id);
  assert.equal((await outil("consulter_mission",{id})).disponibilite,"proposee");
  assert.ok((await outil("reserver_mission",{id})).erreur);
  local.prepare("UPDATE propositions SET etat='classee'").run();
  const r2=await outil("reserver_mission",{id});
  assert.ok((await outil("liberer_mission",{id,cle:r2.cle})).liberee);
});

test("Dépôt privé unique, suivi sans pièce, même file Dot et aucune transmission de texte libre",async t=>{
  const {env,prive,local,compter}=contexte(t);
  const outil=(nom,p)=>outilHTTP(env,nom,p);
  for (const confirmer of [undefined,false]) {
    const s=await outil("proposer_preuve",{...exemple,confirmer});
    assert.equal(s.structuredContent.simulation,true);
    assert.equal(compter("propositions"),0);
  }
  const r=(await outil("proposer_preuve",exemple)).structuredContent;
  assert.equal(r.deposee,true);
  assert.match(r.cle_suivi,/^[0-9a-f]{64}$/);
  const ligne=local.prepare("SELECT * FROM propositions").get();
  assert.ok(!JSON.stringify(ligne).includes(r.cle_suivi));
  assert.ok(!JSON.stringify(r).includes(ligne.id));
  const bis=await outil("proposer_preuve",exemple);
  assert.equal(bis.structuredContent.deposee,false);
  assert.ok(!("cle_suivi" in bis.structuredContent));
  assert.ok(!JSON.stringify(bis).includes(ligne.id));
  assert.equal(compter("propositions"),1);
  assert.equal(compter("file_automate"),1);
  const file=await automate(new Request("https://service.test/api/automate",{headers:{Authorization:"Bearer "+prive.CLE_AUTOMATE}}),prive,lire);
  const texte=await file.text();
  assert.ok(texte.includes(ligne.id));
  assert.ok(!texte.includes(exemple.observations));
  const suivre=async cle_suivi=>outil("suivre_proposition",{cle_suivi});
  assert.ok((await suivre(secret())).isError);
  const etat=async()=> (await suivre(r.cle_suivi)).structuredContent;
  assert.deepEqual(await etat(),{statut:"recue"});
  local.prepare("UPDATE file_automate SET issue=2,prise_en_charge=?").run(Date.now());
  assert.deepEqual(await etat(),{statut:"en_relecture"});
  local.prepare("UPDATE propositions SET etat='integree'").run();
  assert.deepEqual(await etat(),{statut:"publiee"});
  local.prepare("UPDATE propositions SET cree=0").run();
  assert.ok((await suivre(r.cle_suivi)).isError);
});

test("saturation de la source, reprise à échéance, même bail et un seul accusé",async t=>{
  const {env,prive,outil,compter}=contexte(t);
  t.mock.method(globalThis,"fetch",async()=>assert.fail("aucune pièce distante"));
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  for(let i=0;i<plafonds.mcp.hote;i++){
    const p={commune:"Ville "+i,code:String(10001+i),annee:2025,
      source:"https://mairie.example.org/bulletin-"+i+".pdf",observations:"",organisme:"",fiche:null};
    assert.ok(await recevoir(prive.DB,p,"",true));
  }
  const r=await outil("reserver_mission",{id});
  let appels=0;
  const client={callTool:async ({name,arguments:p})=>{
    appels++;
    const req=new Request(url,{method:"POST",headers:{"Content-Type":"application/json"},body:corps(name,p)});
    const reponse=(await (await transporter(req,{outils,instructions,lire,appeler:outil})).json()).result;
    if(appels===1){
      assert.equal(reponse.isError,true);
      assert.equal(reponse.structuredContent.motif,"source");
      assert.equal(reponse.structuredContent.delai_secondes,3600);
      assert.equal(compter("reservations"),1);
      assert.equal(compter("propositions"),plafonds.mcp.hote);
      assert.ok(!JSON.stringify(reponse).includes(r.cle));
    }
    return reponse;
  }};
  const reponse=await proposerAvecReprises(client,{...exemple,mission:id,cle:r.cle},
    {autorise:()=>true,expiration:r.expiration,attendre:async ms=>{date+=ms;}});
  assert.equal(appels,2);
  assert.equal(reponse.structuredContent.statut,"recue");
  assert.equal(compter("reservations"),0);
  for(const table of ["propositions","file_automate"]) assert.equal(compter(table),plafonds.mcp.hote+1);
});

test("l'accusé technique distingue l'attente documentaire de la transmission à Dot",async t=>{
  const {local,outil,prive}=contexte(t);
  const {cle_suivi}=await outil("proposer_preuve",exemple);
  const suivi=()=>outil("suivre_proposition",{cle_suivi});
  const {id}=local.prepare("SELECT id FROM propositions").get();
  const accuser=(issue,attente_documentaire)=>automate(new Request("https://service.test/api/automate",{
    method:"POST",headers:{Authorization:"Bearer "+prive.CLE_AUTOMATE,"Content-Type":"application/json"},
    body:JSON.stringify({id,issue,attente_documentaire})
  }),prive,lire);
  assert.deepEqual(await suivi(),{statut:"recue"});
  assert.equal((await accuser(12,"oui")).status,400);
  assert.equal((await accuser(2,true)).status,400);
  assert.equal((await accuser(12,true)).status,200);
  assert.deepEqual(await suivi(),{statut:"attente_documentaire"});
  assert.equal((await accuser(12,true)).status,200);
  assert.equal((await accuser(13,true)).status,409);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM tickets_documentaires").get().n,1);
});

function circuitDocumentaire(t) {
  const contexteTest=contexte(t);
  const {prive,local}=contexteTest;
  const requete=(params="",p=null,headers={})=>automate(new Request("https://service.test/api/automate"+params,{
    method:p ? "POST" : "GET",
    headers:{Authorization:"Bearer "+prive.CLE_AUTOMATE,"Content-Type":"application/json",...headers},
    body:p ? JSON.stringify(p) : undefined
  }),prive,lire);
  const lot=async()=> (await requete("?documentaire=1")).json();
  const signal=async()=> (await requete("?signal=1")).json();
  const suivi=(id,issue,documentaire="en_relecture")=>requete("",{id,issue,documentaire});
  const creer=(annee=2025,issue=10)=>{
    const id=crypto.randomUUID();
    const date=Date.now()-100000+contexteTest.compter("propositions");
    local.prepare("INSERT INTO propositions(id,empreinte,code,commune,annee,organisme,source,observations,cree) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(id,secret(),"62193","Commune masquée",annee,"Organisme masqué",
        "https://exemple.org/d%C3%A9lib%C3%A9ration-no%C3%ABl-aines.pdf?paiement=1#page=5",
        "Rectification. Montant du CCAS. Colis remis. Texte privé à ignorer.",date);
    if(issue===10) local.exec("INSERT OR IGNORE INTO tickets_documentaires(issue) VALUES(10)");
    local.prepare("INSERT INTO file_automate(proposition,cree,issue,prise_en_charge) VALUES(?,?,?,?)")
      .run(id,date,issue,issue ? date+1 : null);
    return id;
  };
  return {...contexteTest,requete,lot,signal,suivi,creer};
}

test("relecture documentaire sans lien, texte libre ni date de consultation, même pour les 54 antérieures",async t=>{
  const {creer,lot,signal,suivi,local,compter,requete}=circuitDocumentaire(t);
  t.mock.method(globalThis,"fetch",async()=>assert.fail("Le signalement ne déclenche aucune requête réseau"));
  const autres=Array.from({length:28},(_,i)=>creer(i===0?0:2024));
  const noel=Array.from({length:26},()=>creer());
  const premier=await lot();
  assert.deepEqual(await signal(),{travail:true});
  assert.equal(premier.total,54);
  assert.deepEqual(premier.dossiers.map(d=>d.id),
    [noel[0],noel[1],noel[2],autres[0],noel[3],noel[4],noel[5],autres[1]]);
  const source="https://exemple.org/d%C3%A9lib%C3%A9ration-no%C3%ABl-aines.pdf?paiement=1";
  assert.deepEqual(premier.dossiers[3],{
    id:autres[0], cree:local.prepare("SELECT cree FROM propositions WHERE id=?").get(autres[0]).cree,
    code:"62193",annee:null,fiche:null,correction:true,support:"pdf",
    indices:["colis","noel","aines","remise","montant","ccas","deliberation"],
    empreinte_source:createHash("sha256").update(source).digest("hex")
  });
  assert.doesNotMatch(JSON.stringify(premier),/https|exemple\.org|paiement|Rectification|ignorer|masqu|page=5/i);
  assert.deepEqual(await lot(),premier);
  const vus=new Set();
  for(let n=0;n<7;n++){
    const {dossiers,total}=await lot();
    assert.equal(total,54-vus.size);
    assert.equal(dossiers.length,Math.min(8,total));
    for (const {id} of dossiers){
      assert.equal(vus.has(id),false);
      vus.add(id);
      const issue=100+vus.size;
      const reponse=await suivi(id,issue);
      assert.equal(reponse.status,200);
      assert.deepEqual(await reponse.json(),{id,issue,documentaire:"en_relecture"});
    }
  }
  assert.equal(vus.size,54);
  assert.deepEqual(await lot(),{dossiers:[],total:0});
  assert.deepEqual(await signal(),{travail:false});
  assert.equal(compter("relectures_documentaires"),54);
  assert.equal(compter("journal_relecture"),0);
  assert.equal(compter("file_edition"),0);
  const suivant=creer(2026,null);
  assert.equal((await requete("",{id:suivant,issue:10,attente_documentaire:true})).status,200);
  assert.deepEqual(await signal(),{travail:true});
  assert.deepEqual((await lot()).dossiers.map(d=>d.id),[suivant]);
});

test("refuser les mélanges de numéros, les décisions concurrentes et les réouvertures",async t=>{
  const {creer,lot,requete,suivi,local,compter}=circuitDocumentaire(t);
  const id=creer(), autre=creer(), ordinaire=creer(2025,12), futur=creer(2025,null);
  for(const param of ["?documentaire=0","?documentaire=1&signal=1","?documentaire=1&documentaire=1","?documentaire=1&limite=20"])
    assert.equal((await requete(param)).status,400);
  assert.equal((await requete("?documentaire=1",null,{Authorization:"Bearer "+secret()})).status,401);
  assert.equal((await requete("?documentaire=1",null,{Origin:"https://site.test"})).status,403);
  const corps={id,issue:15,documentaire:"en_relecture"};
  for(const invalide of [{issue:4},{issue:"5"},{documentaire:"publiee"},{attente_documentaire:true},{reessai:1},{lien:"texte"}])
    assert.equal((await requete("",{...corps,...invalide})).status,400);
  assert.equal((await suivi(crypto.randomUUID(),16)).status,404);
  for(const [dossier,issue] of [[id,10],[id,12],[ordinaire,15],[futur,15]])
    assert.equal((await suivi(dossier,issue)).status,409);
  assert.equal((await suivi(id,15,"classee")).status,409);
  const duo=await Promise.all([suivi(id,15),suivi(autre,15)]);
  assert.deepEqual(duo.map(r=>r.status).sort(),[200,409]);
  const pris=duo[0].ok?id:autre;
  assert.equal((await suivi(pris,15)).status,200);
  assert.equal((await suivi(pris,16)).status,409);
  for (const mauvaise of [{id:futur,issue:15},{id:futur,issue:15,attente_documentaire:true},
      {id:futur,issue:10},{id:futur,issue:12,attente_documentaire:true},
      {id:ordinaire,issue:12,attente_documentaire:true}])
    assert.equal((await requete("",mauvaise)).status,409);
  assert.equal(compter("tickets_documentaires"),1);
  assert.equal(local.prepare("SELECT issue FROM file_automate WHERE proposition=?").get(futur).issue,null);
  const fin=await Promise.all([suivi(pris,15,"classee"),suivi(pris,15,"a_recouper")]);
  assert.deepEqual(fin.map(r=>r.status).sort(),[200,409]);
  const decision=fin[0].ok?"classee":"a_recouper";
  assert.equal((await suivi(pris,15,decision)).status,200);
  assert.equal((await suivi(pris,15)).status,409);
  assert.equal((await lot()).total,1);
  assert.equal(local.prepare("SELECT issue FROM file_automate WHERE proposition=?").get(pris).issue,10);
  assert.equal(local.prepare("SELECT etat FROM propositions WHERE id=?").get(pris).etat,"a_verifier");
  assert.equal(compter("journal_relecture"),0);
  assert.equal(compter("file_edition"),0);
});

test("la reprise exclut retraits, éditions, données minimisées et décisions éditoriales même en cours de lot",async t=>{
  const {creer,lot,signal,suivi,local}=circuitDocumentaire(t);
  const ids=Array.from({length:7},()=>creer());
  assert.equal((await lot()).total,7);
  const edit=crypto.randomUUID();
  local.prepare("INSERT INTO file_edition(ref,empreinte,code,annee,fiche,centimes,taxe,source,page,cree) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(edit,secret(),"62193",2025,"exemple",2400,"TTC","https://exemple.org/bilan.pdf",1,1);
  local.prepare("UPDATE file_edition SET statut='publie' WHERE ref=?").run(edit);
  local.prepare("INSERT INTO correspondance_edition VALUES(?,?)").run(ids[0],edit);
  local.prepare("INSERT INTO retraits_edition VALUES(?,NULL,?)").run(ids[1],Date.now());
  local.prepare("UPDATE propositions SET minimise=? WHERE id=?").run(Date.now(),ids[2]);
  for(const [i,etat] of ["retenue","classee","integree"].entries())
    local.prepare("UPDATE propositions SET etat=? WHERE id=?").run(etat,ids[i+3]);
  for(const id of ids.slice(0,6)) assert.equal((await suivi(id,40)).status,409);
  assert.equal((await lot()).total,1);
  assert.equal((await suivi(ids[6],40)).status,200);
  local.prepare("INSERT INTO retraits_edition VALUES(?,NULL,?)").run(ids[6],Date.now());
  assert.equal((await suivi(ids[6],40,"a_recouper")).status,409);
  assert.deepEqual(await signal(),{travail:false});
  assert.deepEqual(await lot(),{dossiers:[],total:0});
});

test("le reçu MCP distingue la décision documentaire des votes et de la publication",async t=>{
  const {outil,local,requete,suivi}=circuitDocumentaire(t);
  const {cle_suivi}=await outil("proposer_preuve",exemple);
  const etat=async()=> (await outil("suivre_proposition",{cle_suivi})).statut;
  const {id}=local.prepare("SELECT id FROM propositions").get();
  assert.equal((await requete("",{id,issue:10,attente_documentaire:true})).status,200);
  assert.equal(await etat(),"attente_documentaire");
  assert.equal((await suivi(id,11)).status,200);
  assert.equal(await etat(),"en_relecture");
  assert.equal((await suivi(id,11,"a_recouper")).status,200);
  assert.equal(await etat(),"a_recouper");
  for (const [vote,statut] of [["retenue","retenue"],["classee","classee"],["integree","publiee"]]){
    local.prepare("UPDATE propositions SET etat=? WHERE id=?").run(vote,id);
    assert.equal(await etat(),statut);
  }
});

test("une mission close pendant la recherche, ou sa fiche inconnue, ne fait pas perdre la preuve",async t=>{
  const {env,prive,local,compter}=contexte(t);
  t.mock.method(globalThis,"fetch",async()=>Response.json({version:1,lignes:[]}));
  const deposer=(p,missions)=>appeler(env,"proposer_preuve",p,{missionsPubliques:async()=>missions});
  const reserver=async()=> (await traiter(prive,"reserver",{id})).cle;
  const sansLieu={source:exemple.source,confirmer:true};
  const refus=await deposer({...sansLieu,mission:id,cle:await reserver()},[]);
  assert.equal(refus.motif,"mission");
  assert.match(refus.erreur,/sans mission ni cle, avec code_insee et annee/);
  assert.equal(compter("propositions"),0);
  assert.equal((await deposer({...exemple,mission:id,cle:secret()},[])).deposee,true);
  assert.equal(compter("missions_proposees"),0);
  // La réservation a expiré : le message indique comment déposer quand même.
  const perdue=await deposer({...exemple,mission:id,cle:secret()},[calais]);
  assert.equal(perdue.motif,"reservation");
  assert.match(perdue.erreur,/sans mission ni cle, avec code_insee et annee/);
  local.exec("DELETE FROM reservations");
  const recente={...calais,fiche:"62193-2025-fiche-publiee-depuis"};
  const r=await deposer({...sansLieu,source:"https://mairie.example.org/autre.pdf",mission:id,cle:await reserver()},[recente]);
  assert.equal(r.deposee,true);
  const depot=local.prepare("SELECT code,annee,fiche FROM propositions ORDER BY cree DESC,rowid DESC LIMIT 1").get();
  assert.deepEqual({...depot},{code:"62193",annee:2025,fiche:null});
  assert.equal(compter("missions_proposees"),1);
});

test("un lien mis de côté est réexaminé, puis quitte le ticket commun pour son propre dossier",async t=>{
  const {creer,requete,suivi,signal,local,outil,compter}=circuitDocumentaire(t);
  t.mock.method(globalThis,"fetch",async()=>assert.fail("aucune pièce distante"));
  const lire=async(page=1)=> (await requete("?masques="+page)).json();
  const {cle_suivi}=await outil("proposer_preuve",exemple);
  const recente=local.prepare("SELECT id FROM propositions").get().id;
  const statut=async()=> (await outil("suivre_proposition",{cle_suivi})).statut;
  assert.deepEqual(await lire(),{dossiers:[],total:0});
  assert.equal((await requete("",{id:recente,issue:10,attente_documentaire:true})).status,200);
  const ancienne=creer(0), directe=creer(2025,12), attente=creer(2025,null);
  const lot=await lire();
  assert.equal(lot.total,2);
  assert.deepEqual(lot.dossiers.map(d=>d.id).sort(),[recente,ancienne].sort());
  const recu=lot.dossiers.find(d=>d.id===ancienne);
  assert.deepEqual({...recu,cree:0},{id:ancienne,commune:"Commune masquée",code:"62193",annee:null,fiche:null,cree:0,
    source:"https://exemple.org/d%C3%A9lib%C3%A9ration-no%C3%ABl-aines.pdf?paiement=1#page=5",observations:"correction"});
  assert.doesNotMatch(JSON.stringify(lot),/Montant du CCAS|Organisme masqué|atteste la distribution/);
  assert.deepEqual(await lire(2),{dossiers:[],total:2});
  // Un dossier documentaire individuel n'empêche pas la reprise du lien.
  assert.ok((await suivi(recente,20)).ok);
  assert.ok((await suivi(recente,20,"a_recouper")).ok);
  assert.equal(await statut(),"a_recouper");
  for (const p of [{id:recente,issue:10},{id:recente,issue:20},{id:recente,issue:30,attente_documentaire:true},{id:directe,issue:30}])
    assert.equal((await requete("",p)).status,409);
  for (let n=0;n<2;n++) assert.equal((await requete("",{id:recente,issue:30})).status,200);
  assert.equal((await requete("",{id:recente,issue:31})).status,409);
  assert.equal(await statut(),"en_relecture");
  assert.deepEqual((await lire()).dossiers.map(d=>d.id),[ancienne]);
  assert.deepEqual(await (await requete("?complements=1")).json(),{dossiers:[],total:0});
  assert.equal(local.prepare("SELECT issue FROM file_automate WHERE proposition=?").get(attente).issue,null);
  assert.equal(compter("propositions"),4);
  assert.deepEqual(await signal(),{travail:true});
  local.prepare("INSERT INTO retraits_edition VALUES(?,NULL,?)").run(ancienne,Date.now());
  assert.deepEqual(await lire(),{dossiers:[],total:0});
  for (const params of ["?masques=0","?masques=100","?masques=x","?masques=1&limite=2","?masques=1&masques=2"])
    assert.equal((await requete(params)).status,400);
  assert.equal((await requete("?masques=1",null,{Authorization:"Bearer "+secret()})).status,401);
  assert.equal((await requete("?masques=1",null,{Origin:"https://site.test"})).status,403);
});

test("les compléments reprennent les anciens dossiers puis les suivants sans divulguer les pièces",async t=>{
  const {creer,requete,suivi,signal,local,compter}=circuitDocumentaire(t);
  t.mock.method(globalThis,"fetch",async()=>assert.fail("aucune pièce distante"));
  const lire=async()=> (await requete("?complements=1")).json();
  const precedent=creer(2024);
  const anciens=[creer(),creer(),creer()];
  const dossiers=[...anciens,precedent];
  for(const [i,id] of dossiers.entries()){
    assert.ok((await suivi(id,100+i)).ok);
    assert.ok((await suivi(id,100+i,"a_recouper")).ok);
  }
  const attendus=dossiers.map((id,i)=>({id,issue:100+i,complement:"a_recouper",empreinte_source:null}));
  assert.deepEqual(await lire(),{dossiers:attendus,total:4});
  assert.deepEqual(await signal(),{travail:false});
  assert.equal(compter("suivi_complements"),0);
  const suite=creer(2026);
  assert.ok((await suivi(suite,104)).ok);
  assert.deepEqual(await lire(),{dossiers:attendus,total:4});
  assert.ok((await suivi(suite,104,"a_recouper")).ok);
  attendus.push({id:suite,issue:104,complement:"a_recouper",empreinte_source:null});
  const hash=createHash("sha256").update("https://exemple.org/d%C3%A9lib%C3%A9ration-no%C3%ABl-aines.pdf?paiement=1").digest("hex");
  const id=anciens[0];
  const maj=complement=>requete("",{id,issue:100,complement});
  assert.equal((await maj("seconde_lecture")).status,409);
  assert.equal((await maj("publiee")).status,409);
  for(const complement of ["a_recouper","recherche","a_recouper","recherche","seconde_lecture","a_recouper",
      "recherche","seconde_lecture","publiee"]){
    const r=await maj(complement);
    assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{id,issue:100,complement});
    const instant=local.prepare("SELECT modifie FROM suivi_complements WHERE proposition=?").get(id).modifie;
    assert.equal((await maj(complement)).status,200);
    assert.equal(local.prepare("SELECT modifie FROM suivi_complements WHERE proposition=?").get(id).modifie,instant);
    if(complement==="recherche") assert.equal((await maj("publiee")).status,409);
    if(complement==="seconde_lecture") assert.equal((await maj("recherche")).status,409);
    if(complement==="publiee") attendus.shift();
    else {
      attendus[0].complement=complement;
      attendus[0].empreinte_source=complement==="a_recouper" ? null : hash;
    }
    assert.deepEqual(await lire(),{dossiers:attendus,total:attendus.length});
  }
  for(const s of ["a_recouper","recherche","seconde_lecture"]) assert.equal((await maj(s)).status,409);
  assert.equal(compter("suivi_complements"),1);
  assert.equal(compter("journal_relecture"),0);
  assert.equal(compter("file_edition"),0);
  assert.equal(compter("correspondance_edition"),0);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions WHERE etat='a_verifier'").get().n,5);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM relectures_documentaires WHERE statut='a_recouper'").get().n,5);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM file_automate WHERE issue=10").get().n,5);
  assert.deepEqual(await signal(),{travail:false});
});

test("les compléments exigent le bon ticket et la clé privée, même après une décision concurrente",async t=>{
  const {creer,requete,suivi,prive,local,compter}=circuitDocumentaire(t);
  const id=creer(),autre=creer(),normal=creer(2025,25);
  const corps={id,issue:15,complement:"recherche"};
  const chemin="?complements=1";
  const post=modif=>requete("",{...corps,...modif});
  for(const suffixe of ["&complements=1","&signal=1","&suivi=1","&documentaire=1","&limite=1"])
    assert.equal((await requete(chemin+suffixe)).status,400);
  for(const entetes of [{Authorization:""},{Authorization:"Bearer "+prive.CLE_EDITION},{Origin:"https://site.test"}]){
    const attendu=entetes.Origin?403:401;
    assert.equal((await requete(chemin,null,entetes)).status,attendu);
    assert.equal((await requete("",corps,entetes)).status,attendu);
  }
  for(const modif of [{issue:4},{issue:"15"},{complement:"valider"},{complement:"en_relecture"},{complement:null},
      {complement:["recherche"]},{reessai:1},{documentaire:"a_recouper"},{attente_documentaire:true},{source:"lien"}])
    assert.equal((await post(modif)).status,400);
  assert.equal((await post({id:crypto.randomUUID()})).status,404);
  assert.equal((await post({id:normal,issue:25})).status,409);
  assert.equal((await post({})).status,409);
  assert.ok((await suivi(id,15)).ok);
  assert.ok((await suivi(autre,16)).ok);
  assert.equal((await post({})).status,409);
  assert.ok((await suivi(id,15,"a_recouper")).ok);
  assert.ok((await suivi(autre,16,"classee")).ok);
  for(const modif of [{issue:16},{id:autre},{id:autre,issue:16},{issue:10}])
    assert.equal((await post(modif)).status,409);
  assert.equal(compter("suivi_complements"),0);
  assert.ok((await post({})).ok);
  const ensemble=await Promise.all(["a_recouper","seconde_lecture"].map(complement=>post({complement})));
  if(ensemble[0].ok) assert.equal(ensemble[1].status,409);
  assert.deepEqual(await (await requete(chemin)).json(),{dossiers:[{id,issue:15,complement:"a_recouper",empreinte_source:null}],total:1});
  local.prepare("INSERT INTO retraits_edition VALUES(?,NULL,?)").run(id,Date.now());
  assert.equal((await post({})).status,409);
  assert.equal((await post({complement:"a_recouper"})).status,409);
  assert.deepEqual(await (await requete(chemin)).json(),{dossiers:[],total:0});
});

test("aucun complément sur une édition, une pièce minimisée ou après décision éditoriale",async t=>{
  const {creer,requete,suivi,local}=circuitDocumentaire(t);
  const ids=Array.from({length:5},()=>creer());
  for(const [i,id] of ids.entries()){
    await suivi(id,20+i);
    await suivi(id,20+i,"a_recouper");
    assert.ok((await requete("",{id,issue:20+i,complement:"recherche"})).ok);
  }
  const ref=crypto.randomUUID();
  local.prepare("INSERT INTO file_edition(ref,empreinte,code,annee,fiche,centimes,taxe,source,page,cree) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(ref,secret(),"62193",2025,"exemple",2400,"TTC","https://exemple.org/bilan.pdf",1,1);
  local.prepare("INSERT INTO correspondance_edition VALUES(?,?)").run(ids[0],ref);
  local.prepare("UPDATE propositions SET minimise=? WHERE id=?").run(Date.now(),ids[1]);
  for(const [i,etat] of ["retenue","classee","integree"].entries())
    local.prepare("UPDATE propositions SET etat=? WHERE id=?").run(etat,ids[i+2]);
  for(const [i,id] of ids.entries())
    assert.equal((await requete("",{id,issue:20+i,complement:"seconde_lecture"})).status,409);
  assert.deepEqual(await (await requete("?complements=1")).json(),{dossiers:[],total:0});
});

test("le suivi MCP résume les compléments sans divulguer de ticket ni déclencher une publication",async t=>{
  const {outil,local,requete,suivi,compter}=circuitDocumentaire(t);
  const {cle_suivi}=await outil("proposer_preuve",exemple);
  const etat=()=>outil("suivre_proposition",{cle_suivi});
  const {id}=local.prepare("SELECT id FROM propositions").get();
  await requete("",{id,issue:10,attente_documentaire:true});
  await suivi(id,22);
  await suivi(id,22,"a_recouper");
  assert.deepEqual(await etat(),{statut:"a_recouper"});
  for(const [complement,statut] of [["recherche","en_relecture"],["a_recouper","a_recouper"],
      ["recherche","en_relecture"],["seconde_lecture","en_relecture"],["publiee","publiee"]]){
    assert.ok((await requete("",{id,issue:22,complement})).ok);
    assert.deepEqual(await etat(),{statut});
  }
  assert.equal(compter("file_edition"),0);
  assert.equal(compter("journal_relecture"),0);
  local.prepare("INSERT INTO retraits_edition VALUES(?,NULL,?)").run(id,Date.now());
  assert.deepEqual(await etat(),{statut:"a_recouper"});
  for(const [vote,statut] of [["retenue","retenue"],["classee","classee"],["integree","publiee"]]){
    local.prepare("UPDATE propositions SET etat=? WHERE id=?").run(vote,id);
    assert.deepEqual(await etat(),{statut});
  }
});

test("Limites actives et aucune ouverture des liens proposés",async t=>{
  const {env,prive,compter}=contexte(t);
  t.mock.method(globalThis,"fetch",async()=>{throw Error("Sortie réseau inattendue")});
  for (const invalide of [{observations:"contact@example.org"},{source:"https://127.0.0.1/test"},
    {source:"https://example.org/facture.pdf?token=prive"},{source:"https://bit.ly/abcd"},
    {source:"https://example.org/doc.exe"},{source:"https://example.org/"+secret()},{observations:secret()},
    {observations:"a".repeat(751)},{commande:"publier"},{confirmer:1},{cle:secret()}]) {
    assert.equal((await outilHTTP(env,"proposer_preuve",{...exemple,...invalide})).isError,true);
  }
  assert.equal((await outilHTTP({...env,NOUVELLES:sature},"proposer_preuve",exemple)).isError,true);
  for(const nom of ["CAMPAGNE","ENVOIS","LECTURES"]) {
    prive[nom]=sature;
    assert.equal((await outilHTTP(env,"proposer_preuve",exemple)).isError,true);
    prive[nom]=compteur;
  }
  assert.equal(compter("propositions"),0);
  for(let i=0;i<9;i++){
    const r=await outilHTTP(env,"proposer_preuve",{...exemple,source:"https://example.org/document"+i+".pdf"});
    assert.equal(r.isError,i>=8);
  }
  assert.equal(compter("propositions"),8);
  assert.equal(compter("file_automate"),8);
  assert.equal(globalThis.fetch.mock.callCount(),0);
});
