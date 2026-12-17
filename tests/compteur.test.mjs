import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash,randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {servir, nettoyer, jourParis, seuil} from "../cloudflare/compteur/service.mjs";
import {compterEntree} from "../portable/frequentation.mjs";

const origine = "https://colisnoelretraites.fr";
const hote = "https://colis-visites.collectif-colis-aines.workers.dev";
const lire = nom=>readFileSync(new URL("../cloudflare/compteur/"+nom,import.meta.url),"utf8");
const doc=lire("tableau.html");
const instant=Date.parse("2026-12-17T23:01:00Z");
function contexte(t) {
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(lire("schema.sql"));
  const cle=randomBytes(32).toString("hex");
  const succes={limit:async({key})=>({success:["total","tableau"].includes(key)})};
  const env={ENTREES:succes,OUVERTURES:succes,
    EMPREINTE_TABLEAU:createHash("sha256").update(cle).digest("hex"),
    COMPTEUR:{prepare:sql=>({bind:(...args)=>({
      run:()=>db.prepare(sql).run(...args),all:()=>({results:db.prepare(sql).all(...args)})
    })})}
  };
  return {db,env,cle,requete:(chemin,headers={},options={})=>servir(
    new Request(hote+chemin,{method:"POST",headers:{origin:chemin.startsWith("/entree")?origine:hote,...headers},...options}),env,doc,instant)};
}

test("Un seul total par jour, même sous des arrivées simultanées",async t=>{
  const {db,requete}=contexte(t);
  const reponses=await Promise.all(Array.from({length:25},()=>requete("/entree",{"CF-Connecting-IP":"192.0.2.1","User-Agent":"test"})));
  for(const reponse of reponses) {
    assert.equal(reponse.status,204);
    assert.equal(await reponse.text(),"");
    assert.equal(reponse.headers.get("Access-Control-Allow-Origin"),origine);
    assert.equal(reponse.headers.get("Set-Cookie"),null);
  }
  assert.deepEqual(db.prepare("PRAGMA table_info(frequentation)").all().map(r=>r.name),["jour","visites"]);
  assert.deepEqual({...db.prepare("SELECT * FROM frequentation").get()},{jour:"2026-12-18",visites:25});
  db.exec("UPDATE frequentation SET visites=50000");
  await requete("/entree");
  assert.equal(db.prepare("SELECT visites FROM frequentation").get().visites,50000);
});
test("Un POST de longueur nulle peut être un flux fermé chez Cloudflare",async t=>{
  const {requete,cle}=contexte(t);
  const vide=()=>({body:new Uint8Array(0)});
  assert.equal((await requete("/entree",{"content-length":"0"},vide())).status,204);
  const r=await requete("/bilan",{authorization:"Bearer "+cle},vide());
  assert.equal(r.status,200);
  assert.equal((await r.json()).jours[0].visites,1);
});
test("Aucun comptage sur les autres origines, paramètres, corps, cookies, référents et refus",async t=>{
  const {requete,db,env}=contexte(t);
  for (const entetes of [{cookie:"a=1"},{origin:"null"},{origin:origine+".example"},{referer:origine},{authorization:"autre"},{"content-type":"text/plain"}])
    assert.equal((await requete("/entree",entetes)).status,403);
  for(const nom of ["/entree?test=1","/","/jour"]) assert.equal((await requete(nom)).status,404);
  assert.equal((await requete("/entree",{},{body:"test"})).status,404);
  assert.equal((await requete("/entree",{},{method:"GET"})).status,404);
  for(const h of [{DNT:"1"},{"Sec-GPC":"1"}])assert.equal((await requete("/entree",h)).status,204);
  env.ENTREES.limit=async()=>({success:false});
  assert.equal((await requete("/entree")).status,204);
  assert.equal(db.prepare("SELECT count(*) AS n FROM frequentation").get().n,0);
});
test("Le bilan exige la clé distincte, ne donne aucun droit au site et ne se met pas en cache",async t=>{
  const {requete,env,cle}=contexte(t);
  const page=await requete("/tableau",{},{method:"GET"});
  const contenu=await page.text();
  assert.ok(!contenu.includes(cle)&&!contenu.includes(env.EMPREINTE_TABLEAU)&&!contenu.includes("__NONCE__"));
  assert.match(page.headers.get("Content-Security-Policy"),/frame-ancestors 'none'/);
  const auth={authorization:"Bearer "+cle};
  await requete("/entree");
  for (const headers of [{},{authorization:"Bearer "+"0".repeat(64)}]) {
    const erreur=await requete("/bilan",headers);
    assert.equal(erreur.status,401);
    assert.equal(await erreur.text(),"");
  }
  assert.equal((await requete("/bilan",{...auth,origin:origine})).status,403);
  assert.equal((await requete("/bilan",auth,{method:"GET"})).status,404);
  const bilan=await requete("/bilan",auth);
  assert.equal(bilan.headers.get("Access-Control-Allow-Origin"),null);
  assert.equal(bilan.headers.get("Set-Cookie"),null);
  assert.match(bilan.headers.get("Cache-Control"),/no-store/);
  assert.deepEqual(await bilan.json(),{jour:"2026-12-18",jours:[{jour:"2026-12-18",visites:1}]});
  delete env.EMPREINTE_TABLEAU;
  assert.equal((await requete("/bilan",auth)).status,401);
});
test("Calendrier de Paris en été et en hiver, fenêtre de 90 jours incluant aujourd’hui",async t=>{
  const {db,env}=contexte(t);
  assert.equal(jourParis(Date.parse("2026-06-02T22:00:00Z")),"2026-06-03");
  assert.equal(jourParis(instant-120000),"2026-12-17");
  const limite=seuil("2026-12-18");
  assert.equal((Date.parse("2026-12-18")-Date.parse(limite))/86400000,89);
  db.prepare("INSERT INTO frequentation VALUES (?,1),('2020-01-01',2)").run(limite);
  await nettoyer(env,instant);
  assert.deepEqual(db.prepare("SELECT jour FROM frequentation").all().map(x=>x.jour),[limite]);
});
test("Un signal vide par arrivée visible, sans lire les formulaires ni enregistrer une session",()=>{
  function navigateur({domain=origine,ref="",type="navigate",url="/",prefs={},masque=false}={}) {
    const evenements=new EventTarget();
    const document=Object.assign(evenements,{visibilityState:masque?"hidden":"visible",referrer:ref});
    const appels=[];
    const window={};window.top=window;
    vm.runInNewContext("("+compterEntree.toString()+")()",{document,window,location:{origin:domain,pathname:url},
      performance:{getEntriesByType:()=>[{type}]},navigator:prefs,fetch:async(...a)=>appels.push(a)});
    document.visibilityState="visible";
    for(let i=0;i<2;i++)evenements.dispatchEvent(new Event("visibilitychange"));
    return appels;
  }
  for(const exemple of [{domain:"http://localhost"},{ref:origine+"/test"},{type:"reload"},{type:"back_forward"},
    {prefs:{doNotTrack:"1"}},{prefs:{globalPrivacyControl:true}},{prefs:{webdriver:true}},
    ...["relecture","alertes","contribuer","confidentialite"].map(page=>({url:"/"+page+".html"}))])
    assert.equal(navigateur(exemple).length,0);
  for(const exemple of [{},{ref:"https://example.com/abc"},{masque:true,url:"/commune-75056.html"}]){
    const appels=navigateur(exemple);
    assert.equal(appels.length,1);
    const [[url,options]]=appels;
    assert.equal(url,hote+"/entree");
    assert.deepEqual({...options},{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",
      mode:"cors",redirect:"error",priority:"low"});
  }
});
