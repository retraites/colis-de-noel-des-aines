import test from "node:test";
import assert from "node:assert/strict";
import { transporter } from "./mcp/transport.mjs";
import { appeler, instructions, outils as outilsMcp } from "./mcp/outils.mjs";

const aujourdHui = "2026-07-28";
const anciennes = ["2025-11-25","2025-06-18","2025-03-26"];
const outils = [{
  name:"deposer", description:"Exemple local", annotations:{readOnlyHint:false},
  inputSchema:{type:"object",additionalProperties:false,required:["preuve"],properties:{
    preuve:{type:"string", minLength:3,maxLength:20,pattern:"^https://"},
    annee:{type:"integer", minimum:2000,maximum:2026},
    valider:{type:"boolean"}, etat:{type:"string", enum:["indice","confirme"]},
  }},
}];
const args = {preuve:"https://site.test",annee:2025,valider:false,etat:"indice"};
const envoi = {name:"deposer",arguments:args};
const rpc = (method,params={}) => ({jsonrpc:"2.0",method,id:0,params});
const meta = {"io.modelcontextprotocol/protocolVersion":aujourdHui,"io.modelcontextprotocol/clientCapabilities":{}};
const entetes = (methode,nom) => ({"MCP-Protocol-Version":aujourdHui,"Mcp-Method":methode,...(nom?{"Mcp-Name":nom}:{})});
async function lire(request, maximum) {
  assert.equal(maximum,12000);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maximum) return {erreur:413};
  try {return {contenu:JSON.parse(new TextDecoder().decode(bytes))};}
  catch {return {erreur:400};}
}
async function essai(message,headers={},method="POST",action=()=>({ok:true})) {
  const request = new Request("https://mcp.example.org/mcp", {
    method, headers:{"Content-Type":"application/json","Accept":"application/json, text/event-stream",...headers},
    body:method!=="POST" ? undefined : typeof message === "string" ? message : JSON.stringify(message),
  });
  const appels=[];
  const reponse=await transporter(request,{outils,instructions:"Collectif",lire,appeler:async (...a)=>{
    appels.push(a);
    return action();
  }});
  const texte = await reponse.text();
  assert.ok(!reponse.headers.has("Mcp-Session-Id"));
  assert.ok(!texte.includes("SECRET"));
  assert.ok(!texte.includes("site.test"));
  return {status:reponse.status,texte,body:texte ? JSON.parse(texte) : null,appels};
}

test("Initialisation, liste des outils et appel sans session sur les trois versions 2025",async()=>{
  for (const protocolVersion of anciennes) {
    const init=await essai(rpc("initialize",{protocolVersion,clientInfo:{name:"SECRET",version:"1"},capabilities:{}}));
    assert.equal(init.status,200);
    assert.equal(init.body.result.protocolVersion,protocolVersion);
    assert.equal(init.body.result.serverInfo.name,"colis-noel-retraites");
    assert.equal(init.body.result.instructions,"Collectif");
    assert.equal(init.body.id,0);
    const h={"Mcp-Protocol-Version":protocolVersion};
    assert.deepEqual((await essai(rpc("tools/list"),h)).body.result,{tools:outils});
    const {appels,body}=await essai({...rpc("tools/call",envoi),id:"exemple"},h);
    assert.deepEqual(appels,[["deposer",args]]);
    assert.equal(body.id,"exemple");
    assert.deepEqual(body.result.structuredContent,{ok:true});
    assert.deepEqual(JSON.parse(body.result.content[0].text),{ok:true});
    assert.equal(body.result.isError,false);
  }
  assert.equal((await essai(rpc("initialize",{protocolVersion:"2024-11-05"}))).body.result.protocolVersion,anciennes[0]);
  assert.deepEqual((await essai(rpc("ping"))).body.result,{});
  assert.equal((await essai(rpc("autre"))).body.error.code,-32601);
});

test("Découverte, métadonnées et en-têtes de la version 2026-07-28",async()=>{
  const decouverte=await essai(rpc("server/discover",{_meta:meta}),entetes("server/discover"));
  assert.deepEqual(decouverte.body.result.supportedVersions,[aujourdHui,...anciennes]);
  assert.equal(decouverte.body.result._meta["io.modelcontextprotocol/serverInfo"].version,"1.1.0");
  assert.deepEqual((await essai(rpc("tools/list",{_meta:meta}),entetes("tools/list"))).body.result.tools,outils);
  const appel=rpc("tools/call",{...envoi,_meta:meta});
  const h=entetes("tools/call","deposer");
  for (const nom of ["deposer","=?base64?ZGVwb3Nlcg==?="]) {
    const r=await essai(appel,{...h,"Mcp-Name":nom});
    assert.equal(r.body.result.resultType,"complete");
    assert.deepEqual(r.appels,[["deposer",args]]);
  }
  for (const h of [{},entetes("tools/call"),entetes("tools/call","SECRET"),
    entetes("tools/call","=?base64?!!?="),entetes("tools/list","deposer"),{"MCP-Protocol-Version":aujourdHui}]){
    const r=await essai(appel,h);
    assert.equal(r.status,400);
    assert.equal(r.body.error.code,-32020);
    assert.deepEqual(r.appels,[]);
  }
  const autre=await essai(rpc("autre",{_meta:meta}),entetes("autre"));
  assert.equal(autre.status,404);
  assert.equal(autre.body.error.code,-32601);
  const manque=await essai(rpc("tools/call",envoi),h);
  assert.equal(manque.status,400);
  assert.equal(manque.body.error.code,-32602);
  assert.deepEqual(manque.appels,[]);
  const inconnu=await essai(rpc("tools/call",envoi),{"MCP-Protocol-Version":"2099-01-01"});
  assert.equal(inconnu.status,400);
  assert.equal(inconnu.body.error.code,-32022);
  assert.deepEqual(inconnu.body.error.data.supported,[aujourdHui,...anciennes]);
  assert.deepEqual(inconnu.appels,[]);
});

test("La découverte et la liste des outils indiquent leur durée de validité, seulement en version 2026-07-28",async()=>{
  const actuel=(method,params={},nom)=>essai(rpc(method,{...params,_meta:meta}),entetes(method,nom));
  for (const method of ["server/discover","tools/list"]) {
    const {ttlMs,cacheScope}=(await actuel(method)).body.result;
    assert.ok(Number.isSafeInteger(ttlMs) && ttlMs>=0,method);
    assert.equal(cacheScope,"public",method);
  }
  // Un appel peut renvoyer une clé : rien ne doit inviter à le conserver.
  const appel=await actuel("tools/call",envoi,"deposer");
  const initialisation=await essai(rpc("initialize",{protocolVersion:anciennes[0]}));
  for (const {body} of [appel,initialisation,await essai(rpc("tools/list"))])
    for (const champ of ["ttlMs","cacheScope"]) assert.ok(body.result && !Object.hasOwn(body.result,champ));
});

test("Les notifications ne déclenchent jamais un dépôt",async()=>{
  for (const method of ["notifications/initialized","notifications/cancelled","notifications/roots/list_changed"]) {
    const r=await essai({method,jsonrpc:"2.0",params:envoi});
    assert.equal(r.status,202);
    assert.equal(r.texte,"");
    assert.deepEqual(r.appels,[]);
  }
  const sansId=await essai({method:"tools/call",jsonrpc:"2.0",params:envoi});
  assert.equal(sansId.status,400);
  assert.deepEqual(sansId.appels,[]);
});

test("Aucun traitement sur un message invalide ou trop long",async()=>{
  const appel=rpc("tools/call",envoi);
  for (const [message,h,method,status] of [
    [appel,{},"GET",405],[appel,{},"DELETE",405],[appel,{"Content-Type":"text/plain"},"POST",415],
    [appel,{Accept:"text/event-stream"},"POST",406],[appel,{Accept:"application/json;q=0"},"POST",406],
    ['{"SECRET"',{},"POST",400],[{...appel,id:"à".repeat(6100)},{},"POST",413],
    ...[[appel],null,{...appel,jsonrpc:"1.0"},{...appel,id:null},{...appel,id:1.5},
      {...appel,result:"SECRET"},rpc("tools/call",{...envoi,task:{}}),rpc("tools/call",{...envoi,arguments:null}),
      rpc("tools/call",{...envoi,_meta:[]})].map(v=>[v,{},"POST",400]),
  ]) {
    const r=await essai(message,h,method);
    assert.equal(r.status,status);
    assert.deepEqual(r.appels,[]);
  }
});

test("L’outil reçoit uniquement les arguments autorisés conformes au schéma",async()=>{
  const inconnu=await essai(rpc("tools/call",{...envoi,name:"SECRET"}));
  assert.equal(inconnu.body.error.code,-32602);
  assert.deepEqual(inconnu.appels,[]);
  for (const argumentsOutil of [{},{preuve:"https://x",extra:"SECRET"},{preuve:"texte"},
    {preuve:"https://exemple-trop-long.example"},{preuve:[]},{preuve:"x"},{preuve:3},
    { ...args,annee:0 },{ ...args,annee:2027 },{ ...args,annee:2025.5 },{ ...args,annee:"2025" },
    { ...args,valider:"false" },{ ...args,etat:"SECRET" },{...args,["__proto__"]:{}}]) {
    const r=await essai(rpc("tools/call",{...envoi,arguments:argumentsOutil}));
    assert.equal(r.body.result.isError,true);
    assert.deepEqual(r.appels,[]);
  }
});

test("Les erreurs destinées à l’agent ne contiennent ni données privées ni traces internes",async()=>{
  const appel=rpc("tools/call",envoi);
  const refus=await essai(appel,{},"POST",()=>({erreur:"Mission déjà réservée.",detail:"SECRET"}));
  assert.deepEqual(refus.body.result,{content:[{type:"text",text:"Mission déjà réservée."}],isError:true});
  const panne=await essai(appel,{},"POST",()=>{throw new Error("SECRET");});
  assert.equal(panne.body.error.code,-32603);
  assert.match(panne.body.error.message,/Ne relancez pas automatiquement/);
  assert.equal(panne.appels.length,1);
});

test("Les deux transports permettent une reprise bornée sans transmettre la clé ni provoquer de nouvel appel",async()=>{
  for (const actuel of [false,true]) {
    const h=actuel ? entetes("tools/call","deposer") : {};
    const appel=rpc("tools/call",actuel ? {...envoi,_meta:meta} : envoi);
    for (const motif of ["capacite","source","piece","campagne","indisponible","debit","file"]) {
      const indication={erreur:"Limite temporaire.",motif,reessayer:true,delai_secondes:86400};
      const r=await essai(appel,h,"POST",()=>({...indication,cle:"SECRET",detail:args,piece:args}));
      assert.equal(r.appels.length,1);
      assert.equal(r.body.result.isError,true);
      assert.deepEqual(r.body.result.structuredContent,indication);
      assert.match(r.body.result.content[0].text,/86400 secondes.+reessayer=true/);
    }
    for (const motif of ["reservation","mission","indisponible"]) {
      const indication={erreur:"Vérifiez votre demande.",motif,reessayer:false};
      const r=await essai(appel,h,"POST",()=>({...indication,delai_secondes:0,cle:"SECRET"}));
      assert.equal(r.body.result.isError,true);
      assert.deepEqual(r.body.result.structuredContent,indication);
      assert.match(r.body.result.content[0].text,/Ne relancez pas automatiquement/);
    }
  }
});

test("Les motifs inconnus, les consignes invalides et les données confidentielles n’autorisent aucune reprise",async()=>{
  const indication={erreur:"Limite temporaire.",motif:"debit",reessayer:true,delai_secondes:60};
  for (const invalide of [
    {motif:"SECRET"},{motif:"__proto__"},{motif:"reservation"},{motif:"mission"},{motif:undefined},
    {reessayer:"true"},{reessayer:undefined},{erreur:args.preuve},{erreur:"SECRET "+"a".repeat(64)},
    ...[undefined,null,"60",1.3,0,-1,86401].map(delai_secondes=>({delai_secondes})),
  ]) {
    const r=await essai(rpc("tools/call",envoi),{},"POST",()=>({...indication,...invalide}));
    assert.equal(r.appels.length,1);
    assert.equal(r.body.error.code,-32603);
    assert.equal(r.body.result,undefined);
  }
});

test("Les refus antérieurs au dépôt indiquent le délai, une panne après envoi reste incertaine",async()=>{
  const sature={limit:async()=>({success:false})},ok={limit:async()=>({success:true})};
  let tentatives=0;
  const env={OPERATIONS:sature,NOUVELLES:sature,COLLECTIF:{executer:async()=>{tentatives++;throw Error("SECRET");}}};
  const piece={source:args.preuve,mission:"m"+"1".repeat(16),cle:"a".repeat(64),confirmer:true};
  const proposer=(p,missionsPubliques)=>appeler(env,"proposer_preuve",p,{missionsPubliques});
  for (const confirmer of [false,true]) {
    const r=await proposer({...piece,confirmer});
    assert.equal(r.motif,"debit");
    assert.equal(r.reessayer,true);
    assert.equal(r.delai_secondes,60);
  }
  env.NOUVELLES=ok;
  const indisponible=await proposer(piece,async()=>{throw Error("SECRET");});
  assert.equal(indisponible.motif,"indisponible");
  assert.equal(indisponible.reessayer,true);
  assert.equal(indisponible.delai_secondes,60);
  assert.equal((await proposer(piece,()=>[])).reessayer,false);
  assert.equal((await proposer({...piece,cle:undefined})).reessayer,false);
  assert.equal(tentatives,0);
  const panne=await essai(rpc("tools/call",envoi),{},"POST",()=>proposer(piece,()=>[{id:piece.mission}]));
  assert.equal(panne.body.error.code,-32603);
  assert.equal(tentatives,1);
  for (const texte of [instructions,outilsMcp.find(o=>o.name==="proposer_preuve").description]) {
    assert.match(texte,/Trois reprises au plus/);
    assert.match(texte,/delai_secondes/);
    assert.match(texte,/succès, doublon ou résultat incertain/);
  }
});
