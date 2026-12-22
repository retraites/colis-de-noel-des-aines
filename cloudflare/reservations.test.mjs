import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { reservations } from "./reservations.mjs";
import missions from "./.gen/missions.json" with { type: "json" };
import { rechercher } from "../scripts/missions.mjs";

const [id, autre] = missions;
const reserver = { id, action:"reserver" };
const cleAleatoire = () => randomBytes(32).toString("hex");
const inconnu = () => "m" + randomBytes(8).toString("hex");
function contexte(t,enLigne=[]) {
  const local = new DatabaseSync(":memory:");
  t.after(() => local.close());
  for (const nom of ["0001_propositions","0002_relecture","0003_reservations","0004_missions_proposees"]) {
    local.exec(readFileSync(new URL("migrations/" + nom + ".sql",import.meta.url),"utf8"));
  }
  const DB = {
    prepare(sql) {
      const stmt = local.prepare(sql);
      return {bind:(...args)=>()=>({results:stmt.all(...args)})};
    },
    batch(stmts) {
      local.exec("BEGIN");
      try {
        const results=stmts.map(stmt=>stmt());
        local.exec("COMMIT");
        return results;
      } catch (e) {
        local.exec("ROLLBACK");
        throw e;
      }
    },
  };
  // L’édition en ligne est simulée. Aucun test n’interroge le site.
  const edition=t.mock.fn(async()=>enLigne.map(id=>({id})));
  function proposer(mission) {
    const preuve=randomBytes(16).toString("hex");
    local.prepare("INSERT INTO propositions(id,empreinte,commune,annee,organisme,source,observations,cree) " +
      "VALUES(?,?,'Brunoy',2025,'','','',0)").run(preuve,preuve);
    local.prepare("INSERT INTO missions_proposees VALUES(?,?)").run(preuve,mission);
  }
  async function req(body, status=200, query="") {
    const reponse=await reservations(new Request("https://collectif.example.org/api/missions"+query,{
      method:body?"POST":"GET",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
    }),{DB},false,edition);
    const result=await reponse.json();
    assert.equal(reponse.headers.get("Cache-Control"),"no-store");
    if (status) assert.equal(reponse.status,status,JSON.stringify(result));
    if (reponse.status>=400) assert.deepEqual(Object.keys(result),["message"]);
    return status ? result : reponse.status;
  }
  return {local,req,edition,proposer};
}

test("les missions correspondent exactement à la file documentaire publique",async t=>{
  const {req}=contexte(t);
  assert.deepEqual(missions,rechercher({}).missions.map(x=>x.id));
  await req({...reserver,id:inconnu()},400);
  await req({...reserver,action:"affecter"},400);
  await req({...reserver,cle:cleAleatoire()},400);
  await req({...reserver,email:"contact@example.org"},400);
  await req({id,action:"liberer"},400);
  await req(undefined,400,"?cle=interdit");
  assert.deepEqual(await req(),{reservations:[],proposees:[]});
});

test("une mission reste réservée deux heures sans exposer la clé ni son empreinte",async t=>{
  const {local,req}=contexte(t);
  const debut=Date.now();
  const bail=await req(reserver);
  const fin=Date.now();
  assert.equal(bail.id,id);
  assert.match(bail.cle,/^[0-9a-f]{64}$/);
  assert.ok(bail.expiration>=debut+7200000 && bail.expiration<=fin+7200000);
  const ligne=local.prepare("SELECT * FROM reservations").get();
  assert.deepEqual(Object.keys(ligne).sort(),["empreinte","expiration","id"]);
  assert.equal(ligne.empreinte,createHash("sha256").update(bail.cle).digest("hex"));
  assert.deepEqual((await req()).reservations,[{id,expiration:bail.expiration}]);
  await req(reserver,409);
  await req({id,action:"liberer",cle:cleAleatoire()},409);
  assert.equal((await req()).reservations.length,1);
  assert.deepEqual(await req({id,action:"liberer",cle:bail.cle}),{id,liberee:true});
  await req({id,action:"liberer",cle:bail.cle},409);
  assert.equal((await req()).reservations.length,0);
});

test("expiration, changement de clé et retrait des missions devenues obsolètes",async t=>{
  const {local,req}=contexte(t);
  const bail=await req(reserver);
  local.prepare("UPDATE reservations SET expiration=? WHERE id=?").run(Date.now(),id);
  local.prepare("INSERT INTO reservations VALUES(?,?,?)").run(inconnu(),cleAleatoire(),Date.now()+10000);
  assert.deepEqual((await req()).reservations,[]);
  await req({id,action:"liberer",cle:bail.cle},409);
  const nouveau=await req(reserver);
  assert.notEqual(nouveau.cle,bail.cle);
  await req({id,action:"liberer",cle:bail.cle},409);
  await req({id,action:"liberer",cle:nouveau.cle});
});

test("une mission ajoutée depuis le dernier déploiement se réserve et apparaît occupée",async t=>{
  const recente=inconnu(),proposee=inconnu();
  const {req,proposer}=contexte(t,[recente,proposee]);
  proposer(proposee);
  assert.deepEqual((await req()).proposees,[proposee]);
  const bail=await req({...reserver,id:recente});
  assert.deepEqual((await req()).reservations,[{id:recente,expiration:bail.expiration}]);
  await req({...reserver,id:recente},409);
  await req({...reserver,id:proposee},409);
  await req({id:recente,action:"liberer",cle:bail.cle});
  assert.deepEqual((await req()).reservations,[]);
});

test("une mission absente de l’édition en ligne reste masquée, son détenteur peut la libérer",async t=>{
  const {local,req,proposer}=contexte(t);
  const retiree=inconnu(),cle=cleAleatoire();
  proposer(inconnu());
  local.prepare("INSERT INTO reservations VALUES(?,?,?)")
    .run(retiree,createHash("sha256").update(cle).digest("hex"),Date.now()+10000);
  assert.deepEqual(await req(),{reservations:[],proposees:[]});
  await req({...reserver,id:inconnu()},400);
  assert.equal(local.prepare("SELECT count(*) n FROM reservations").get().n,1);
  await req({id:retiree,action:"liberer",cle:cleAleatoire()},409);
  await req({id:retiree,action:"liberer",cle});
});

test("une édition illisible ne bloque pas les missions déjà connues",async t=>{
  const {local,req,edition,proposer}=contexte(t);
  edition.mock.mockImplementation(async()=>{ throw Error("Site indisponible"); });
  proposer(inconnu());
  proposer(autre);
  assert.deepEqual((await req()).proposees,[autre]);
  await req({...reserver,id:inconnu()},503);
  assert.equal(local.prepare("SELECT count(*) n FROM reservations").get().n,0);
  assert.equal(edition.mock.callCount(),2);
  await req(reserver);
  assert.equal(edition.mock.callCount(),2);
});

test("deux demandes concurrentes ne bloquent qu’une seule fois une mission",async t=>{
  const {req}=contexte(t);
  const statuts=await Promise.all([req(reserver,0),req(reserver,0)]);
  assert.deepEqual(statuts.sort(),[200,409]);
  const b=await req({...reserver,id:autre});
  await req({id,action:"liberer",cle:b.cle},409);
  assert.equal((await req()).reservations.length,2);
});
