import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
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
