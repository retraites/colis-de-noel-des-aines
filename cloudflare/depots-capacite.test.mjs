import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync,readFileSync } from "node:fs";
import { diagnostiquerRefus,plafonds,recevoir } from "./depots.mjs";

const minute = 60_000, heure = 60*minute;
const piece = (i,hote="mairie.example.org")=>({
  code:String(10000+i), commune:"Commune "+i, annee:2025, organisme:"CCAS",
  source:"https://"+hote+"/acte-"+i+".pdf", observations:"",
});
const mission = "m"+"1".repeat(16), bail = "a".repeat(64);
const agent = ()=>({id:crypto.randomUUID(),bail});

function contexte(t) {
  let date = Date.UTC(2026,11,17,12);
  t.mock.method(Date,"now",()=>date);
  const local = new DatabaseSync(":memory:");
  t.after(()=>local.close());
  const base = new URL("migrations/",import.meta.url);
  for (const nom of readdirSync(base).filter(n=>n.endsWith(".sql")).sort())
    local.exec(readFileSync(new URL(nom,base),"utf8"));
  const db = {
    prepare(sql) {
      const stmt = local.prepare(sql);
      return {bind:(...args)=>()=>({results:stmt.all(...args)})};
    },
    batch(requetes) {
      local.exec("BEGIN");
      try {
        const resultats = requetes.map(req=>req());
        local.exec("COMMIT");
        return resultats;
      } catch (e) { local.exec("ROLLBACK"); throw e; }
    }
  };
  const compter = table=>local.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
  const ajout = local.prepare("INSERT INTO propositions "+
    "(id,empreinte,code,commune,annee,organisme,source,observations,cree,hote_document) "+
    "VALUES (?,?,?,'Commune',2025,'CCAS',?,'',?,?)");
  const file = local.prepare("INSERT INTO file_automate(proposition,cree) VALUES(?,?)");
  function remplir(n,age,hote) {
    for (let i=0;i<n;i++) {
      const id = crypto.randomUUID();
      ajout.run(id,id,"90000","https://autre.example.org/"+id,date-age,hote || "autre.example.org");
      file.run(id,date-age);
    }
  }
  return {db,local,compter,remplir,avancer:ms=>{date+=ms;}};
}

test("50 communes, deux hébergeurs et une seule inscription par preuve",async t=>{
  const {db,compter} = contexte(t);
  for (let i=0;i<50;i++) {
    const p = piece(i,i%2 ? "bulletins.example.org" : "actes.example.org");
    const recu = await recevoir(db,p,"",true,agent());
    assert.equal(recu.deja_recue,false);
    assert.equal((await recevoir(db,p,"",true,agent())).deja_recue,true);
  }
  assert.equal(compter("propositions"),50);
  assert.equal(compter("file_automate"),50);
});

for (const [nom,max,age,secondes,motif,hote] of [
  ["dix minutes",60,7*minute+800,180,"capacite"],
  ["heure",150,43*minute+1,1020,"capacite"],
  ["hébergeur sans www",48,35*minute+1,1500,"source","mairie.example.org"],
  ["file sur douze heures",360,11*heure+1,3600,"capacite"],
]) test(nom+" · dernière place atomique, délai arrondi et réserve pour le formulaire",async t=>{
  const {db,remplir,avancer,compter} = contexte(t);
  remplir(max-1,age,hote);
  const essais = [piece(1,"www.mairie.example.org"),piece(2,"www.mairie.example.org")];
  const resultats = await Promise.all(essais.map(p=>recevoir(db,p,"",true,agent())));
  assert.equal(resultats.filter(Boolean).length,1);
  const p = essais[resultats.indexOf(null)];
  assert.deepEqual(await diagnostiquerRefus(db,p,"",null),{motif,delai_secondes:secondes});
  assert.equal(compter("file_automate"),max);
  assert.ok(await recevoir(db,piece(3),"",true));
  avancer(secondes*1000);
  assert.ok(await recevoir(db,p,"",true,agent()));
});

test("le dernier seuil à se libérer prime, même avec des envois web supplémentaires",async t=>{
  const {db,remplir,avancer} = contexte(t);
  remplir(3,59*minute,"mairie.example.org");
  remplir(48,41*minute+1,"mairie.example.org");
  remplir(60,minute);
  assert.equal(await recevoir(db,piece(1),"",true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,piece(1),"",null),{motif:"source",delai_secondes:1140});
  avancer(18*minute);
  assert.equal(await recevoir(db,piece(1),"",true,agent()),null);
  avancer(minute);
  assert.ok(await recevoir(db,piece(1),"",true,agent()));
});

test("un refus conserve la réservation et un réessai valide la consomme une seule fois",async t=>{
  const {db,local,remplir,avancer,compter} = contexte(t);
  local.prepare("INSERT INTO reservations VALUES(?,?,?)").run(mission,bail,Date.now()+2*heure);
  remplir(60,0);
  const p = piece(1);
  assert.equal(await recevoir(db,p,mission,true,agent()),null);
  assert.equal(compter("reservations"),1);
  assert.equal(compter("missions_proposees"),0);
  assert.deepEqual(await diagnostiquerRefus(db,p,mission,bail),{motif:"capacite",delai_secondes:600});
  avancer(10*minute);
  assert.deepEqual(await diagnostiquerRefus(db,p,mission,bail),{motif:"indisponible",delai_secondes:60});
  assert.ok(await recevoir(db,p,mission,true,agent()));
  assert.equal(compter("reservations"),0);
  assert.equal(compter("missions_proposees"),1);
  assert.equal(await recevoir(db,piece(2),mission,true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,piece(2),mission,bail),{motif:"reservation",delai_secondes:0});
});

test("les limites de précision, de document et de campagne ont le même motif privé",async t=>{
  const {db,avancer} = contexte(t);
  const p = piece(1);
  for (const observations of ["Note 1","Note 2"])
    assert.ok(await recevoir(db,{...p,observations},"",true,agent()));
  const autre = {...p,observations:"Note 3"};
  assert.equal(await recevoir(db,autre,"",true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,autre,"",null),{motif:"piece",delai_secondes:86400});
  for (let page=1;page<=4;page++)
    assert.ok(await recevoir(db,{...p,source:p.source+"#page="+page},"",true,agent()));
  const nouvelle = {...p,source:p.source+"#page=5"};
  assert.equal(await recevoir(db,nouvelle,"",true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,nouvelle,"",null),{motif:"piece",delai_secondes:3600});
  for (let i=2;i<=3;i++)
    assert.ok(await recevoir(db,{...p,source:piece(i).source},"",true,agent()));
  const suite = {...p,source:piece(4).source};
  assert.equal(await recevoir(db,suite,"",true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,suite,"",null),{motif:"piece",delai_secondes:3600});
  avancer(24*heure);
  assert.ok(await recevoir(db,autre,"",true,agent()));
});

test("l'arrêt prolongé du traitement borne les deux canaux jusqu'à un accusé",async t=>{
  const {db,local,remplir,compter} = contexte(t);
  remplir(plafonds.mcp.fileTotale,24*heure);
  assert.equal(await recevoir(db,piece(1),"",true,agent()),null);
  assert.deepEqual(await diagnostiquerRefus(db,piece(1),"",null),{motif:"capacite",delai_secondes:3600});
  assert.ok(await recevoir(db,piece(2),"",true));
  remplir(plafonds.fileTotale-plafonds.mcp.fileTotale-1,48*heure);
  assert.equal(await recevoir(db,piece(3),"",true),null);
  assert.equal((await recevoir(db,piece(2),"",true)).deja_recue,true);
  assert.equal(compter("file_automate"),plafonds.fileTotale);
  local.prepare("UPDATE file_automate SET issue=10,prise_en_charge=? WHERE cree<?").run(Date.now(),Date.now());
  assert.ok(await recevoir(db,piece(1),"",true,agent()));
});
