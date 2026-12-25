import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { relecture } from "./relecture.mjs";
import fiches from "./.gen/fiches.json" with { type: "json" };

const fiche = Object.keys(fiches).find(i => fiches[i].code === "91114" && fiches[i].year === 2024);
const autre = Object.keys(fiches).find(i => fiches[i].code !== "91114" && fiches[i].year === 2024);
const anPasse = Object.keys(fiches).find(i => fiches[i].code === "91114" && fiches[i].year !== 2024);
const motif = "Le bilan communal donne le coût annuel page 9.";
const retenir = {id:"a",decision:"retenir",motif,assiste:false};
const ecarter = {...retenir, decision:"ecarter",assiste:true};
const archiver = {id:"a",decision:"integrer",fiche};
const rouvrir = {id:"a",decision:"rouvrir",motif:"Le bilan a été corrigé depuis."};

function contexte(t) {
  // Aucun compte réel, aucune base sur disque, aucune requête réseau.
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  function migration(nom) {
    db.exec(readFileSync(new URL("migrations/" + nom,import.meta.url),"utf8"));
  }
  migration("0001_propositions.sql");
  const ajouter = (id,etat="a_verifier",commune="Brunoy (91)",code="91114") => {
    db.prepare("INSERT INTO propositions (id,empreinte,code,commune,annee,organisme,source,observations,etat,cree) " +
      "VALUES(?,?,?,?,2024,'CCAS','https://commune.example.org/bilan','Bilan de Noël des aînés',?,1234)")
      .run(id,id,code,commune,etat);
  };
  ajouter("a");
  ajouter("ancien","retenue");
  ajouter("archive","integree");
  migration("0002_relecture.sql");
  const jetons = {};
  for (const id of ["admin","un","deux","trois","quatre","inactif"]) {
    const cle = randomBytes(32).toString("hex");
    const hash = createHash("sha256").update(cle).digest("hex");
    db.prepare("INSERT INTO relecteurs (id,empreinte,role,actif,cree) VALUES(?,?,?,?,1234)")
      .run(id,hash,id==="admin" ? "admin" : "relecteur",Number(id!=="inactif"));
    jetons[id] = cle;
  }
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {bind:(...args)=>()=>({results:stmt.all(...args)})};
    },
    batch(stmts) {
      db.exec("BEGIN");
      try {
        const results=stmts.map(stmt=>stmt());
        db.exec("COMMIT");
        return results;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  async function req(id, objet, status=200) {
    const get = typeof objet==="string";
    const path = "/api/relecture" + (get && objet ? "?" + objet : "");
    const headers = {"Content-Type":"application/json"};
    if (id) headers.Authorization = "Bearer " + (jetons[id] || id);
    const reponse = await relecture(new Request("https://collectif.example.org" + path, {
      method:get ? "GET" : "POST", headers, body:get?undefined:JSON.stringify(objet)
    }),{DB});
    const resultat = await reponse.json();
    if (status) assert.equal(reponse.status,status,JSON.stringify(resultat));
    assert.equal(reponse.headers.get("Cache-Control"),"no-store");
    return status ? resultat : reponse.status;
  }
  const journal = () => db.prepare("SELECT * FROM journal_relecture ORDER BY rowid").all();
  return { req,db,ajouter,journal };
}

test("les comptes sont identifiés par la seule empreinte d’une clé active",async t=>{
  const {req,db,journal} = contexte(t);
  await req(null,"",401);
  await req("inactif","",401);
  await req("inactif",retenir,401);
  await req(randomBytes(32).toString("hex"),retenir,401);
  await req("un","token=interdit",400);
  await req("un","vue=file&vue=attente",400);
  const a = await req("un","");
  assert.deepEqual(a.moi,{id:"un",role:"relecteur"});
  assert.equal(a.dossiers[0].monVote,null);
  assert.doesNotMatch(JSON.stringify(a), /empreinte|journal|[a-f0-9]{64}/);
  db.exec("UPDATE relecteurs SET actif=0 WHERE id='un'");
  await req("un",retenir,401);
  assert.equal(journal().length,0);
});

test("une personne ne peut voter qu’une fois et les avis sont masqués avant le vote",async t=>{
  const {req,journal}=contexte(t);
  assert.equal((await req("un",retenir)).statut,"a_verifier");
  await req("un",ecarter,409);
  const propre = (await req("un","vue=attente")).dossiers[0];
  assert.equal(propre.monVote,"retenir");
  assert.equal(propre.avis[0].motif,motif);
  assert.equal(propre.avis[0].assiste,false);
  for (const id of ["deux","admin"]) {
    const dossier=(await req(id,"vue=file")).dossiers[0];
    assert.equal(dossier.nbVotes,1);
    assert.ok(!("avis" in dossier));
    assert.equal(dossier.monVote,null);
    assert.doesNotMatch(JSON.stringify(dossier),/retenir|page 9/);
  }
  assert.equal((await req("deux",retenir)).statut,"retenue");
  await req("trois",ecarter,409);
  assert.equal(journal().length,2);
  assert.equal((await req("un","")).compteurs.attente,0);
  assert.equal((await req("admin","vue=accords")).dossiers.find(d=>d.id==="a").avis.length,2);
});

test("désaccord soumis à une troisième personne, majorité puis clôture",async t=>{
  const {req,journal}=contexte(t);
  await req("un",retenir);
  assert.equal((await req("deux",ecarter)).statut,"desaccord");
  const avis=(await req("un","vue=attente")).dossiers[0].avis;
  assert.equal(avis.length,2);
  assert.equal(avis.find(v=>v.relecteur==="deux").assiste,true);
  const file=await req("trois","vue=desaccords");
  assert.equal(file.compteurs.desaccords,1);
  assert.equal(file.compteurs.file,1);
  assert.equal(file.dossiers[0].avis,undefined);
  await req("un",retenir,409);
  await req("admin",archiver,409);
  assert.equal((await req("trois",ecarter)).statut,"classee");
  assert.equal((await req("trois","vue=classees")).dossiers[0].nbVotes,3);
  assert.equal(journal().length,3);
  await req("quatre",retenir,409);
});

test("seule l’administration peut rattacher une proposition approuvée à une fiche concordante",async t=>{
  const {req,journal}=contexte(t);
  assert.ok(fiche && autre && anPasse);
  await req("un",archiver,403);
  await req("un",rouvrir,403);
  await req("admin",archiver,409);
  await req("admin",retenir);
  await req("admin",archiver,409);
  await req("deux",retenir);
  await req("un",archiver,403);
  await req("admin",{...archiver,fiche:"inconnue"},400);
  await req("admin",{...archiver,fiche:autre},409);
  await req("admin",{...archiver,fiche:anPasse},409);
  assert.equal((await req("admin",archiver)).statut,"integree");
  const cible = (await req("admin","vue=integrees")).dossiers.find(d=>d.id==="a");
  assert.equal(cible.fiche,fiche);
  assert.equal(cible.avis.length,2);
  assert.equal(journal().length,3);
  assert.equal(journal()[2].avant,"retenue");
  await req("admin",rouvrir,409);
  await req("admin",archiver,409);
});

test("l’ancien état ne fabrique pas d’avis et la réouverture préserve les tours antérieurs",async t=>{
  const {req,journal}=contexte(t);
  const ancien=(await req("admin","vue=accords")).dossiers[0];
  assert.equal(ancien.id,"ancien");
  assert.equal(ancien.nbVotes,0);
  await req("admin",{...archiver,id:"ancien"},409);
  await req("admin",{...rouvrir,id:"archive"},409);
  await req("admin",{...rouvrir,id:"ancien"});
  await req("un",ecarter);
  await req("deux",ecarter);
  assert.equal((await req("admin",{...rouvrir,tour:1})).tour,2);
  await req("admin",rouvrir,409);
  await req("trois",{...retenir,tour:1},409);
  const dossier=(await req("un","")).dossiers.find(d=>d.id==="a");
  assert.equal(dossier.statut,"a_verifier");
  assert.equal(dossier.monVote,null);
  assert.equal(dossier.nbVotes,0);
  await req("un",{...retenir,tour:2});
  const avis=(await req("un","vue=attente")).dossiers[0].avis;
  assert.equal(avis.length,1);
  assert.deepEqual(journal().filter(v=>v.proposition==="a").map(v=>v.tour),[1,1,1,2]);
});

test("la recherche porte sur la commune et le code INSEE avec pagination stable",async t=>{
  const {req,ajouter}=contexte(t);
  ajouter("b");
  ajouter("c","a_verifier","Paris","75056");
  const suite=await req("un","vue=file&commune=brunoy&page=2&limite=1");
  assert.equal(suite.pages,2);
  assert.equal(suite.total,2);
  assert.equal(suite.dossiers[0].id,"b");
  const seule=await req("un","commune=75056");
  assert.equal(seule.total,1);
  assert.equal(seule.compteurs.accords,0);
  assert.equal((await req("un","commune=%25")).total,0);
  await req("un","limite=51",400);
  await req("un","page=-1",400);
  await req("un","vue=constructor",400);
  await req("un",{...retenir,assiste:"oui"},400);
  await req("un",{...retenir,motif:"inutile"},400);
  await req("un",{...retenir,motif:"Contact mail@exemple.fr"},400);
  await req("un",{...retenir,role:"admin"},400);
  await req("un",{...retenir,id:"absente"},404);
});

test("un motif peut citer un autre dépôt, mais pas un téléphone",async t=>{
  const {req,journal}=contexte(t);
  const cite={...retenir,motif:"Complète le dépôt 1fd0e7c6-f2a8-4447-a8aa-ab0639981234, page 9."};
  await req("un",{...cite,motif:cite.motif+" Contact au 06 39 98 12 34."},400);
  await req("un",cite);
  assert.deepEqual(journal().map(v=>v.motif),[cite.motif]);
});

test("conflits atomiques pour un double vote et pour deux arbitres simultanés",async t=>{
  const {req,journal}=contexte(t);
  const meme=await Promise.all([req("un",retenir,0),req("un",retenir,0)]);
  assert.deepEqual(meme.sort(),[200,409]);
  await req("deux",ecarter);
  const arbitrage=await Promise.all([req("trois",retenir,0),req("quatre",ecarter,0)]);
  assert.deepEqual(arbitrage.sort(),[200,409]);
  assert.equal(journal().length,3);
  assert.ok(["retenue","classee"].includes(
    (await req("un","vue=accords")).dossiers.find(d=>d.id==="a")?.statut ||
    (await req("un","vue=classees")).dossiers.find(d=>d.id==="a")?.statut
  ));
});

test("un échec après l’enregistrement de l’avis annule tout le lot",async t=>{
  const {db,req,journal} = contexte(t);
  db.exec("CREATE TRIGGER panne BEFORE UPDATE ON propositions BEGIN SELECT RAISE(ABORT,'erreur interne'); END;");
  assert.doesNotMatch((await req("un",retenir,503)).message,/erreur interne/);
  assert.equal(journal().length,0);
  db.exec("DROP TRIGGER panne");
  await req("un",retenir);
  assert.equal(journal().length,1);
});
