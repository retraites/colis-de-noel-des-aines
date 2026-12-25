import { createHash, randomBytes } from "node:crypto";
import missions from "./.gen/missions.json" with { type: "json" };
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "./worker.mjs";
import fiches from "./.gen/fiches.json" with { type: "json" };
import contrats from "./.gen/contrats.json" with { type: "json" };
import { URL_INDEX, lireIndex } from "./references.mjs";
import { documentPublic } from "./instantane.mjs";
import { demande } from "./automate.mjs";
import { plafonds } from "./depots.mjs";
import { ligneMission } from "./mcp/publications.mjs";

const config = JSON.parse(readFileSync(new URL("wrangler.jsonc", import.meta.url), "utf8"));
const origin = config.vars.ORIGINE;
const ancienSite = "https://retraites.github.io";
const ancienIndex = ancienSite+"/colis-de-noel-des-aines/donnees/references-collecte.json";
const example = {
  code_insee: "91114", commune: "Brunoy", annee: "2024", organisme: "CCAS de Brunoy",
  observations: "Le bilan indique 904 colis de Noël distribués aux aînés.",
  source: "https://mairie.example.org/bilan.pdf?utm_source=bulletin#page=6",
  reference: "depot-documentaire-001"
};
function environnement(t,ancien=false) {
  const local = new DatabaseSync(":memory:");
  t.after(() => local.close());
  for (const nom of ["0001_propositions","0002_relecture","0003_reservations","0004_missions_proposees"]) {
    local.exec(readFileSync(new URL("migrations/" + nom + ".sql",import.meta.url),"utf8"));
  }
  if (!ancien) local.exec(migrationDepots);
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
  return { local, env: { LECTURES: compteur, ...config.vars, DB, ENVOIS: compteur, CAMPAGNE: compteur } };
}
const migrationDepots = readFileSync(new URL("migrations/0012_limites_depots.sql",import.meta.url),"utf8");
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

test("les deux origines exactes partagent les dépôts et les réservations pendant la bascule",async t=>{
  assert.equal(origin,"https://colisnoelretraites.fr");
  assert.equal(config.vars.ORIGINE_TRANSITOIRE,undefined,"Le domaine historique est retiré de la configuration de production");
  const {env}=environnement(t);
  env.ORIGINE_TRANSITOIRE=ancienSite;
  const acces=t.mock.method(globalThis,"fetch",async()=>{ throw Error("Aucun accès extérieur attendu"); });
  for (const Origin of [origin,ancienSite]) {
    for (const path of ["/api/propositions","/api/missions","/api/relecture","/api/acces"]) {
      const pre=await envoi(env,null,{path,method:"OPTIONS",headers:{Origin,"Access-Control-Request-Method":"POST"}});
      assert.equal(pre.status,204);
      assert.equal(pre.headers.get("Access-Control-Allow-Origin"),Origin);
      assert.equal(pre.headers.get("Vary"),"Origin");
      assert.equal(pre.headers.has("Access-Control-Allow-Credentials"),false);
      assert.equal(pre.headers.get("Access-Control-Allow-Headers").includes("Authorization"),
        ["/api/relecture","/api/acces"].includes(path));
    }
    assert.equal((await envoi(env,null,{path:"/api/relecture",method:"GET",headers:{Origin}})).status,401);
  }
  const path="/api/missions",id=missions[0];
  const reservation=await envoi(env,{id,action:"reserver"},{path,headers:{Origin:ancienSite}});
  assert.equal(reservation.status,200);
  assert.equal(reservation.headers.get("Access-Control-Allow-Origin"),ancienSite);
  const {cle}=await reservation.json();
  const etat=await envoi(env,null,{path,method:"GET"});
  assert.equal(etat.headers.get("Access-Control-Allow-Origin"),origin);
  assert.equal((await etat.json()).reservations[0].id,id);
  assert.equal((await envoi(env,{id,action:"reserver"},{path})).status,409);
  const depot=await envoi(env,example,{headers:{Origin:ancienSite}});
  assert.equal(depot.status,201);
  assert.equal(depot.headers.get("Access-Control-Allow-Origin"),ancienSite);
  delete env.ORIGINE_TRANSITOIRE;
  assert.equal((await envoi(env,example)).status,200);
  assert.equal((await envoi(env,{id,cle,action:"liberer"},{path})).status,200);
  for (const chemin of [path,"/api/propositions","/api/relecture","/api/acces"]) {
    const r=await envoi(env,example,{path:chemin,headers:{Origin:ancienSite}});
    assert.equal(r.status,403);
    assert.equal(r.headers.has("Access-Control-Allow-Origin"),false);
  }
  assert.equal(acces.mock.callCount(),0);
});

test("ni joker, ni sous-domaine, ni chemin, même en cas de configuration incorrecte",async t=>{
  const {env}=environnement(t);
  for (const Origin of ["null","*",origin+"/","http://colisnoelretraites.fr",origin+":443",
    "https://www.colisnoelretraites.fr",origin+".example.org","https://retraites.github.io.example.org",
    ancienSite+"/colis-de-noel-des-aines",ancienSite+", "+origin,"https://autre.github.io"]) {
    for (const vars of [{ORIGINE_TRANSITOIRE:ancienSite},{ORIGINE_TRANSITOIRE:Origin},{ORIGINE:Origin}]) {
      const r=await envoi({...env,...vars},example,{headers:{Origin}});
      assert.equal(r.status,403);
      assert.equal(r.headers.has("Access-Control-Allow-Origin"),false);
    }
  }
  const sansOrigine=await worker.fetch(new Request("https://collectif.example.org/api/missions"),env);
  assert.equal(sansOrigine.status,403);
  assert.equal((await envoi({...env,ORIGINE:undefined})).status,403);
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

test("une mission close ou une fiche inconnue du service ne fait perdre aucune pièce",async t=>{
  const {env,local}=environnement(t);
  // L’index public peut être hors ligne au moment du dépôt.
  t.mock.method(globalThis,"fetch",async()=>{ throw Error("Site indisponible"); });
  const {code,city}=Object.values(fiches).find(c=>/^\d{5}$/.test(c.code) &&
    !Object.hasOwn(fiches,c.code+"-2025-colis-de-noel-des-aines"));
  for (const [n,champs] of [
    {mission:"m0000000000000000"},
    {fiche:"91114-2024-fiche-renommee"},
    {fiche:code+"-2025-colis-de-noel-des-aines",annee:2025,code_insee:code,commune:city},
  ].entries()) {
    const p={...example,source:"https://mairie.example.org/bilan-"+n+".pdf",...champs};
    const r=await envoi(env,p);
    assert.equal(r.status,201);
    const {id}=await r.json();
    const recu=local.prepare("SELECT code,annee,fiche FROM propositions WHERE id=?").get(id);
    assert.deepEqual({...recu},{code:p.code_insee,annee:Number(p.annee),fiche:null});
  }
  assert.equal(local.prepare("SELECT mission FROM missions_proposees").get().mission,"m0000000000000000");
  // Sans commune reconnue, la pièce ne peut pas être rattachée.
  assert.equal((await envoi(env,{...example,fiche:"inconnue",commune:"Lieu inconnu",code_insee:""})).status,400);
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
    {nom:"Une personne"}, {annee:2050},
    {code_insee:"99999"}
  ]) assert.equal((await envoi(env,{...example,...champs})).status,400);
  assert.equal((await envoi(env,null,{body:"{"})).status,400);
  assert.equal((await envoi(env,null,{body:"é".repeat(6100)})).status,413);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,0);
});

test("une remarque peut citer un dépôt, un marché ou un SIRET, mais pas un téléphone",async t=>{
  const {env,local}=environnement(t);
  for (const [n,numero] of ["1fd0e7c6-f2a8-4447-a8aa-ab0639981234","decp-2694000990001724-1043178_15897300",
    "21590386500016"].entries()) {
    const p={...example,source:"https://mairie.example.org/bilan-"+n+".pdf",observations:example.observations+" Voir "+numero+"."};
    assert.equal((await envoi(env,{...p,observations:p.observations+" 06 39 98 12 34"})).status,400,numero);
    const r=await envoi(env,p);
    assert.equal(r.status,201,numero);
    const {id}=await r.json();
    assert.equal(local.prepare("SELECT observations FROM propositions WHERE id=?").get(id).observations,p.observations);
  }
});

test("les URL dangereuses, mentions et liens dans les remarques restent hors de D1",async t=>{
  const {env,local}=environnement(t);
  const appels=t.mock.method(globalThis,"fetch",async()=>{throw Error("Aucun lien à ouvrir");});
  for (const source of [
    "https://bit.ly/rapport", "https://mairie.example.org/notice%2Eexe", "https://bilan.localtest.me/acte.pdf",
    "https://mairie.example.org/document?next=/transfert",
    "https://mairie.example.org/notice#access_token=prive",
    "https://mairie.example.org/notice?cible=https%3A%2F%2Fexemple.org",
    "https://mairie.example.org/%252Fdocument", "https://mairie.example.org/%E2%80%AEpdf",
    "https://mairie.example.org/%0Adocument", "https://mairie.example.org/?sig=prive",
  ]) assert.equal((await envoi(env,{...example,source})).status,400,source);
  for (const texte of ["@equipe","＠equipe","www.example.org","Voir https://example.org",
    "[lien](destination)","<a href='cible'>", "texte\u200binvisible"]) {
    for (const champ of ["organisme","observations"])
      assert.equal((await envoi(env,{...example,[champ]:texte})).status,400);
  }
  assert.equal(local.prepare("SELECT count(*) n FROM propositions").get().n,0);
  const source="https://mairie.example.org/actualit%C3%A9s/bulletin%20hiver.pdf?id=9#page=5";
  assert.equal((await envoi(env,{...example,source})).status,201);
  assert.equal(appels.mock.callCount(),0);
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

function boitePrivee(t) {
  const {env,local}=environnement(t);
  local.exec(readFileSync(new URL("migrations/0013_droits.sql",import.meta.url),"utf8"));
  local.exec(readFileSync(new URL("migrations/0014_minimisation.sql",import.meta.url),"utf8"));
  const headers=admin(local);
  const secret=randomBytes(32).toString("hex");
  const p={action:"deposer",motif:"acces",message:"Je voudrais connaître les données conservées.",secret};
  const boite=(data,opts={})=>envoi(env,data,{path:"/api/confidentialite",...opts});
  const gerer=(data,h=headers)=>envoi(env,data,{path:"/api/droits",method:data?"POST":"GET",headers:h});
  const consulter=()=>boite({action:"consulter",secret});
  const resume=(h=headers)=>envoi(env,null,{path:"/api/droits/resume",method:"GET",headers:h});
  return {env,local,p,headers,boite,gerer,consulter,resume};
}

test("le rappel ne communique que les deux agrégats à un administrateur actif",async t=>{
  const {env,local,p,boite,gerer,resume,headers}=boitePrivee(t);
  const jour=86_400_000;
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  assert.deepEqual(await (await resume()).json(),{enAttente:0,ancienneteJours:null});
  await boite(p);
  const {id}=(await (await gerer()).json()).demandes[0];
  date+=5*jour+1000;
  for(let n=0;n<51;n++) await boite({...p,secret:randomBytes(32).toString("hex")});
  const bilan=await resume();
  assert.equal(bilan.headers.get("Cache-Control"),"no-store");
  assert.equal(bilan.headers.get("Vary"),"Origin, Authorization");
  assert.equal(bilan.headers.has("X-Entretien"),false);
  assert.deepEqual(await bilan.json(),{enAttente:52,ancienneteJours:5});
  await gerer({id,reponse:"La demande a été examinée."});
  assert.deepEqual(await (await resume()).json(),{enAttente:51,ancienneteJours:0});
  const cle=randomBytes(32).toString("hex");
  local.prepare("INSERT INTO relecteurs VALUES('relecture',?,'relecteur',1,?)")
    .run(createHash("sha256").update(cle).digest("hex"),date);
  assert.equal((await resume({})).status,401);
  assert.equal((await resume({Authorization:"Bearer "+cle})).status,403);
  env.CLE_AUTOMATE=randomBytes(32).toString("hex");
  assert.equal((await resume({Authorization:"Bearer "+env.CLE_AUTOMATE})).status,403);
  assert.equal((await envoi(env,{}, {path:"/api/droits/resume",headers})).status,405);
  assert.equal((await envoi(env,null,{path:"/api/droits/resume?vue=complete",method:"GET",headers})).status,404);
  local.exec("UPDATE relecteurs SET actif=0");
  assert.equal((await resume()).status,401);
});

test("à 90 jours de la clôture tracée, seuls les textes du dépôt sont retirés",async t=>{
  const {env,local,resume}=boitePrivee(t);
  const jour=86_400_000;
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  const depot=local.prepare("INSERT INTO propositions (id,empreinte,commune,annee,organisme,observations,source,etat,cree) "+
    "VALUES(?,?,'Brunoy',2025,'Texte organisme','Texte observations','https://mairie.example.org/preuve.pdf',?,?)");
  const vote=local.prepare("INSERT INTO journal_relecture(id,proposition,tour,relecteur,decision,motif,avant,fiche,cree) "+
    "VALUES(?,?,1,'administration',?,?,'a_verifier',?,?)");
  for(const [id,etat,decision] of [["c","classee","ecarter"],["i","integree","integrer"],["o","a_verifier","rouvrir"],
      ["s","classee",null],["r","retenue","retenir"]]) {
    depot.run(id,"hash-"+id,etat,date-180*jour);
    if (decision) vote.run("vote-"+id,id,decision,id==="i"?null:"Justification de l’avis",id==="i"?"fiche":null,date);
  }
  const journal=local.prepare("SELECT * FROM journal_relecture ORDER BY id").all();
  const fiches=local.prepare("SELECT * FROM propositions ORDER BY id");
  const depart=fiches.all();
  date+=90*jour-1;
  await resume();
  assert.deepEqual(fiches.all(),depart);
  date++;
  await resume();
  for (const [i,p] of fiches.all().entries()) {
    const attendu={...depart[i]};
    if (p.id==="c" || p.id==="i")
      Object.assign(attendu,{organisme:"Organisme non précisé",observations:"",minimise:date});
    assert.deepEqual({...p},attendu);
  }
  assert.deepEqual(local.prepare("SELECT * FROM journal_relecture ORDER BY id").all(),journal);
});

test("après un an le reçu, le signal de correction et les contrôles du robot restent identiques",async t=>{
  const {env,local,resume}=boitePrivee(t);
  activer({env,local});
  const jour=86_400_000;
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  const depot={...example,observations:"Ce montant est à corriger selon la page 6."};
  const {id}=await (await envoi(env,depot)).json();
  const {id:second}=await (await envoi(env,{...example,source:"https://mairie.example.org/avis.pdf"})).json();
  const avant=await (await robot(env)).json();
  const lire=local.prepare("SELECT * FROM propositions WHERE id=?");
  const initial=lire.get(id);
  date+=365*jour-1;
  local.prepare("INSERT INTO journal_relecture(id,proposition,tour,relecteur,decision,motif,avant,cree) "+
    "VALUES('vote',?,1,'administration','rouvrir','Vérification complémentaire','classee',?)").run(second,date);
  await resume();
  assert.deepEqual(lire.get(id),initial);
  date++;
  assert.deepEqual(await (await robot(env)).json(),avant);
  assert.deepEqual({...lire.get(id)},{...initial,minimise:date,organisme:"Organisme non précisé",observations:"correction"});
  assert.equal(lire.get(second).minimise,null);
  assert.deepEqual(await (await robot(env)).json(),avant);
  const recu=await (await envoi(env,depot)).json();
  assert.equal(recu.id,id);
  assert.equal(recu.deja_recue,true);
  date+=90*jour;
  await resume();
  assert.equal(lire.get(second).observations,"");
  assert.equal(lire.get(id).minimise,date-90*jour);
});

test("la minimisation reste bornée et se reprend sur incident sans perturber la boîte",async t=>{
  const {local,resume}=boitePrivee(t);
  remplir(local,41,366*86_400_000);
  const restants=()=>local.prepare("SELECT count(*) n FROM propositions WHERE minimise IS NULL").get().n;
  assert.equal((await resume({})).status,401);
  assert.equal(restants(),41);
  local.exec("CREATE TRIGGER panne BEFORE UPDATE ON propositions BEGIN SELECT RAISE(ABORT,'incident'); END;");
  const reponse=await resume();
  assert.equal(reponse.headers.get("X-Entretien"),"a-reprendre");
  assert.deepEqual(await reponse.json(),{enAttente:0,ancienneteJours:null});
  assert.equal(restants(),41);
  local.exec("DROP TRIGGER panne");
  await resume();
  assert.equal(restants(),1);
  await resume();
  assert.equal(restants(),0);
});

test("droits sans compte, dépôt idempotent sans coordonnées, aucun transfert au robot",async t=>{
  const {env,local,p,boite,gerer,consulter}=boitePrivee(t);
  activer({env,local});
  const appels=t.mock.method(globalThis,"fetch",async()=>{throw Error("Accès extérieur inattendu");});
  const reponses=await Promise.all([boite(p,{headers:{"CF-Connecting-IP":"192.0.2.6",Cookie:"nom=prive"}}),boite(p)]);
  for (const r of reponses) {
    assert.equal(r.status,200);
    assert.equal(r.headers.get("Cache-Control"),"no-store");
    assert.deepEqual(await r.json(),{ok:true});
  }
  const lignes=local.prepare("SELECT * FROM demandes_droits").all();
  assert.equal(lignes.length,1);
  const {cree,id,empreinte}=lignes[0];
  assert.match(empreinte,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(lignes),new RegExp(p.secret+"|192\\.0\\.2\\.6|nom=prive"));
  assert.deepEqual(await (await consulter()).json(),{cree,reponse:null,expiration:0});
  const liste=await gerer();
  assert.equal(liste.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await liste.json(),{demandes:[{id,cree,reponse:null,expiration:0,message:p.message,motif:p.motif}]});
  assert.equal((await boite({...p,message:"Un autre contenu privé."})).status,409);
  assert.equal((await boite({...p,motif:"autre"})).status,409);
  assert.equal((await boite({action:"consulter",secret:empreinte})).status,404);
  assert.equal((await boite({action:"consulter",secret:id})).status,400);
  assert.deepEqual(await (await robot(env)).json(),{dossiers:[],total:0});
  assert.equal(local.prepare("SELECT count(*) n FROM propositions").get().n,0);
  assert.equal(appels.mock.callCount(),0);
});

test("droits réservés à l’administration active, sans accès relecteur, robot ou publication",async t=>{
  const {env,local,p,boite,gerer,headers}=boitePrivee(t);
  env.CLE_AUTOMATE=randomBytes(32).toString("hex");
  env.CLE_EDITION=randomBytes(32).toString("hex");
  const cle=randomBytes(32).toString("hex");
  local.prepare("INSERT INTO relecteurs VALUES('relecture',?,'relecteur',1,?)")
    .run(createHash("sha256").update(cle).digest("hex"),Date.now());
  await boite(p);
  const {id}=(await (await gerer()).json()).demandes[0];
  const reponse="Votre demande est bien enregistrée.";
  for (const [valeur,statut] of [[null,401],[cle,403],[env.CLE_AUTOMATE,403],[env.CLE_EDITION,403],[p.secret,401]]) {
    for (const corps of [null,{id,reponse}]) {
      const r=await gerer(corps,valeur?{Authorization:"Bearer "+valeur}:{});
      assert.equal(r.status,statut);
      assert.equal(r.headers.get("Cache-Control"),"no-store");
      assert.ok(!(await r.text()).includes(p.message));
    }
  }
  assert.equal((await boite(p,{headers})).status,403);
  local.exec("UPDATE relecteurs SET actif=0 WHERE role='admin'");
  assert.equal((await gerer()).status,401);
  assert.equal((await gerer({id,reponse})).status,401);
  assert.equal(local.prepare("SELECT reponse FROM demandes_droits").get().reponse,null);
});

test("une seule réponse définitive et purge à 90 jours révolus, jamais avant la réponse",async t=>{
  const {local,p,boite,gerer,consulter}=boitePrivee(t);
  const jour=86_400_000,cree=Date.now();
  let date=cree;
  t.mock.method(Date,"now",()=>date);
  await boite(p);
  await boite({...p,secret:randomBytes(32).toString("hex")});
  date+=200*jour;
  const {demandes}=await (await gerer()).json();
  assert.equal(demandes.length,2);
  const id=local.prepare("SELECT id FROM demandes_droits ORDER BY rowid LIMIT 1").get().id;
  const choix=["Réponse définitive A.","Réponse définitive B."];
  const essais=await Promise.all(choix.map(reponse=>gerer({id,reponse})));
  assert.deepEqual(essais.map(r=>r.status).sort(),[200,409]);
  const reponse=choix[essais.findIndex(r=>r.status===200)],expiration=date+90*jour;
  assert.deepEqual(await (await consulter()).json(),{cree,reponse,expiration});
  date=expiration-1;
  assert.deepEqual(await (await gerer({id,reponse})).json(),{ok:true});
  assert.deepEqual(await (await boite(p)).json(),{ok:true});
  assert.equal((await (await consulter()).json()).expiration,expiration);
  assert.equal((await (await gerer()).json()).demandes[1].id,id);
  date=expiration;
  assert.equal((await consulter()).status,404);
  assert.equal((await gerer({id,reponse})).status,404);
  assert.equal(local.prepare("SELECT count(*) n FROM demandes_droits").get().n,1);
  assert.equal(local.prepare("SELECT expiration FROM demandes_droits").get().expiration,0);
});

test("les deux routes des droits bornent le texte et les requêtes sans divulguer la clé",async t=>{
  const {p,boite,gerer}=boitePrivee(t);
  // Dix chiffres de cette référence fictive ressemblent à un numéro de téléphone.
  const alerte={...p,message:"Mise à jour de la référence 1fd0e7c6-f2a8-4447-a8aa-0639981234d3.\nMerci."};
  assert.equal((await boite(alerte)).status,200);
  const {id,message}=(await (await gerer()).json()).demandes[0];
  assert.equal(message,alerte.message);
  for (const texte of ["123456789","a".repeat(1201),"Contact au 06 23 45 67 89",message+" 06 39 98 12 34","Contact nom@example.org",
    "Consultez https://exemple.org","Consultez exemple.fr","Voici ma clé "+p.secret,
    "<a href='test'>Lien</a>","[lien](destination)", "texte\u202emasqué",null,42]) {
    assert.equal((await boite({...p,message:texte})).status,400);
    assert.equal((await gerer({id,reponse:texte})).status,400);
  }
  assert.equal((await gerer({id,reponse:message})).status,200);
  for (const changement of [{secret:"a".repeat(63)},{secret:"A".repeat(64)},{motif:"inconnu"},
    {id},{action:"consulter"},{action:"effacer"}]) {
    const r=await boite({...p,...changement});
    assert.equal(r.status,400);
    assert.ok(!(await r.text()).includes(p.secret));
  }
  assert.equal((await boite(p,{headers:{Origin:"https://tiers.example.org"}})).status,403);
  assert.equal((await boite(p,{method:"GET"})).status,405);
  assert.equal((await boite(p,{body:"x".repeat(8193)})).status,413);
  assert.equal((await boite(p,{headers:{"Content-Type":"text/plain"}})).status,415);
  for (const path of ["/api/confidentialite","/api/droits"]) {
    assert.equal((await boite(p,{path:path+"?secret=interdit"})).status,404);
    const req=await boite(null,{path,method:"OPTIONS",headers:{"Access-Control-Request-Method":"POST"}});
    assert.equal(req.status,204);
    assert.equal(req.headers.get("Access-Control-Allow-Headers").includes("Authorization"),path==="/api/droits");
  }
  for (const motif of ["acces","rectification","effacement","opposition","limitation","autre"])
    assert.equal((await boite({...p,motif,secret:randomBytes(32).toString("hex"),message:"é".repeat(1200)})).status,200);
});

test("boîte limitée aux 50 plus anciennes demandes et plafonds indépendants de la consultation",async t=>{
  const {env,p,boite,gerer,consulter}=boitePrivee(t);
  const cles=[];
  env.CAMPAGNE={limit:async({key})=>{cles.push(key);return {success:true}}};
  await boite(p);
  const id=(await (await gerer()).json()).demandes[0].id;
  for(let n=1;n<60;n++)
    assert.equal((await boite({...p,secret:randomBytes(32).toString("hex")})).status,200);
  assert.equal((await boite({...p,secret:randomBytes(32).toString("hex")})).status,429);
  assert.equal((await boite(p)).status,200);
  assert.equal((await gerer({id,reponse:"Réponse définitive."})).status,200);
  const {demandes}=await (await gerer()).json();
  assert.equal(demandes.length,50);
  assert.ok(demandes.every((d,i)=>!d.reponse && (!i || d.cree>=demandes[i-1].cree)));
  assert.deepEqual([...new Set(cles)],["confidentialite/deposer"]);
  env.CAMPAGNE={limit:async()=>({success:false})};
  assert.equal((await boite(p)).status,429);
  assert.equal((await consulter()).status,200);
  assert.equal((await envoi({...env,CAMPAGNE:{limit:async()=>({success:true})}},example)).status,201);
});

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
  for (const mission of ["non-publique",12,null,["m0000000000000000"]])
    assert.equal((await envoi(env,{...example,mission})).status,400);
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

test("la page suit les missions de l’édition en ligne sans attendre un déploiement",async t=>{
  const {env}=environnement(t);
  const path="/api/missions",id="m"+randomBytes(8).toString("hex");
  const acces=t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(url,origin+"/donnees/mcp/missions.json");
    return Response.json({version:1,lignes:[ligneMission({id,code:"91114",commune:"Brunoy",annee:2025,statut:"a_lire",
      titre:"Colis de Noël",url:example.source,motif:null,canal:"presse",priorite:0,editeur:"CCAS",date:null,
      rattachement:"relu",manque:"annee",indiceRemise:false})]});
  });
  const lire=async()=>await (await envoi(env,null,{method:"GET",path})).json();
  assert.equal((await envoi(env,{id,action:"reserver"},{path})).status,200);
  assert.equal((await lire()).reservations[0].id,id);
  assert.equal((await envoi(env,{...example,mission:id})).status,201);
  assert.deepEqual((await lire()).proposees,[id]);
  assert.equal(acces.mock.callCount(),1);
});

// File du robot. Les identifiants et les clés n’existent qu’en mémoire dans ce test.
const nouvelle = {commune:"Brunoy",source:"https://mairie.example.org/sans-date.pdf"};
function activer({local,env}) {
  for (const nom of ["0005_automate","0015_reessais","0017_attente_documentaire","0018_relectures_documentaires","0019_suivi_complements"])
    local.exec(readFileSync(new URL("migrations/"+nom+".sql",import.meta.url),"utf8"));
  env.CLE_AUTOMATE=randomBytes(32).toString("hex");
}
function robot(env,options={}) {
  const {params="",corps,method=corps?"POST":"GET",cle=env.CLE_AUTOMATE,headers={}}=options;
  return worker.fetch(new Request("https://collectif.example.org/api/automate"+params,{
    method,headers:{...(cle?{Authorization:"Bearer "+cle}:{}),"Content-Type":"application/json",...headers},
    body:corps ? JSON.stringify(corps) : undefined
  }),env);
}

function relaisVeille(t) {
  const {env,local}=environnement(t);
  activer({env,local});
  env.CLE_VEILLE_PUBLIQUE=randomBytes(32).toString("hex");
  env.CLE_EDITION=randomBytes(32).toString("hex");
  local.exec("PRAGMA foreign_keys=ON");
  local.exec(readFileSync(new URL("migrations/0016_veille.sql",import.meta.url),"utf8"));
  const soumettre=(interne,contenu,cle=interne?env.CLE_AUTOMATE:env.CLE_VEILLE_PUBLIQUE,entetes={})=>
    worker.fetch(new Request("https://collectif.example.org/api/veille-"+(interne?"interne":"publique"),{
      method:contenu?"POST":"GET",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+cle,...entetes},
      body:contenu?JSON.stringify(contenu):undefined
    }),env);
  const lot="a".repeat(64),sites={"91114":"https://mairie.example.org/"},pdf=[{code:"91114",url:nouvelle.source,pages:[2]}];
  return {env,local,lire:(...args)=>soumettre(false,...args),plan:(...args)=>soumettre(true,...args),
    commande:{lot,jour:"2025-12-01",serie:"a".repeat(32),sites,pdf,remplace:null},
    attendu:{lot,sites,pdf},retour:{lot,releves:{"91114":["lu"]},resultats:[]}};
}
test("la clé de veille est isolée des contributions, du planificateur et des résultats",async t=>{
  const {env,lire,plan,commande,attendu,retour}=relaisVeille(t);
  const cle=env.CLE_VEILLE_PUBLIQUE;
  assert.equal((await robot(env,{cle})).status,401);
  assert.equal((await robot(env,{cle,params:"?signal=1"})).status,401);
  assert.equal((await plan(null,cle)).status,401);
  assert.equal((await lire(null,env.CLE_EDITION)).status,401);
  assert.equal((await lire(null,env.CLE_AUTOMATE)).status,401);
  assert.equal((await lire(null,cle,{Origin:origin})).status,403);
  assert.deepEqual(await (await lire()).json(),{lot:null});
  assert.equal((await lire(commande)).status,400);
  assert.equal((await plan({...commande,remarque:"exclue"})).status,400);
  assert.equal((await plan({...commande,sites:{"91114":"https://exemple.fr/?token=prive"}})).status,400);
  assert.equal((await plan({...commande,pdf:[{code:"91114",url:"https://exemple.fr/test.pdf",id:2}]})).status,400);
  assert.equal((await plan(commande)).status,204);
  assert.deepEqual(await (await lire()).json(),attendu);
  assert.equal((await lire({...retour,lot:"b".repeat(64)})).status,409);
  assert.equal((await lire(retour)).status,204);
  assert.equal((await lire(retour)).status,409);
  assert.deepEqual(await (await lire()).json(),{lot:null});
  assert.deepEqual((await (await plan()).json()).retour,retour);
});

test("veille bornée, fragmentée, résistante aux écritures concurrentes et aux lots périmés",async t=>{
  const {local,lire,plan,commande,retour}=relaisVeille(t);
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  assert.equal((await plan(commande)).status,204);
  assert.equal((await plan({...commande,lot:"b".repeat(64)})).status,409);
  const long={...retour,releves:Object.fromEntries(Array.from({length:1600},(_,i)=>
    [String(i+10000),["lu",["pv","https://exemple.fr/"+"a".repeat(220)]]]))};
  assert.equal((await lire(long)).status,204);
  assert.equal(local.prepare("SELECT count(*) n FROM veille_fragments").get().n,2);
  assert.deepEqual((await (await plan()).json()).retour,long);
  assert.equal((await plan({...commande,lot:"b".repeat(64),remplace:commande.lot})).status,204);
  assert.equal(local.prepare("SELECT count(*) n FROM veille_fragments").get().n,0);
  assert.equal((await lire(retour)).status,409);
  date+=31*3600*1000;
  assert.deepEqual(await (await lire()).json(),{lot:null});
  assert.deepEqual(await (await plan()).json(),{lot:null});
});

test("le signal privé ignore les dépôts différés, préserve les reprises et ne renvoie aucun détail",async t=>{
  const {env,local}=environnement(t);
  activer({env,local});
  for (const nom of ["0006_edition","0011_retrait_edition","0013_droits","0014_minimisation"])
    local.exec(readFileSync(new URL("migrations/"+nom+".sql",import.meta.url),"utf8"));
  const lire=()=>robot(env,{params:"?signal=1"});
  assert.equal((await robot(env,{cle:null,params:"?signal=1"})).status,401);
  assert.deepEqual(await (await lire()).json(),{travail:false});
  assert.equal((await envoi(env,nouvelle)).status,201);
  assert.deepEqual(await (await lire()).json(),{travail:true});
  local.prepare("UPDATE file_automate SET reprendre_apres=?").run(Date.now()+300000);
  assert.deepEqual(await (await lire()).json(),{travail:false});
  local.prepare("INSERT INTO file_edition(ref,empreinte,code,annee,fiche,centimes,taxe,source,page,cree) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(),"a".repeat(64),"91114",2025,"exemple",2400,"TTC",nouvelle.source,1,1);
  assert.deepEqual(await (await lire()).json(),{travail:true});
  assert.equal((await robot(env,{params:"?signal=1&suivi=1"})).status,400);
});

test("deux reports durables sans double comptage, sans bloquer la file ni transmettre de motif",async t=>{
  const {env,local}=environnement(t);
  activer({env,local});
  const heure=3_600_000;
  let date=Date.now();
  t.mock.method(Date,"now",()=>date);
  const {id}=await (await envoi(env,example)).json();
  const liste=async()=>await (await robot(env,{params:"?limite=1&reessais=1"})).json();
  const reporter=reessai=>robot(env,{corps:{id,reessai}});
  const initial=(await liste()).dossiers[0];
  assert.equal(initial.reessais,0);
  assert.ok(!Object.hasOwn((await (await robot(env)).json()).dossiers[0],"reessais"));
  assert.equal((await reporter(2)).status,409);
  const duo=await Promise.all([reporter(1),reporter(1)]);
  for (const r of duo) assert.deepEqual(await r.json(),{id,reessai:1});
  assert.deepEqual(await liste(),{dossiers:[],total:1});
  date+=heure-1;
  assert.equal((await reporter(1)).status,200);
  assert.equal((await reporter(2)).status,409);
  const autre=await (await envoi(env,nouvelle)).json();
  assert.equal((await liste()).dossiers[0].id,autre.id);
  date++;
  assert.equal((await liste()).dossiers[0].id,autre.id);
  assert.equal((await robot(env,{corps:{id:autre.id,issue:25}})).status,200);
  assert.deepEqual((await liste()).dossiers[0],{...initial,reessais:1});
  assert.equal((await reporter(2)).status,200);
  assert.equal((await reporter(1)).status,409);
  date+=3*heure-1;
  assert.deepEqual(await liste(),{dossiers:[],total:1});
  date++;
  assert.deepEqual((await liste()).dossiers[0],{...initial,reessais:2});
  assert.equal((await reporter(3)).status,400);
  assert.equal((await robot(env,{corps:{id,issue:88}})).status,200);
  assert.equal((await reporter(2)).status,409);
  assert.deepEqual(await liste(),{dossiers:[],total:0});
});

test("les reports exigent la clé automate et le rang exact, sans altérer la file sur erreur",async t=>{
  const {env,local}=environnement(t);
  activer({env,local});
  const {id}=await (await envoi(env,example)).json();
  const corps={id,reessai:1};
  for(const invalide of [{...corps,issue:4},{...corps,details:"note"},{...corps,id:"inconnu"},
    {id,reessai:true},{id,reessai:"1"},{id,reessai:0}])
    assert.equal((await robot(env,{corps:invalide})).status,400);
  for(const params of ["?reessais=2","?reessais=1&reessais=1","?suivi=1&reessais=1"])
    assert.equal((await robot(env,{params})).status,400);
  assert.equal((await robot(env,{cle:"",corps})).status,401);
  assert.equal((await robot(env,{corps,headers:{Origin:origin}})).status,403);
  local.exec("CREATE TRIGGER panne BEFORE UPDATE ON file_automate BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await robot(env,{corps})).status,503);
  assert.equal((await (await robot(env,{params:"?reessais=1"})).json()).dossiers[0].reessais,0);
});

test("la migration conserve les reçus historiques sans alimenter la file ni empêcher un retour arrière",async t=>{
  const {env,local}=environnement(t,true);
  activer({local,env});
  const insertion="INSERT INTO propositions (id,empreinte,code,commune,annee,organisme,source,observations,cree) "+
    "VALUES (?,?,?,?,?,?,?,?,?)";
  const historique=[example.code_insee,example.commune,2024,example.organisme,
    "https://mairie.example.org/bilan.pdf#page=6",example.observations,Date.now()];
  local.prepare(insertion).run("ancien","a",...historique);
  local.exec(migrationDepots);
  local.prepare(insertion).run("ancien-worker","b",...historique);
  const rep=await envoi(env);
  assert.equal(rep.status,200);
  assert.equal((await rep.json()).id,"ancien");
  assert.equal((await (await robot(env)).json()).total,0);
  assert.equal(local.prepare("SELECT count(*) n FROM propositions WHERE preuve IS NULL").get().n,2);
  assert.equal((await envoi(env,{...example,observations:"Le nombre est erroné."})).status,201);
});

test("le robot reçoit uniquement le signal de correction, la relecture conserve le texte original",async t=>{
  for (const positif of ["À supprimer","A\u0300 SUPPRIMER","demande de retrait","Corrigé","CORRECTIONS",
    "inexactes","erronés","contestez","rectifier","fausses","une erreur","L’année incorrecte."])
    assert.ok(demande(positif),positif);
  for (const negatif of ["","exemple","incorrigible","correctionnel","erreur_type","éperreur","字erreur",null,3])
    assert.equal(demande(negatif),false);
  const {env,local}=environnement(t);
  activer({local,env});
  const original=await (await envoi(env,example)).json();
  const observations="Détail confidentiel. Le nombre est ERRONÉ.";
  const rectification=await (await envoi(env,{...example,observations})).json();
  const {dossiers}=await (await robot(env)).json();
  assert.equal(dossiers.length,2);
  assert.equal(dossiers.find(d=>d.id===original.id).observations,"");
  assert.equal(dossiers.find(d=>d.id===rectification.id).observations,"correction");
  assert.doesNotMatch(JSON.stringify(dossiers),/organisme|CCAS de Brunoy|confidentiel|904 colis/);
  const prive=local.prepare("SELECT observations,organisme FROM propositions WHERE id=?").get(rectification.id);
  assert.equal(prive.observations,observations);
  assert.equal(prive.organisme,example.organisme);
});

test("un document équivalent garde son reçu et autorise une correction distincte par page",async t=>{
  const {env,local}=environnement(t);
  activer({local,env});
  const variante={...example,source:"https://www.mairie.example.org/%62ilan.pdf#page=06&zoom=125",
    organisme:"Service municipal",observations:"  LE bilan indique 904 colis de Noël distribués aux aînés! "};
  const reponses=await Promise.all([envoi(env,example),envoi(env,variante)]);
  assert.deepEqual(reponses.map(r=>r.status).sort(),[200,201]);
  const [un,deux]=await Promise.all(reponses.map(r=>r.json()));
  assert.equal(un.id,deux.id);
  const sansTexte=await (await envoi(env,{...example,observations:""})).json();
  assert.equal(sansTexte.id,un.id);
  assert.equal((await envoi(env,{...example,observations:"Correction du montant."})).status,201);
  assert.equal((await envoi(env,{...example,observations:"Autre remarque."})).status,429);
  assert.equal((await envoi(env,{...example,source:"https://mairie.example.org/bilan.pdf#page=8"})).status,201);
  assert.equal((await (await robot(env)).json()).total,3);
  local.exec("UPDATE propositions SET cree=0");
  assert.equal((await envoi(env,{...example,observations:"Autre remarque."})).status,201);
});

test("le plafond par document couvre les pages et les campagnes, celui par commune laisse ses voisines libres",async t=>{
  const {env,local}=environnement(t);
  for(let page=1;page<=plafonds.document;page++) {
    assert.equal((await envoi(env,{...example,source:"https://mairie.example.org/bilan.pdf#page="+page})).status,201);
  }
  const voisine={...example,commune:"Paris",code_insee:"75056"};
  assert.equal((await envoi(env,{...voisine,source:"https://mairie.example.org/bilan.pdf?format=pdf#page=15"})).status,429);
  const piece=i=>({...example,source:"https://collectif.example.org/"+i+".pdf"});
  const essais=await Promise.all(Array.from({length:plafonds.campagne-plafonds.document+1},(_,i)=>envoi(env,piece(i))));
  assert.equal(essais.filter(r=>r.status===429).length,1);
  assert.equal(local.prepare("SELECT count(*) n FROM propositions").get().n,plafonds.campagne);
  assert.equal((await envoi(env,{...voisine,source:piece(0).source})).status,201);
  assert.equal((await envoi(env,{...piece(42),annee:2025})).status,201);
});

// Amorcer les fenêtres glissantes sans simuler des centaines d'appels réseau.
function remplir(base,n,age,automate=false) {
  const ajout=base.prepare("INSERT INTO propositions "+
    "(id,empreinte,code,commune,annee,organisme,source,observations,cree,hote_document) "+
    "VALUES (?,?,?,'Paris',2025,'CCAS',?,'',?,'mairie.example.org')");
  const file=automate && base.prepare("INSERT INTO file_automate(proposition,cree) VALUES(?,?)");
  const date=Date.now()-age, depart=base.prepare("SELECT count(*) n FROM propositions").get().n;
  for(let i=depart;i<depart+n;i++){
    const id=crypto.randomUUID();
    ajout.run(id,id,"75056","https://mairie.example.org/"+i+".pdf",date);
    if(file) file.run(id,date);
  }
}

test("les variantes www partagent la limite horaire de l’hôte sans bloquer les autres sources",async t=>{
  const {env,local}=environnement(t);
  remplir(local,plafonds.hote-1,20*60_000);
  const piece={...example,source:"https://www.mairie.example.org/rapport.pdf"};
  assert.equal((await envoi(env,piece)).status,201);
  assert.equal((await envoi(env,example)).status,429);
  assert.equal((await envoi(env,{...example,source:"https://autre.example.org/rapport.pdf"})).status,201);
  local.exec("UPDATE propositions SET cree=0");
  assert.equal((await envoi(env,example)).status,201);
});

test("la dernière place est attribuée atomiquement et un doublon reste confirmé à capacité atteinte",async t=>{
  const {env,local}=environnement(t);
  activer({local,env});
  remplir(local,plafonds.dixMinutes-1,1000);
  const essais=[1,2].map(n=>({...example,mission:missions[n],source:"https://autre.example.org/"+n+".pdf"}));
  const reponses=await Promise.all(essais.map(p=>envoi(env,p)));
  assert.deepEqual(reponses.map(r=>r.status).sort(),[201,429]);
  const refus=reponses.find(r=>r.status===429);
  assert.equal(refus.headers.get("Retry-After"),"600");
  assert.equal((await refus.json()).id,undefined);
  const i=reponses.findIndex(r=>r.status===201);
  const recu=await reponses[i].json();
  const bis=await envoi(env,essais[i]);
  assert.equal(bis.status,200);
  assert.equal((await bis.json()).id,recu.id);
  assert.equal(local.prepare("SELECT count(*) n FROM propositions").get().n,plafonds.dixMinutes);
  assert.equal(local.prepare("SELECT count(*) n FROM missions_proposees").get().n,1);
  assert.equal((await (await robot(env)).json()).total,1);
});

test("l’heure glissante réserve les dernières places aux communes encore absentes",async t=>{
  const {env,local}=environnement(t);
  const autre={...example,source:"https://collectif.example.org/rapport.pdf"};
  remplir(local,plafonds.heure-plafonds.reserve,20*60_000);
  assert.equal((await envoi(env,{...autre,commune:"Paris",code_insee:"75056"})).status,429);
  assert.equal((await envoi(env,autre)).status,201);
  remplir(local,plafonds.reserve-1,20*60_000);
  assert.equal((await envoi(env,{...autre,commune:"Limoges",code_insee:"87085"})).status,429);
});

test("une file saturée se libère sur accusé ou après douze heures, sans perdre les dossiers anciens",async t=>{
  const {env,local}=environnement(t);
  activer({local,env});
  remplir(local,plafonds.fileDouzeHeures,2*3600_000,true);
  assert.equal((await envoi(env,example)).status,429);
  const {id}=local.prepare("SELECT proposition AS id FROM file_automate LIMIT 1").get();
  assert.equal((await robot(env,{corps:{id,issue:17}})).status,200);
  assert.equal((await envoi(env,example)).status,201);
  assert.equal((await envoi(env,nouvelle)).status,429);
  local.exec("UPDATE file_automate SET cree=0");
  assert.equal((await envoi(env,nouvelle)).status,201);
  assert.equal((await (await robot(env)).json()).total,plafonds.fileDouzeHeures+1);
});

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
    ["annee","code","commune","cree","fiche","id","observations","source"]);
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
  contexte.local.exec(readFileSync(new URL("migrations/0011_retrait_edition.sql",import.meta.url),"utf8"));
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
function retirer(env,id) {
  return edition(env,{cle:env.CLE_AUTOMATE,corps:{id,retrait:true}});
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
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[]});
  assert.equal((await robot(env,{corps:{id,issue:37}})).status,200);
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[{id,issue:37}]});
  const finale={ref,statut:"publie"};
  for (const corps of [{...finale,motif:"Champ refusé"},{...finale,statut:"autre"}]) {
    assert.equal((await edition(env,{corps})).status,400);
  }
  assert.deepEqual(await (await edition(env,{corps:finale})).json(),finale);
  assert.deepEqual(await (await edition(env,{corps:finale})).json(),finale);
  assert.equal((await edition(env,{corps:{ref,statut:"conflit"}})).status,409);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
  assert.deepEqual(await suivis(env),{suivis:[{id,issue:37,statut:"publie"}],attentes:[]});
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
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[]});
  await robot(env,{corps:{id,issue:30}});
  await robot(env,{corps:{id:bis,issue:31}});
  assert.deepEqual(await suivis(env),{suivis:[{id,issue:30,statut:"conflit"},{id:bis,issue:31,statut:"conflit"}],attentes:[]});
});

test("retrait strictement privé, sans contenu ni accès par la clé de publication",async t=>{
  const {env,local}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  const corps={id,retrait:true};
  const cle=env.CLE_AUTOMATE;
  assert.equal((await edition(env,{cle,method:"HEAD"})).status,204);
  assert.equal((await edition(env,{corps})).status,400);
  assert.equal((await edition(env,{cle:"",corps})).status,401);
  assert.equal((await edition(env,{cle,corps,params:"?retrait=1"})).status,400);
  assert.equal((await edition(env,{cle,corps,headers:{Origin:origin}})).status,403);
  assert.equal((await robot(env,{cle:env.CLE_EDITION,params:"?suivi=1"})).status,401);
  for (const invalide of [{id},{retrait:true},{id:"autre",retrait:true},{...corps,depense:budget},
    {...corps,note:"confidentiel"},...[false,0,1,"true",null].map(retrait=>({id,retrait}))]) {
    assert.equal((await edition(env,{cle,corps:invalide})).status,400);
  }
  assert.equal((await retirer(env,crypto.randomUUID())).status,204);
  assert.equal(local.prepare("SELECT count(*) n FROM retraits_edition").get().n,0);
  const retraits=await Promise.all([retirer(env,id),retirer(env,id)]);
  for (const reponse of retraits) {
    assert.equal(reponse.status,204);
    assert.equal(await reponse.text(),"");
    assert.match(reponse.headers.get("Cache-Control"),/no-store/);
    assert.equal(reponse.headers.has("Access-Control-Allow-Origin"),false);
  }
  assert.equal(local.prepare("SELECT count(*) n FROM retraits_edition WHERE ref IS NULL").get().n,1);
  assert.equal((await approuver(env,id)).status,409);
  assert.equal((await approuver(env,id,{...budget,centimes:2000})).status,409);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

test("un retrait invalide la référence et bloque la reprise sans affecter une autre contribution",async t=>{
  const {env,local}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  const {ref}=await (await approuver(env,id)).json();
  await robot(env,{corps:{id,issue:21}});
  const initial=local.prepare("SELECT * FROM propositions").get();
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[{id,issue:21}]});
  assert.equal((await retirer(env,id)).status,204);
  const trace=local.prepare("SELECT * FROM retraits_edition").get();
  assert.equal(trace.ref,ref);
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[]});
  assert.equal((await edition(env,{corps:{ref,statut:"publie"}})).status,404);
  assert.equal((await approuver(env,id)).status,409);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
  assert.deepEqual(local.prepare("SELECT * FROM propositions").get(),initial);
  assert.equal(local.prepare("SELECT issue FROM file_automate").get().issue,21);
  const {id:bis}=await (await envoi(env,{commune:example.commune,source:budget.source})).json();
  const nouvel=await (await approuver(env,bis)).json();
  assert.equal(nouvel.statut,"attente");
  assert.notEqual(nouvel.ref,ref);
  assert.equal((await retirer(env,id)).status,204);
  assert.deepEqual(local.prepare("SELECT * FROM retraits_edition").get(),trace);
  assert.deepEqual(await (await edition(env)).json(),{editions:[{ref:nouvel.ref,depense:budget}]});
});

test("deux dossiers de même empreinte ne perdent que leurs propres droits de publication",async t=>{
  const {env}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  const {id:bis}=await (await envoi(env,{commune:example.commune,source:budget.source})).json();
  const {ref}=await (await approuver(env,id)).json();
  assert.equal((await (await approuver(env,bis)).json()).ref,ref);
  await robot(env,{corps:{id,issue:22}});
  await robot(env,{corps:{id:bis,issue:23}});
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[{id,issue:22},{id:bis,issue:23}]});
  assert.equal((await retirer(env,id)).status,204);
  assert.deepEqual(await suivis(env),{suivis:[],attentes:[{id:bis,issue:23}]});
  assert.deepEqual(await (await edition(env)).json(),{editions:[{ref,depense:budget}]});
  assert.equal((await approuver(env,id)).status,409);
  assert.equal((await approuver(env,bis)).status,200);
  assert.equal((await retirer(env,bis)).status,204);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

test("un retrait après publication ou conflit préserve la décision finale et son suivi",async t=>{
  for (const statut of ["publie","conflit"]) {
    const {env,local}=configEdition(t);
    const {id}=await (await envoi(env,example)).json();
    const {ref}=await (await approuver(env,id)).json();
    await robot(env,{corps:{id,issue:24}});
    assert.equal((await edition(env,{corps:{ref,statut}})).status,200);
    const initial=local.prepare("SELECT * FROM file_edition").get();
    assert.equal((await retirer(env,id)).status,204);
    assert.deepEqual(local.prepare("SELECT * FROM file_edition").get(),initial);
    assert.equal(local.prepare("SELECT count(*) n FROM retraits_edition").get().n,0);
    assert.deepEqual(await suivis(env),{suivis:[{id,issue:24,statut}],attentes:[]});
  }
});

test("approbation et retrait concurrents ne laissent jamais une édition en attente",async t=>{
  const {env,local}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  const [approbation,retrait]=await Promise.all([approuver(env,id),retirer(env,id)]);
  assert.equal(retrait.status,204);
  assert.ok([200,409].includes(approbation.status));
  assert.equal((await approuver(env,id)).status,409);
  assert.equal(local.prepare("SELECT count(*) n FROM correspondance_edition").get().n,0);
  assert.equal(local.prepare("SELECT count(*) n FROM file_edition").get().n,0);
});

test("retrait et accusé de publication concurrents préservent la première transaction validée",async t=>{
  for (const retraitAvant of [true,false]) {
    const {env,local}=configEdition(t);
    const {id}=await (await envoi(env,example)).json();
    const {ref}=await (await approuver(env,id)).json();
    const publier=()=>edition(env,{corps:{ref,statut:"publie"}});
    const demandes=retraitAvant ? [retirer(env,id),publier()] : [publier(),retirer(env,id)];
    const reponses=await Promise.all(demandes);
    assert.equal(reponses[retraitAvant?0:1].status,204);
    const accuse=reponses[retraitAvant?1:0].status;
    const retrait=local.prepare("SELECT count(*) n FROM retraits_edition").get().n;
    const publie=local.prepare("SELECT count(*) n FROM file_edition WHERE statut='publie'").get().n;
    assert.equal(retrait+publie,1);
    assert.equal(accuse,publie ? 200 : 404);
    assert.deepEqual(await (await edition(env)).json(),{editions:[]});
  }
});

test("une panne au retrait annule aussi le blocage et le détachement avant reprise",async t=>{
  const {env,local}=configEdition(t);
  const {id}=await (await envoi(env,example)).json();
  const {ref}=await (await approuver(env,id)).json();
  local.exec("CREATE TRIGGER panne BEFORE DELETE ON file_edition BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await retirer(env,id)).status,503);
  assert.equal(local.prepare("SELECT count(*) n FROM retraits_edition").get().n,0);
  assert.equal(local.prepare("SELECT ref FROM correspondance_edition").get().ref,ref);
  assert.deepEqual(await (await edition(env)).json(),{editions:[{ref,depense:budget}]});
  local.exec("DROP TRIGGER panne");
  assert.equal((await retirer(env,id)).status,204);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

// Un instantané de marchés ne contient ni proposition, ni montant, ni texte libre.
const avis = "https://www.boamp.fr/pages/avis/?q=idweb:26-39278";
const achat = "https://marchespublics.grandlyon.com/avis/index.cfm?IDS=6&fuseaction=pub.affPublication&refPub=MPI-pub-2025101008&serveur=MPI";
const bulletin = "https://mairie.example.org/actualit%C3%A9s/bulletin%20hiver.pdf#page=9";
const decision = {id:"decp-Exemple_42",empreinte:"a".repeat(64),sources:[avis,achat,bulletin]};
const paquet = {marches:[decision]};
test("les références numériques des profils d’acheteur excluent les paramètres libres",async t=>{
  const {env}=configMarches(t);
  const url="https://www.marches-publics.info/avis/index.cfm?IDS=25&fuseaction=pub.affPublication&refPub=MPI-pub-2025091004&serveur=MPI";
  for (const [lien,statut] of [[url,204],[url+"&commentaire=libre",400],[url.replace("2025091004","inconnu"),400]]) {
    assert.equal((await relais(env,{corps:{marches:[{...decision,sources:[lien]}]}})).status,statut);
  }
});
function configMarches(t) {
  const contexte=configEdition(t);
  contexte.local.exec(readFileSync(new URL("migrations/0007_marches.sql",import.meta.url),"utf8"));
  return contexte;
}
function relais(env,options={},chemin="/api/marches") {
  const {params="",corps,method=corps===undefined?"GET":"POST",
    cle=method==="POST"?env.CLE_AUTOMATE:env.CLE_EDITION,headers={},brut}=options;
  return worker.fetch(new Request("https://collectif.example.org"+chemin+params,{
    method,headers:{...(cle?{Authorization:"Bearer "+cle}:{}),"Content-Type":"application/json",...headers},
    body:brut ?? JSON.stringify(corps)
  }),env);
}

test("les marchés séparent lecture et écriture sans accès navigateur ni clé de relecture",async t=>{
  const {env,local}=configMarches(t);
  for (const cle of [env.CLE_AUTOMATE,env.CLE_EDITION]) {
    const rep=await relais(env,{method:"HEAD",cle});
    assert.equal(rep.status,204);
    assert.equal(await rep.text(),"");
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
    assert.match(rep.headers.get("Cache-Control"),/private, no-store/);
    assert.equal((await relais(env,{method:"OPTIONS",cle,headers:{Origin:origin}})).status,403);
  }
  for (const [options,statut] of [
    [{cle:""},401],[{headers:admin(local)},401],[{cle:env.CLE_AUTOMATE},403],
    [{cle:env.CLE_EDITION,corps:paquet},403],[{method:"DELETE"},405],
    [{headers:{Origin:origin}},403],[{headers:{"Sec-Fetch-Site":"none"}},403],
    [{params:"?limite=1"},400],[{params:"?cle=inutile",corps:paquet},400],
    [{corps:paquet,headers:{"Content-Type":"text/plain"}},415],
    [{corps:paquet,headers:{"Content-Length":"8388609"}},413],
    [{corps:paquet,brut:"{"},400]
  ]) {
    const rep=await relais(env,options);
    assert.equal(rep.status,statut);
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
  }
  const doubles={...env,CLE_AUTOMATE:env.CLE_EDITION};
  assert.equal((await relais(doubles)).status,401);
  assert.equal((await relais(doubles,{corps:paquet})).status,401);
  assert.equal((await relais({...env,LECTURES:{limit:async()=>({success:false})}})).status,429);
  assert.equal((await relais({...env,DB:null},{method:"HEAD"})).status,503);
  assert.deepEqual(await (await relais(env)).json(),{marches:[]});
});

test("l'instantané remplace les décisions en une transaction, même vide, et supporte 1 000 marchés",async t=>{
  const {env,local}=configMarches(t);
  await envoi(env,{...example,observations:"Pièce confidentielle"});
  assert.equal((await relais(env,{corps:paquet})).status,204);
  assert.equal((await relais(env,{corps:paquet})).status,204);
  assert.deepEqual(await (await relais(env)).json(),paquet);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
  const mille={marches:Array.from({length:1000},(_,i)=>({...decision,id:"boamp-26-"+i}))};
  const trop={marches:[...mille.marches,decision]};
  assert.equal((await relais(env,{corps:trop})).status,400);
  local.exec("CREATE TRIGGER panne BEFORE INSERT ON instantane_marches WHEN NEW.partie=1 BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await relais(env,{corps:mille})).status,503);
  assert.deepEqual(await (await relais(env)).json(),paquet);
  local.exec("DROP TRIGGER panne");
  assert.equal((await relais(env,{corps:mille})).status,204);
  assert.deepEqual(await (await relais(env)).json(),mille);
  assert.equal((await relais(env,{corps:{marches:[]}})).status,204);
  assert.deepEqual(await (await relais(env)).json(),{marches:[]});
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM instantane_marches").get().n,0);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,1);
});

test("le relais rejette le lot entier en cas de champ privé, doublon ou référence documentaire non conforme",async t=>{
  const {env,local}=configMarches(t);
  assert.equal((await relais(env,{corps:paquet})).status,204);
  for (const corps of [null, [], {}, {marches:null}, {...paquet,observations:"privé"},
                       {marches:[decision,decision]},{marches:[null]}]) {
    assert.equal((await relais(env,{corps})).status,400);
  }
  const pdf="https://mairie.example.org/";
  for (const champs of [
    {id:"autre-1"},{id:"boamp-"},{id:"decp-1?a=b"},{id:"decp-"+"x".repeat(246)},
    {empreinte:"a".repeat(63)},{empreinte:"A".repeat(64)},{empreinte:null},{issue:1},
    {sources:[avis,avis]},{sources:[]},{sources:[avis,achat,bulletin,pdf]},{sources:null},
    ...[null,1,"",pdf+"a".repeat(2048),pdf+"x#page=0",pdf+"x#mail",pdf+"x#page=1#autre",
      pdf+"x?texte=libre",pdf+"x?token=prive",pdf+"a%40exemple.org",pdf+"a%2540exemple.org",
      pdf+"a%09b.pdf",pdf+"a%0db.pdf",pdf+"a%5Cb",pdf+"06-12-34-56-78.pdf",pdf+"token/prive",
      pdf+"github_pat_confidentiel",pdf+"doc/../bilan",pdf+"a%GG.pdf",pdf+"contact%3Fmessage=prive",
      "http://mairie.example.org/x","https://127.0.0.1/x","https://nom:secret@mairie.example.org/",
      "https://MAIRIE.example.org/x",avis+"&token=prive",avis.replace("boamp.fr","boamp.fr.exemple.org"),
      achat.replace("MPI-pub-2025101008","MPI-pub-prive"),achat+"&note=interdit",achat.replace("grandlyon","tiers")
    ].map(lien=>({sources:[lien]}))
  ]) {
    const resultat=await relais(env,{corps:{marches:[{...decision,...champs}]}});
    assert.equal(resultat.status,400,JSON.stringify(champs));
  }
  assert.deepEqual(await (await relais(env)).json(),paquet);
  local.prepare("UPDATE instantane_marches SET contenu=?").run(JSON.stringify([{...decision,motif:"privé"}]));
  const corrompu=await relais(env);
  assert.equal(corrompu.status,503);
  assert.doesNotMatch(await corrompu.text(),/privé/);
});

test("le registre brut valide un dépôt anonyme sans étendre les fiches de dépense",async t=>{
  const {env,local}=configMarches(t);
  const fiche=Object.keys(contrats).find(id=>contrats[id].code && contrats[id].year>=2004);
  assert.ok(fiche);
  assert.equal(Object.hasOwn(fiches,fiche),false);
  const {city,year,code}=contrats[fiche];
  const p={commune:city,code_insee:code,fiche,source:budget.source};
  const depot=await envoi(env,p);
  assert.equal(depot.status,201);
  const {id,annee}=await depot.json();
  assert.equal(annee,year);
  assert.equal(local.prepare("SELECT fiche FROM propositions WHERE id=?").get(id).fiche,fiche);
  assert.equal((await envoi(env,{...p,annee:year-1})).status,400);
  assert.equal((await envoi(env,{...p,commune:"Commune erronée"})).status,400);
  // Un marché que le service ne connaît pas ne fait pas perdre la pièce.
  const autre=await envoi(env,{...p,fiche:"decp-inconnu"});
  assert.equal(autre.status,201);
  assert.equal(local.prepare("SELECT fiche FROM propositions WHERE id=?").get((await autre.json()).id).fiche,null);
  assert.equal((await approuver(env,id,{...budget,code,annee,fiche})).status,400);
  assert.deepEqual(await (await relais(env)).json(),{marches:[]});
});

// Ces décisions sont un instantané indépendant des propositions et des marchés.
const paiement = {
  code:"12345",annee:2025,centimes:123456,taxe:null,payeur:"ccas",
  source:"https://mairie.example.org/actualit%C3%A9s/bilan%202025.PdF",page:1,
  marches:["boamp-26-12345","decp-A_B","decp-a_b"]
};
const virement = {paiements:[paiement]};
const paiements = (env,options) => relais(env,options,"/api/paiements");
function configPaiements(t) {
  const contexte=configMarches(t);
  contexte.local.exec(readFileSync(new URL("migrations/0008_paiements.sql",import.meta.url),"utf8"));
  contexte.local.exec(readFileSync(new URL("migrations/0009_territoires.sql",import.meta.url),"utf8"));
  return contexte;
}

test("les paiements réservent chaque méthode à sa clé et excluent les navigateurs et les paramètres",async t=>{
  const {env,local}=configPaiements(t);
  for (const cle of [env.CLE_AUTOMATE,env.CLE_EDITION]) {
    const rep=await paiements(env,{method:"HEAD",cle});
    assert.equal(rep.status,204);
    assert.equal(await rep.text(),"");
    assert.match(rep.headers.get("Cache-Control"),/private, no-store/);
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
  }
  for (const [options,statut] of [
    [{cle:""},401],[{headers:admin(local)},401],[{cle:env.CLE_AUTOMATE},403],
    [{cle:env.CLE_EDITION,corps:virement},403],[{method:"PUT"},405],
    [{headers:{Origin:origin},method:"OPTIONS"},403],[{headers:{"Sec-Fetch-Site":"none"}},403],
    [{params:"?page=2"},400],[{params:"?id=1",corps:virement},400],
    [{corps:virement,headers:{"Content-Type":"text/plain"}},415],
    [{corps:virement,headers:{"Content-Length":"16777217"}},413],
    [{corps:virement,brut:"{"},400]
  ]) {
    const rep=await paiements(env,options);
    assert.equal(rep.status,statut);
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
  }
  const doubles={...env,CLE_AUTOMATE:env.CLE_EDITION};
  assert.equal((await paiements(doubles)).status,401);
  assert.equal((await paiements(doubles,{corps:virement})).status,401);
  assert.equal((await paiements({...env,LECTURES:{limit:async()=>({success:false})}})).status,429);
  assert.deepEqual(await (await paiements(env)).json(),{paiements:[]});
});

test("sans marché cité, un paiement exige une campagne publique du même code et du même Noël",async t=>{
  const {env}=configPaiements(t);
  const direct={...paiement,code:"91114",annee:2025,marches:[]};
  const corse={...direct,code:"2B042",annee:2026,page:2};
  const valide={paiements:[direct,corse,paiement]};
  assert.equal((await paiements(env,{corps:valide})).status,204);

  const campagnes=new Set(), marches=[];
  for (const [id,{code,year}] of Object.entries(fiches)) {
    if (!/^(?:\d{5}|2[AB]\d{3})$/.test(code)) continue;
    if (/^(?:decp|boamp)-/.test(id)) marches.push({code,annee:year});
    else campagnes.add(code+"/"+year);
  }
  const marcheSeul=marches.find(m=>!campagnes.has(m.code+"/"+m.annee));
  assert.ok(marcheSeul);
  for (const champs of [marcheSeul,{annee:2004},{code:"00000"},{marches:null},{marches:undefined},
                        {marches:""},{marches:{}},{marches:["inconnu"]},{page:0},{source:paiement.source+"#page=1"}]) {
    const corps={paiements:[paiement,{...direct,...champs}]};
    assert.equal((await paiements(env,{corps})).status,400,JSON.stringify(champs));
  }
  const doublon={paiements:[direct,{...direct,payeur:"commune",marches:["decp-X"]}]};
  assert.equal((await paiements(env,{corps:doublon})).status,400);
  assert.deepEqual(await (await paiements(env)).json(),valide);
});

test("une décision de paiement par commune et année, montants en centimes et marchés en ordre ASCII strict",async t=>{
  const {env}=configPaiements(t);
  const quarante=Array.from({length:40},(_,i)=>"decp-"+String(i).padStart(245,"0"));
  const limites={paiements:[
    paiement,
    {...paiement,code:"2A123",annee:2099,centimes:999_999_999_999,page:9999,taxe:"HT",marches:quarante},
    {...paiement,code:"2B456",annee:2004,centimes:1,taxe:"TTC",payeur:"commune",marches:["decp-X"]},
    {...paiement,annee:2024},
  ]};
  assert.equal((await paiements(env,{corps:limites})).status,204);
  for (const corps of [null,[],{},paquet,{paiements:null},{paiements:[null]},{...virement,issue:1},
                       {paiements:[paiement,{...paiement,payeur:"commune",centimes:100}]}]) {
    assert.equal((await paiements(env,{corps})).status,400);
  }
  for (const champs of [
    {code:12345},{code:"1234"},{code:"2b123"},{code:"2C123"},{annee:2003},{annee:2100},{annee:"2025"},
    {centimes:0},{centimes:1.5},{centimes:1_000_000_000_000},{centimes:"12000"},
    {taxe:"ttc"},{taxe:undefined},{payeur:"CCAS"},{payeur:"autre"},{page:0},{page:10000},{page:2.5},
    {montant:100},{observations:"privé"},{marches:null},{marches:["boamp-"]},
    {marches:["decp-"+"x".repeat(246)]},{marches:["boamp-1","boamp-1"]},{marches:["decp-a","decp-A"]},
    {marches:["decp-2","decp-10"]},{marches:["boamp-1",...quarante]},{marches:["decp-1?note"]},
    {marches:["autre-A"]},{marches:[true]}
  ]) {
    const rep=await paiements(env,{corps:{paiements:[{...paiement,...champs}]}});
    assert.equal(rep.status,400,JSON.stringify(champs));
  }
  assert.deepEqual(await (await paiements(env)).json(),limites);
});

test("les pièces de paiement exigent une URL publique PDF sans paramètre, ancre ou coordonnées",async t=>{
  const {env}=configPaiements(t);
  const base="https://mairie.example.org/";
  for (const source of [
    null,2,base,avis,achat,bulletin,base+"compte.docx",base+"compte.pdf#page=1",base+"compte.pdf?",
    base+"compte.pdf?nom=x.pdf",base+"compte.pdf#x.pdf",base+"compte%3Fmessage.pdf",
    base+"compte%23page.pdf",base+"compte%2523page.pdf",base+"courriel%40example.org.pdf",
    base+"06-12-34-56-78.pdf",base+"github_pat_prive.pdf",base+"token/prive.pdf",
    base+"a%0db.pdf",base+"a%09b.pdf",base+"a%GG.pdf",base+"doc/../bilan.pdf",
    base+"a".repeat(2048)+".pdf","http://mairie.example.org/bilan.pdf",
    "https://nom:secret@mairie.example.org/bilan.pdf","https://127.0.0.1/bilan.pdf"
  ]) {
    const rep=await paiements(env,{corps:{paiements:[{...paiement,source}]}});
    assert.equal(rep.status,400);
  }
  assert.deepEqual(await (await paiements(env)).json(),{paiements:[]});
});

test("les 1 000 paiements sont remplacés ou effacés en bloc sans toucher aux autres tables",async t=>{
  const {env,local}=configPaiements(t);
  await envoi(env,{...example,observations:"Dossier confidentiel"});
  assert.equal((await relais(env,{corps:paquet})).status,204);
  const premiere=await paiements(env,{corps:virement});
  assert.equal(premiere.status,204);
  assert.equal(await premiere.text(),"");
  assert.equal((await paiements(env,{corps:virement})).status,204);
  const mille={paiements:Array.from({length:1000},(_,i)=>({...paiement,code:String(10000+i)}))};
  const trop={paiements:[...mille.paiements,paiement]};
  assert.equal((await paiements(env,{corps:trop})).status,400);
  local.exec("CREATE TRIGGER panne BEFORE INSERT ON instantane_paiements WHEN NEW.partie=1 BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await paiements(env,{corps:mille})).status,503);
  assert.deepEqual(await (await paiements(env)).json(),virement);
  local.exec("DROP TRIGGER panne");
  assert.equal((await paiements(env,{corps:mille})).status,204);
  assert.deepEqual(await (await paiements(env)).json(),mille);
  local.prepare("UPDATE instantane_paiements SET contenu=? WHERE partie=19")
    .run(JSON.stringify([{...paiement,issue:"confidentiel"}]));
  const corrompu=await paiements(env);
  assert.equal(corrompu.status,503);
  assert.doesNotMatch(await corrompu.text(),/confidentiel/);
  assert.equal((await paiements(env,{corps:{paiements:[]}})).status,204);
  assert.deepEqual(await (await paiements(env)).json(),{paiements:[]});
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM instantane_paiements").get().n,0);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,1);
  assert.deepEqual(await (await relais(env)).json(),paquet);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

// Une décision territoriale documente un exercice, jamais un paiement.
const territoire = {
  code:"06108",annee:2025,etat:"remise",organisme:"ccas",
  source:"https://mairie.example.org/bulletins/No%C3%ABl-2025.PdF",page:1
};
const communes = {territoires:[territoire]};
const territoires = (env,options) => relais(env,options,"/api/territoires");

test("les empreintes de fichier Mégalis ne sont pas confondues avec un numéro",()=>{
  const lien="https://data.megalis.bretagne.bzh/OpenData/123456789/Deliberation/2025/3/"+"a".repeat(54)+"0612345678.pdf";
  assert.equal(documentPublic(lien),true);
  assert.equal(documentPublic(lien.replace("megalis","exemple")),false);
  assert.equal(documentPublic(lien+"?token=test"),false);
});

test("le formulaire et la relecture acceptent une publication nouvelle sans transmettre le dépôt à GitHub",async t=>{
  const {env}=configEdition(t);
  const id="91114-2025-colis-de-noel-des-aines", avis="boamp-25-1234567";
  const campagne=[id,"91114","Brunoy",2025,"91"], marche=[avis,"91114","Brunoy",2025,"91"];
  const doc={version:1,lignes:[campagne,marche]};
  assert.throws(()=>lireIndex({version:1,lignes:[campagne,campagne]}));
  assert.throws(()=>lireIndex({version:1,lignes:[[id,"91115","Brunoy",2025,"91"]]}));
  assert.throws(()=>lireIndex({version:1,lignes:[[...marche,"donnée inutile"]]}));
  const acces=t.mock.method(globalThis,"fetch",async (url,opt)=>{
    assert.equal(url,URL_INDEX);
    assert.equal(opt.redirect,"manual");
    assert.equal(opt.credentials,"omit");
    assert.equal(opt.body,undefined);
    assert.equal(opt.headers,undefined);
    return Response.json(doc);
  });
  const r=await envoi(env,{...example,annee:2025,fiche:id,source:budget.source});
  assert.equal(r.status,201);
  const recu=await r.json();
  assert.equal((await approuver(env,recu.id,{...budget,annee:2025,fiche:id})).status,200);
  assert.equal((await envoi(env,{...example,annee:2024,fiche:avis})).status,400);
  assert.equal((await envoi(env,{...example,annee:2025,fiche:avis})).status,201);
  assert.equal(acces.mock.callCount(),1);
});

test("l’index de secours contourne uniquement une indisponibilité, jamais une redirection",async t=>{
  assert.equal(URL_INDEX,"https://colisnoelretraites.fr/donnees/references-collecte.json");
  const fiche="91114-2025-colis-de-noel-des-aines";
  const doc={version:1,lignes:[[fiche,"91114","Brunoy",2025,"91"]]};
  let incident;
  const acces=t.mock.method(globalThis,"fetch",async (url,opt)=>{
    assert.equal(opt.redirect,"manual");
    assert.equal(opt.credentials,"omit");
    assert.equal(opt.headers,undefined);
    assert.equal(opt.body,undefined);
    if(url===URL_INDEX) return incident();
    assert.equal(url,ancienIndex);
    return Response.json(doc);
  });
  const incidents=[
    ()=>{ throw Error("Propagation DNS"); },
    ()=>new Response(null,{status:404}),
    ()=>new Response("<html>OVHcloud · domaine réservé</html>",{headers:{"Content-Type":"text/html"}}),
    ()=>new Response("<html>Parking</html>",{headers:{"Content-Type":"application/json"}}),
    ()=>Response.json({parking:true,version:1,lignes:doc.lignes}),
    ()=>Response.redirect("https://tiers.example.org/autre.json"),
    ()=>Object.defineProperty(Response.json(doc),"url",{value:"https://tiers.example.org/autre.json"}),
    ()=>Object.defineProperty(Response.json(doc),"redirected",{value:true})
  ];
  for(const [numero,simuler] of incidents.entries()) {
    incident=simuler;
    const {chercherReference}=await import("./references.mjs?bascule="+numero);
    acces.mock.resetCalls();
    assert.equal((await chercherReference(fiche,true)).code,"91114");
    assert.equal((await chercherReference(fiche,true)).year,2025);
    assert.deepEqual(acces.mock.calls.map(c=>c.arguments[0]),[URL_INDEX,ancienIndex]);
    // Sans la variable de transition, ne jamais réutiliser le cache historique.
    await assert.rejects(chercherReference(fiche,false));
    assert.deepEqual(acces.mock.calls.map(c=>c.arguments[0]),[URL_INDEX,ancienIndex,URL_INDEX]);
    incident=()=>Response.json(doc);
    assert.equal((await chercherReference(fiche,false)).code,"91114");
    assert.equal(acces.mock.calls.at(-1).arguments[0],URL_INDEX);
  }
});

test("le formulaire et l’édition rebasculent vers l’index principal dès sa disponibilité",async t=>{
  const {env}=configEdition(t);
  env.ORIGINE_TRANSITOIRE=ancienSite;
  const {code,city,dept}=Object.values(fiches).find(c=>/^\d{5}$/.test(c.code) &&
    c.dept && !Object.hasOwn(fiches,c.code+"-2025-colis-de-noel-des-aines"));
  const fiche=code+"-2025-colis-de-noel-des-aines";
  const doc={version:1,lignes:[[fiche,code,city,2025,dept]]};
  const formulaire={...example,annee:2025,fiche,source:budget.source,code_insee:code,commune:city};
  const mesure={...budget,annee:2025,fiche,code};
  let heure=Date.now()+130000,pret=false;
  t.mock.method(Date,"now",()=>heure);
  const acces=t.mock.method(globalThis,"fetch",async url=>{
    if(url===URL_INDEX && !pret) return new Response("Parking OVH",{headers:{"Content-Type":"text/html"}});
    return Response.json(doc);
  });
  const depot=await envoi(env,formulaire,{headers:{Origin:ancienSite}});
  assert.equal(depot.status,201);
  const {id}=await depot.json();
  heure+=21000;
  assert.equal((await approuver(env,id,mesure)).status,200);
  assert.deepEqual(acces.mock.calls.map(c=>c.arguments[0]),[URL_INDEX,ancienIndex,URL_INDEX,ancienIndex]);
  pret=true;
  heure+=21000;
  assert.equal((await envoi(env,formulaire)).status,200);
  assert.equal(acces.mock.callCount(),5);
  assert.equal(acces.mock.calls.at(-1).arguments[0],URL_INDEX);
  delete env.ORIGINE_TRANSITOIRE;
  pret=false;
  heure+=121000;
  assert.equal((await approuver(env,id,mesure)).status,503);
  assert.equal(acces.mock.callCount(),6);
  assert.equal(acces.mock.calls.at(-1).arguments[0],URL_INDEX);
});

test("les rectifications ne transfèrent que la correction documentée de la version visée",async t=>{
  const {env,local}=configPaiements(t);
  local.exec(readFileSync(new URL("migrations/0010_rectifications.sql",import.meta.url),"utf8"));
  const appel=options=>relais(env,options,"/api/rectifications");
  const d={fiche:"12345-2025-colis",code:"12345",annee:2025,empreinte:"a".repeat(64),centimes:2000,
    taxe:"TTC",source:"https://mairie.exemple.fr/bilan.pdf",page:1};
  const corps={rectifications:[d]};
  assert.equal((await appel({corps,cle:env.CLE_EDITION})).status,403);
  assert.equal((await appel({cle:env.CLE_AUTOMATE})).status,403);
  assert.equal((await appel({corps})).status,204);
  for(const erreur of [{page:151},{fiche:"../fiche"},{annee:2024},{code:"12346"},{empreinte:"a"},
      {source:d.source+"?nom=ref"},{montant:100},{centimes:5.2},{texte:"renseignement"}]){
    assert.equal((await appel({corps:{rectifications:[{...d,...erreur}]}})).status,400);
  }
  assert.equal((await appel({corps:{rectifications:[d,d]}})).status,400);
  assert.deepEqual(await (await appel()).json(),corps);
});

test("le relais territorial refuse les navigateurs, les paramètres, les accès croisés et les envois trop longs",async t=>{
  const {env,local}=configPaiements(t);
  for (const cle of [env.CLE_EDITION,env.CLE_AUTOMATE]) {
    const rep=await territoires(env,{method:"HEAD",cle});
    assert.equal(rep.status,204);
    assert.equal(await rep.text(),"");
    assert.match(rep.headers.get("Cache-Control"),/private, no-store/);
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
  }
  for (const [options,statut] of [
    [{cle:""},401],[{headers:admin(local)},401],[{cle:env.CLE_AUTOMATE},403],
    [{cle:env.CLE_EDITION,corps:communes},403],[{method:"DELETE"},405],
    [{headers:{Origin:origin},method:"OPTIONS"},403],[{headers:{"Sec-Fetch-Site":"none"}},403],
    [{params:"?page=2"},400],[{params:"?id=1",corps:communes},400],
    [{corps:communes,headers:{"Content-Type":"text/plain"}},415],
    [{corps:communes,headers:{"Content-Length":"8388609"}},413],
    [{corps:communes,brut:"{"},400]
  ]) {
    const rep=await territoires(env,options);
    assert.equal(rep.status,statut);
    assert.equal(rep.headers.has("Access-Control-Allow-Origin"),false);
  }
  const doubles={...env,CLE_AUTOMATE:env.CLE_EDITION};
  assert.equal((await territoires(doubles)).status,401);
  assert.equal((await territoires(doubles,{corps:communes})).status,401);
  assert.equal((await territoires({...env,LECTURES:{limit:async()=>({success:false})}})).status,429);
  assert.deepEqual(await (await territoires(env)).json(),{territoires:[]});
});

test("les territoires distinguent la page d'un PDF et l'article public, sans texte ou montant",async t=>{
  const {env}=configPaiements(t);
  const article={...territoire,code:"2B042",etat:"annonce",organisme:"commune",annee:2004,
                 source:"https://mairie.example.org/actualites/colis-de-noel",page:0};
  const valides={territoires:[territoire,article,{...territoire,annee:2099,organisme:"autre",etat:"partielle",page:9999},
    {...article,code:"12345",annee:2025,etat:"indice",source:"https://journal.example.org/ville/decembre-2025"},
    {...article,code:"12346",source:"https://panneaux.example.org/ville/1234-village?panneau=56789"},
    {...article,code:"12347",source:"https://mairie.example.org/spip.php?article123"},
    {...article,code:"12348",source:"https://mairie.example.org/index.php?option=com_content&view=article&id=12%3Acolis"},
    {...article,code:"12349",source:"https://mairie.example.org/?uid=12&cHash="+"a1".repeat(16)+"&file=files/colis.pdf"},
    {...article,code:"12350",source:"https://web.archive.org/web/20260114093000/https://mairie.example.org/spip.php?article123"},
    {...territoire,code:"12351",source:"https://web.archive.org/web/20260114093000if_/https://mairie.example.org/bulletin.pdf"}]};
  const rep=await territoires(env,{corps:valides});
  assert.equal(rep.status,204);
  assert.equal(await rep.text(),"");
  for (const corps of [null,[],{},paquet,virement,{territoires:null},{territoires:[null]},{...communes,issue:1},
                       {territoires:[territoire,{...territoire,organisme:"commune",etat:"annonce"}]}]) {
    assert.equal((await territoires(env,{corps})).status,400);
  }
  for (const champs of [
    {code:6108},{code:"6108"},{code:"2b001"},{code:"0A123"},{annee:2003},{annee:2100},{annee:"2025"},
    {etat:"verse"},{etat:null},{organisme:"CCAS"},{organisme:"autres"},{organisme:undefined},
    {page:0},{page:1.5},{page:"1"},{page:10000},{page:undefined},{source:article.source},
    {centimes:123},{observations:"privé"},{fiche:"inconnue"},{paiements:[]},{id:"visiteur"},
    ...[null,1,"",territoire.source+"#page=1",article.source+"?",article.source+"?doc=../b",
      article.source+"?doc=1&",article.source+"?token=1",article.source+"?utm_source=lettre",article.source+"?doc=a%40b",
      article.source+"?tel=0612345678",article.source+"?mail=a@exemple.org",article.source+"?cle="+"a1".repeat(16),
      article.source+".pdf?doc=1",article.source+"?doc=1#page",
      article.source+"#",article.source+"%3Fid=1",article.source+"%23page",article.source+"%40exemple.org",
      article.source+"/06-12-34-56-78",article.source+"/github_pat_prive",article.source+"/token/secret",
      article.source+"%0D",article.source+"a".repeat(2048),"http://mairie.example.org/bilan",
      "https://nom:secret@mairie.example.org/","https://127.0.0.1/","https://mairie.example.org/a/../b"]
      .map(source=>({source,page:0})),
  ]) {
    assert.equal((await territoires(env,{corps:{territoires:[{...territoire,...champs}]}})).status,400);
  }
  assert.deepEqual(await (await territoires(env)).json(),valides);
});

test("1 000 décisions territoriales sont remplacées ou retirées en bloc sans toucher aux autres tables",async t=>{
  const {env,local}=configPaiements(t);
  await envoi(env,{...example,observations:"Dossier confidentiel"});
  assert.equal((await paiements(env,{corps:virement})).status,204);
  assert.equal((await relais(env,{corps:paquet})).status,204);
  assert.equal((await territoires(env,{corps:communes})).status,204);
  const mille={territoires:Array.from({length:1000},(_,i)=>({...territoire,code:String(10000+i)}))};
  assert.equal((await territoires(env,{corps:{territoires:[...mille.territoires,territoire]}})).status,400);
  local.exec("CREATE TRIGGER panne BEFORE INSERT ON instantane_territoires WHEN NEW.partie=1 BEGIN SELECT RAISE(ABORT,'incident'); END;");
  assert.equal((await territoires(env,{corps:mille})).status,503);
  assert.deepEqual(await (await territoires(env)).json(),communes);
  local.exec("DROP TRIGGER panne");
  assert.equal((await territoires(env,{corps:mille})).status,204);
  assert.deepEqual(await (await territoires(env)).json(),mille);
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM instantane_territoires").get().n,10);
  assert.equal((await territoires(env,{corps:{territoires:[]}})).status,204);
  assert.deepEqual(await (await territoires(env)).json(),{territoires:[]});
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM propositions").get().n,1);
  assert.deepEqual(await (await relais(env)).json(),paquet);
  assert.deepEqual(await (await paiements(env)).json(),virement);
  assert.deepEqual(await (await edition(env)).json(),{editions:[]});
});

test("une campagne nouvelle peut rattacher un paiement sans marché au même code et exercice uniquement",async t=>{
  const {env,local}=configPaiements(t);
  // Un exercice futur de test reste absent de l'index déployé.
  const nouvelle={...territoire,annee:2098};
  const direct={...paiement,code:nouvelle.code,annee:nouvelle.annee,marches:[]};
  const corps={paiements:[direct,paiement]};
  assert.equal((await paiements(env,{corps})).status,400);
  assert.equal((await territoires(env,{corps:{territoires:[nouvelle]}})).status,204);
  assert.deepEqual(await (await paiements(env)).json(),{paiements:[]});
  assert.equal((await paiements(env,{corps})).status,204);
  for (const champs of [
    {code:"06109"},{annee:2097},{marches:null},{marches:undefined},{marches:["inconnu"]},
    {centimes:0},{page:0},{source:"https://mairie.example.org/article"},{payeur:"autre"}
  ]) {
    const rep=await paiements(env,{corps:{paiements:[{...direct,...champs}]}});
    assert.equal(rep.status,400);
  }
  assert.deepEqual(await (await paiements(env)).json(),corps);

  // Un instantané territorial altéré ne livre ni son contenu ni les paiements qui en dépendent.
  local.prepare("UPDATE instantane_territoires SET contenu=?").run(JSON.stringify([{...nouvelle,note:"confidentiel"}]));
  for (const rep of [await territoires(env),await paiements(env),await paiements(env,{corps})]) {
    assert.equal(rep.status,503);
    assert.doesNotMatch(await rep.text(),/confidentiel/);
  }
  assert.equal((await territoires(env,{corps:{territoires:[]}})).status,204);
  assert.equal((await paiements(env,{corps})).status,400);
  assert.equal((await paiements(env)).status,503);
  // Le retrait n'efface aucun paiement. Un nouvel envoi rétablit une liste cohérente.
  assert.equal(local.prepare("SELECT COUNT(*) AS n FROM instantane_paiements").get().n,1);
  const classique={paiements:[{...direct,code:"91114",annee:2025},paiement]};
  assert.equal((await paiements(env,{corps:classique})).status,204);
  assert.deepEqual(await (await paiements(env)).json(),classique);
});
