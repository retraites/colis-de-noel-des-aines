import { createHash, randomBytes } from "node:crypto";
import missions from "./.gen/missions.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "./worker.mjs";
import fiches from "./.gen/fiches.json" with { type: "json" };

const config = JSON.parse(readFileSync(new URL("wrangler.jsonc", import.meta.url), "utf8"));
const origin = config.vars.ORIGINE;
const example = {
  code_insee: "91114", commune: "Brunoy", annee: "2024", organisme: "CCAS de Brunoy",
  observations: "Le bilan indique 904 colis de Noël distribués aux aînés.",
  source: "https://mairie.example.org/bilan.pdf?utm_source=bulletin#page=6",
  reference: "depot-documentaire-001"
};
function environnement(t) {
  const local = new DatabaseSync(":memory:");
  t.after(() => local.close());
  for (const nom of ["0001_propositions","0002_relecture","0003_reservations","0004_missions_proposees"]) {
    local.exec(readFileSync(new URL("migrations/" + nom + ".sql",import.meta.url),"utf8"));
  }
  const DB = {
    prepare(sql) {
      const statement = local.prepare(sql);
      const exec = (...values) => () => ({results:statement.all(...values)});
      return Object.assign(exec(),{bind:exec});
    },
    batch(statements) {
      local.exec("BEGIN");
      try {
        const result = statements.map(apply => apply());
        local.exec("COMMIT");
        return result;
      } catch (e) {
        local.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const compteur = { limit: async () => ({ success: true }) };
  return { local, env: { LECTURES: compteur, ORIGINE: origin, DB, ENVOIS: compteur, CAMPAGNE: compteur } };
}
function envoi(env, p=example, opts={}) {
  const { method="POST", path="/api/propositions", headers={}, body=JSON.stringify(p) } = opts;
  return worker.fetch(new Request("https://collectif.example.org" + path, {
    method, headers: { "Origin":origin,"Content-Type":"application/json", ...headers },
    body: method === "POST" ? body : undefined,
  }), env);
}

test("CORS limité au site et aucun point d’accès public à la file", async t => {
  const { env } = environnement(t);
  const preflight = await envoi(env, null, { method:"OPTIONS", headers:{"Access-Control-Request-Method":"POST"} });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(preflight.headers.get("Access-Control-Allow-Credentials"), null);
  const tiers = await envoi(env, example, {headers:{Origin:origin+".example.org"}});
  assert.equal(tiers.status, 403);
  assert.equal(tiers.headers.has("Access-Control-Allow-Origin"), false);
  assert.equal((await envoi(env, null, {method:"GET"})).status, 405);
  assert.equal((await envoi(env, null, {path:"/api/relecture"})).status, 401);
  assert.equal((await envoi(env, null, {headers:{"Content-Type":"text/plain"}})).status, 415);
});

test("dépôt sans compte, sans métadonnées du navigateur et sans identifiant fourni par le visiteur", async t => {
  const { env, local } = environnement(t);
  const reponse = await envoi(env, example, {headers: { "CF-Connecting-IP":"192.0.2.7", "Cookie":"id=personnel" }});
  assert.equal(reponse.status,201);
  const recu = await reponse.json();
  assert.equal(recu.etat,"a_verifier");
  assert.equal(recu.deja_recue,false);
  const ligne = local.prepare("SELECT * FROM propositions").get();
  assert.equal(ligne.id, recu.id);
  assert.equal(ligne.etat,"a_verifier");
  assert.equal(ligne.source, "https://mairie.example.org/bilan.pdf#page=6");
  assert.doesNotMatch(JSON.stringify(ligne), /192\.0\.2\.7|personnel|depot-documentaire-001/);
  assert.equal(reponse.headers.get("Cache-Control"),"no-store");
});

test("deux soumissions équivalentes forment un seul dossier, une autre page reste distincte", async t => {
  const { env, local } = environnement(t);
  const a = envoi(env);
  const b = envoi(env, { ...example, source:"https://mairie.example.org/bilan.pdf#page=6",reference:"depot-documentaire-002" });
  const resultats = await Promise.all([a,b]);
  assert.deepEqual(resultats.map(r => r.status).sort(),[200,201]);
  const [un,deux] = await Promise.all(resultats.map(r=>r.json()));
  assert.equal(un.id, deux.id);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,1);
  local.exec("UPDATE propositions SET etat='retenue'");
  const bis = await (await envoi(env)).json();
  assert.equal(bis.deja_recue,true);
  assert.ok(!JSON.stringify(bis).includes("retenue"));
  const autre = await envoi(env,{ ...example,source:"https://mairie.example.org/bilan.pdf#page=7" });
  assert.equal(autre.status,201);
});

test("contrôle du rattachement à une fiche existante", async t => {
  const { env } = environnement(t);
  const fiche = Object.keys(fiches).find(id => fiches[id].code === "91114" && fiches[id].year === 2024);
  assert.ok(fiche);
  const ajout = { ...example, fiche, observations:"Le rapport fournit le montant en page 6." };
  assert.equal((await envoi(env,ajout)).status,201);
  assert.equal((await envoi(env,{...ajout,annee:2023})).status,400);
  assert.equal((await envoi(env,{...ajout,code_insee:"75056"})).status,400);
});

test("rejet des pièces non publiques et des données personnelles évidentes", async t => {
  const { env, local } = environnement(t);
  for (const champs of [
    {source:"http://mairie.example.org"},
    {source:"https://mairie.example.org/document?token=prive"},
    {source:"https://mairie.example.org/document?email=nom%40example.org"},
    {organisme:"Contact nom@example.org"},
    {observations:example.observations+" 06 00 00 00 00"},
    {observations:"x".repeat(3501)},
    {nom:"Une personne"}, {annee:2050}, {fiche:"inconnue"},
    {code_insee:"99999"}
  ]) assert.equal((await envoi(env,{...example,...champs})).status,400);
  assert.equal((await envoi(env,null,{body:"{"})).status,400);
  assert.equal((await envoi(env,null,{body:"é".repeat(6100)})).status,413);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,0);
});

test("limitation des envois et absence de faux accusé de réception en cas de panne", async t => {
  const { env, local } = environnement(t);
  for (const nom of ["ENVOIS","CAMPAGNE"]) {
    const rep = await envoi({...env,[nom]:{limit:async()=>({success:false})}});
    assert.equal(rep.status,429);
    assert.equal(rep.headers.get("Retry-After"),"60");
  }
  const panne = await envoi({ ...env, DB:undefined });
  assert.equal(panne.status,503);
  assert.equal((await panne.json()).id,undefined);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,0);
});

function admin(local) {
  const cle = randomBytes(32).toString("hex");
  local.prepare("INSERT INTO relecteurs(id,role,empreinte,cree) VALUES('administration','admin',?,?)")
    .run(createHash("sha256").update(cle).digest("hex"),Date.now());
  return {Authorization:"Bearer "+cle};
}

test("CORS, taille, limite privée et aucun secret dans les clés de comptage",async t=>{
  const {env,local}=environnement(t);
  const a = admin(local);
  for (const path of ["/api/relecture","/api/acces","/api/missions"]) {
    const pre = await envoi(env,null,{method:"OPTIONS",path,headers:{"Access-Control-Request-Method":"GET"}});
    assert.equal(pre.status,204);
    assert.equal(pre.headers.get("Access-Control-Allow-Headers").includes("Authorization"),path!=="/api/missions");
    assert.equal((await envoi(env,null,{path,headers:a,body:"x".repeat(12001)})).status,413);
    assert.equal((await envoi(env,null,{path,headers:{...a,Origin:"https://interdit.example.org"}})).status,403);
  }
  const refus = await envoi({...env,ENVOIS:{limit:async({key})=>{
    assert.ok(!key.includes(a.Authorization.slice(7)));
    return {success:false};
  }}},null,{method:"GET",path:"/api/relecture",headers:a});
  assert.equal(refus.status,429);
  assert.equal(refus.headers.get("Cache-Control"),"no-store");
});

test("l’administration crée un accès personnel, jamais un deuxième admin, et la révocation est définitive",async t=>{
  const {env,local}=environnement(t);
  const path="/api/acces", headers=admin(local);
  const creation={action:"creer",id:"benevole-1"};
  const retrait={action:"revoquer",id:creation.id};
  assert.equal((await envoi(env,creation,{path})).status,401);
  assert.equal((await envoi(env,{...creation,role:"admin"},{path,headers})).status,400);
  const compte = await envoi(env,creation,{path,headers});
  assert.equal(compte.status,200);
  assert.equal(compte.headers.get("Access-Control-Allow-Origin"),origin);
  const perso=await compte.json();
  assert.equal(perso.id,creation.id);
  assert.match(perso.cle,/^[a-f0-9]{64}$/);
  const auth={Authorization:"Bearer "+perso.cle};
  const ligne=local.prepare("SELECT * FROM relecteurs WHERE id=?").get(perso.id);
  assert.equal(ligne.role,"relecteur");
  assert.equal(ligne.empreinte,createHash("sha256").update(perso.cle).digest("hex"));
  assert.equal((await envoi(env,null,{method:"GET",path,headers:auth})).status,403);
  assert.equal((await envoi(env,{action:"creer",id:"intrus"},{path,headers:auth})).status,403);
  assert.equal((await envoi(env,retrait,{path,headers:auth})).status,403);
  assert.equal((await envoi(env,creation,{path,headers})).status,409);
  assert.equal((await envoi(env,{...retrait,id:"administration"},{path,headers})).status,409);
  const lire=()=>envoi(env,null,{path:"/api/relecture?vue=file",method:"GET",headers:auth});
  assert.equal((await lire()).status,200);
  assert.equal((await envoi(env,retrait,{path,headers})).status,200);
  assert.equal((await lire()).status,401);
  assert.equal((await envoi(env,creation,{path,headers})).status,409);
  const liste = await (await envoi(env,null,{method:"GET",path,headers})).json();
  assert.equal(liste.membres.length,2);
  assert.ok(!liste.membres.some(m=>m.id==="intrus"));
  assert.equal(liste.membres.find(m=>m.id===perso.id).actif,false);
  assert.doesNotMatch(JSON.stringify(liste),/empreinte|[a-f0-9]{64}/);
});

test("la réservation et les propositions indépendantes coexistent sans publication du contenu",async t=>{
  const {env,local}=environnement(t);
  const id = missions[0], path="/api/missions";
  assert.equal((await envoi(env,{id,action:"reserver"},{path})).status,200);
  const lire=async()=>await (await envoi(env,null,{method:"GET",path})).json();
  assert.deepEqual((await lire()).proposees,[]);
  assert.equal((await envoi(env,{...example,mission:"non-publique"})).status,400);
  assert.equal((await envoi(env,{...example,mission:""})).status,201);
  assert.equal((await envoi(env,{...example,mission:id})).status,200);
  assert.equal((await envoi(env,{...example,mission:id,observations:example.observations+" En page 4."})).status,201);
  const etat=await lire();
  assert.deepEqual(etat.proposees,[id]);
  assert.equal(etat.reservations.length,1);
  assert.doesNotMatch(JSON.stringify(etat),/Brunoy|cle|observations|source|empreinte/);
  local.exec("UPDATE propositions SET etat='classee'");
  assert.deepEqual((await lire()).proposees,[]);
});

// File du robot. Les identifiants et les clés n’existent qu’en mémoire dans ce test.
const nouvelle = {commune:"Brunoy",source:"https://mairie.example.org/sans-date.pdf"};
function activer({local,env}) {
  local.exec(readFileSync(new URL("migrations/0005_automate.sql",import.meta.url),"utf8"));
  env.CLE_AUTOMATE=randomBytes(32).toString("hex");
}
function robot(env,options={}) {
  const {params="",corps,method=corps?"POST":"GET",cle=env.CLE_AUTOMATE,headers={}}=options;
  return worker.fetch(new Request("https://collectif.example.org/api/automate"+params,{
    method,headers:{...(cle?{Authorization:"Bearer "+cle}:{}),"Content-Type":"application/json",...headers},
    body:corps ? JSON.stringify(corps) : undefined
  }),env);
}

test("un dépôt minimal reste disponible sans automate et conserve l’année inconnue en relecture",async t=>{
  const {local,env}=environnement(t);
  const recu=await envoi(env,nouvelle);
  assert.equal(recu.status,201);
  assert.equal((await recu.json()).annee,null);
  assert.equal((await envoi(env,{...nouvelle,annee:null,observations:""})).status,200);
  assert.equal((await envoi(env,{...nouvelle,annee:2025})).status,201);
  assert.equal((await envoi(env,{...nouvelle,annee:0})).status,400);
  const reve = await envoi(env,null,{path:"/api/relecture",method:"GET",headers:admin(local)});
  const d=(await reve.json()).dossiers;
  assert.equal(d.length,2);
  assert.ok(d.some(x=>x.annee===null && x.observations===""));
  assert.ok(d.some(x=>x.annee===2025));
  assert.equal((await robot(env)).status,401);
});

test("l’activation n’inscrit ni les anciens dossiers, ni leurs doublons même renvoyés",async t=>{
  const {local,env}=environnement(t);
  const ancien=await (await envoi(env,example)).json();
  activer({local,env});
  assert.equal((await envoi(env,example)).status,200);
  assert.deepEqual(await (await robot(env)).json(),{dossiers:[],total:0});
  assert.equal((await robot(env,{corps:{id:ancien.id,issue:1}})).status,404);
  const recu=await (await envoi(env,nouvelle)).json();
  assert.equal((await envoi(env,nouvelle)).status,200);
  const file=await (await robot(env)).json();
  assert.equal(file.total,1);
  assert.equal(file.dossiers[0].id,recu.id);
  assert.equal(file.dossiers[0].annee,null);
  assert.deepEqual(Object.keys(file.dossiers[0]).sort(),
    ["annee","code","commune","cree","fiche","id","observations","organisme","source"]);
  assert.deepEqual(await (await robot(env)).json(),file);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,2);
});

test("la clé robot est indépendante, sans CORS, sans URL secrète et sans droit de relecture",async t=>{
  const {local,env}=environnement(t);
  activer({local,env});
  const auth=admin(local);
  const entete = await robot(env,{method:"HEAD"});
  assert.equal(entete.status,204);
  assert.equal(await entete.text(),"");
  assert.equal(entete.headers.get("Access-Control-Allow-Origin"),null);
  assert.match(entete.headers.get("Cache-Control"),/no-store/);
  assert.equal((await robot(env,{headers:auth})).status,401);
  assert.equal((await robot(env,{headers:{Origin:origin}})).status,403);
  assert.equal((await robot(env,{cle:""})).status,401);
  assert.equal((await robot(env,{params:"?token=interdit"})).status,400);
  assert.equal((await robot(env,{params:"?limite=51"})).status,400);
  assert.equal((await robot(env,{params:"?limite=2&limite=1"})).status,400);
  assert.equal((await robot(env,{method:"DELETE"})).status,405);
  for (const path of ["/api/relecture","/api/acces"]) {
    assert.equal((await envoi(env,null,{method:"GET",path,headers:{Authorization:"Bearer "+env.CLE_AUTOMATE}})).status,403);
  }
  env.CLE_AUTOMATE="trop-courte";
  assert.equal((await robot(env)).status,401);
  assert.equal((await envoi(env,nouvelle)).status,201);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM file_automate").get().n,0);
});

test("la prise en charge est idempotente et plusieurs dossiers peuvent partager un numéro",async t=>{
  const {local,env}=environnement(t);
  activer({local,env});
  await envoi(env,example);
  await envoi(env,nouvelle);
  const {dossiers,total}=await (await robot(env,{params:"?limite=1"})).json();
  assert.equal(dossiers.length,1);
  assert.equal(total,2);
  const corps={id:dossiers[0].id,issue:42};
  for (const incorrect of [{...corps,issue:0},{...corps,issue:1.75},{...corps,issue:"42"},{...corps,etat:"integree"}]) {
    assert.equal((await robot(env,{corps:incorrect})).status,400);
  }
  assert.deepEqual(await (await robot(env,{corps})).json(),corps);
  assert.deepEqual(await (await robot(env,{corps})).json(),corps);
  assert.equal((await robot(env,{corps:{...corps,issue:43}})).status,409);
  const suite=await (await robot(env)).json();
  assert.equal(suite.total,1);
  const id=suite.dossiers[0].id;
  assert.notEqual(id,corps.id);
  assert.equal((await robot(env,{corps:{id,issue:42}})).status,200);
  assert.equal((await (await robot(env)).json()).total,0);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions WHERE etat='a_verifier'").get().n,2);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM file_automate WHERE issue=42").get().n,2);
});

test("une panne d’écriture conserve la possibilité de reprendre sans doublon",async t=>{
  const {local,env}=environnement(t);
  activer({local,env});
  local.exec("CREATE TRIGGER panne BEFORE INSERT ON file_automate BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await envoi(env,nouvelle)).status,503);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,0);
  local.exec("DROP TRIGGER panne");
  const recu=await (await envoi(env,nouvelle)).json();
  const corps={id:recu.id,issue:17};
  local.exec("CREATE TRIGGER panne BEFORE UPDATE ON file_automate BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await robot(env,{corps})).status,503);
  assert.equal((await (await robot(env)).json()).total,1);
  local.exec("DROP TRIGGER panne");
  const resultats=await Promise.all([robot(env,{corps}),robot(env,{corps:{...corps,issue:24}})]);
  assert.deepEqual(resultats.map(r=>r.status).sort(),[200,409]);
  assert.equal((await (await robot(env)).json()).total,0);
});

// Séparation du canal d’édition public et des propositions encore privées.
function configEdition(t) {
  const contexte=environnement(t);
  activer(contexte);
  contexte.local.exec(readFileSync(new URL("migrations/0006_edition.sql",import.meta.url),"utf8"));
  contexte.env.CLE_EDITION=randomBytes(32).toString("hex");
  return contexte;
}
function edition(env,options={}) {
  const {params="",corps,method=corps?"POST":"GET",cle=env.CLE_EDITION,headers={}}=options;
  return worker.fetch(new Request("https://collectif.example.org/api/edition"+params,{
    method,headers:{...(cle?{Authorization:"Bearer "+cle}:{}),"Content-Type":"application/json",...headers},
    body:corps ? JSON.stringify(corps) : undefined
  }),env);
}
const cible = Object.keys(fiches).find(i=>fiches[i].code==="91114" && fiches[i].year===2024 && i.startsWith("91114-"));
const budget = {
  code:"91114", annee:2024, fiche:cible, centimes:123456, taxe:"TTC",
  source:"https://mairie.example.org/bilan.pdf", page:11
};
function approuver(env,id,depense=budget,extras={}) {
  return edition(env,{cle:env.CLE_AUTOMATE,corps:{id,depense,...extras}});
}
async function suivis(env) {
  return (await robot(env,{params:"?suivi=1"})).json();
}

test("les clés d’édition et d’analyse sont séparées des comptes de relecture et des navigateurs",async t=>{
  const {env,local}=configEdition(t);
  const a=admin(local);
  const head=await edition(env,{method:"HEAD"});
  assert.equal(head.status,204);
  assert.equal(await head.text(),"");
  assert.match(head.headers.get("Cache-Control"),/no-store/);
  assert.equal(head.headers.has("Access-Control-Allow-Origin"),false);
  assert.equal((await edition(env,{cle:""})).status,401);
  assert.equal((await edition(env,{headers:a})).status,401);
  assert.equal((await edition(env,{headers:{Origin:origin}})).status,403);
  assert.equal((await edition(env,{cle:env.CLE_AUTOMATE})).status,403);
  assert.equal((await edition(env,{params:"?limite=51"})).status,400);
  assert.equal((await robot(env,{cle:env.CLE_EDITION})).status,401);
  assert.equal((await robot(env,{params:"?suivi=1&limite=10"})).status,400);
  for (const path of ["/api/relecture","/api/acces"]) {
    assert.equal((await envoi(env,null,{path,method:"GET",headers:{Authorization:"Bearer "+env.CLE_EDITION}})).status,403);
  }
  const doubles={...env,CLE_EDITION:env.CLE_AUTOMATE};
  assert.equal((await edition(doubles)).status,401);
  assert.equal((await robot(doubles)).status,401);
});

test("l’édition conserve strictement la dépense et l’URL sans ancre dans un canal distinct des données privées",async t=>{
  const {env,local}=configEdition(t);
  const prive={...example,source:budget.source+"#ancre-privee",observations:"Notes confidentielles de vérification",organisme:"Organisme à confirmer"};
  const {id}=await (await envoi(env,prive)).json();
  const accord=await approuver(env,id,{...budget,source:prive.source});
  assert.equal(accord.status,200);
  const {ref,statut}=await accord.json();
  assert.equal(statut,"attente");
  assert.match(ref,/^[a-f0-9-]{36}$/);
  assert.notEqual(ref,id);
  assert.deepEqual(await (await approuver(env,id)).json(),{ref,statut});
  assert.equal((await approuver(env,id,{...budget,centimes:123400})).status,409);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM file_edition").get().n,1);
  const liste=await (await edition(env)).json();
  assert.deepEqual(liste,{editions:[{ref,depense:budget}]});
  for (const interdit of [id,prive.organisme,prive.observations,"ancre-privee","commune","observations","cree","empreinte","issue","relecteur"]) {
    assert.ok(!JSON.stringify(liste).includes(interdit));
  }
  assert.equal((await edition(env,{corps:{id,depense:budget}})).status,400);
  assert.equal((await edition(env,{cle:env.CLE_AUTOMATE,corps:{ref,statut:"publie"}})).status,400);
  assert.deepEqual(await suivis(env),{suivis:[]});
  assert.equal((await robot(env,{corps:{id,issue:37}})).status,200);
  assert.deepEqual(await suivis(env),{suivis:[]});
  const finale={ref,statut:"publie"};
  for (const corps of [{...finale,motif:"Champ refusé"},{...finale,statut:"autre"}]) {
    assert.equal((await edition(env,{corps})).status,400);
  }
  assert.deepEqual(await (await edition(env,{corps:finale})).json(),finale);
  assert.deepEqual(await (await edition(env,{corps:finale})).json(),finale);
  assert.equal((await edition(env,{corps:{ref,statut:"conflit"}})).status,409);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
  assert.deepEqual(await suivis(env),{suivis:[{id,issue:37,statut:"publie"}]});
  assert.equal(local.prepare("SELECT etat FROM propositions").get().etat,"a_verifier");
});

test("un montant non structuré, une autre pièce ou un rattachement incompatible ne peuvent sortir",async t=>{
  const {env,local}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  for (const invalide of [
    {annee:"2024"},{page:0},{page:151},{page:1.5},{page:"11"},{taxe:"sans TVA"},{taxe:undefined},
    {centimes:0},{centimes:99},{centimes:100.1},{centimes:50000001},{centimes:"10200"},
    {titre:"Texte libre"},{observations:"Détail privé"},{code:"12345"},{fiche:"inconnue"},
    {fiche:Object.keys(fiches).find(i=>fiches[i].code==="91114"&&fiches[i].year===2024&&i.startsWith("decp-"))},
    {source:"https://mairie.example.org/document?token=interdit"},{source:"https://mairie.example.org/?message=texte"}
  ]) assert.equal((await approuver(env,id,{...budget,...invalide})).status,400,JSON.stringify(invalide));
  assert.equal((await approuver(env,id,budget,{commentaire:"Champ privé"})).status,400);
  assert.equal((await approuver(env,id,{...budget,source:budget.source+"-suite.pdf"})).status,409);
  const {id:lie}=await (await envoi(env,{...example,fiche:Object.keys(fiches).find(i=>fiches[i].code==="91114"&&fiches[i].year===2024&&i.startsWith("decp-"))})).json();
  assert.equal((await approuver(env,lie)).status,409);
  const {id:annee}=await (await envoi(env,{...example,annee:2023})).json();
  assert.equal((await approuver(env,annee)).status,409);
  const {id:autre}=await (await envoi(env,{...example,commune:"Paris",code_insee:"75056"})).json();
  assert.equal((await approuver(env,autre)).status,409);
  const {id:avant}=await (await envoi({...env,CLE_AUTOMATE:undefined},{...example,observations:"Reçu auparavant"})).json();
  assert.equal((await approuver(env,avant)).status,409);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM file_edition").get().n,0);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

test("deux propositions concordantes produisent une seule édition, y compris sans date précisée au départ",async t=>{
  const {env}=configEdition(t);
  const {id}=await (await envoi(env,{commune:example.commune,source:budget.source})).json();
  const {id:bis}=await (await envoi(env,example)).json();
  const depense={...budget,taxe:null};
  const resultats=await Promise.all([approuver(env,id,depense),approuver(env,bis,depense)]);
  const [un,deux]=await Promise.all(resultats.map(r=>r.json()));
  assert.ok(un.ref);
  assert.deepEqual(un,deux);
  assert.equal((await (await edition(env)).json()).editions.length,1);
  assert.equal((await edition(env,{corps:{ref:un.ref,statut:"conflit"}})).status,200);
  assert.deepEqual(await suivis(env),{suivis:[]});
  await robot(env,{corps:{id,issue:30}});
  await robot(env,{corps:{id:bis,issue:31}});
  assert.deepEqual(await suivis(env),{suivis:[{id,issue:30,statut:"conflit"},{id:bis,issue:31,statut:"conflit"}]});
});
