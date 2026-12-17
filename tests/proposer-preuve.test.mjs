import { test } from "node:test";
import assert from "node:assert/strict";
import { proposerAvecReprises } from "../scripts/proposer-preuve.mjs";

const piece={confirmer:true,source:"https://mairie.example.org/preuve.pdf"};
const pause={isError:true,structuredContent:{motif:"source",reessayer:true,delai_secondes:60}};
const succes={isError:false,structuredContent:{deposee:true,statut:"recue"}};
const autorise=()=>true;

test("même brouillon, aucun sondage, trois reprises maximum",async()=>{
  const envois=[],delais=[];
  const client={callTool:async p=>{envois.push(p);return pause;}};
  const r=await proposerAvecReprises(client,piece,{autorise,attendre:async ms=>delais.push(ms)});
  assert.equal(r,pause);
  assert.equal(envois.length,4);
  for(const p of envois) assert.deepEqual(p,{name:"proposer_preuve",arguments:piece});
  assert.equal(delais.length,3);
  assert.ok(delais.every(ms=>ms>=60_000 && ms<62_000));
});

test("une reprise, puis arrêt immédiat sur succès, doublon ou réponse ambiguë",async()=>{
  for (const fin of [succes,{isError:false,structuredContent:{deposee:false}},{isError:true},
      {...pause,structuredContent:{...pause.structuredContent,statut:"recue"}},
      {...pause,structuredContent:{...pause.structuredContent,delai_secondes:0}}]){
    let n=0;
    const client={callTool:async()=>++n===1?pause:fin};
    assert.equal(await proposerAvecReprises(client,piece,{autorise,attendre:async()=>{}}),fin);
    assert.equal(n,2);
  }
  let appels=0;
  await assert.rejects(proposerAvecReprises({callTool(){appels++; throw Error("réseau");}},piece,{autorise}),/réseau/);
  assert.equal(appels,1);
});

test("stop sur retrait du mandat ou échéance du bail avant la reprise",async()=>{
  let n=0;
  const client={callTool:async()=>{n++;return pause;}};
  await assert.rejects(proposerAvecReprises(client,piece,{}),/Mandat/);
  await assert.rejects(proposerAvecReprises(client,piece,{autorise:()=>n===0,attendre:async()=>{}}),/retirée/);
  assert.equal(n,1);
  const bail={...piece,mission:"m0000000000000000",cle:"exemple"};
  const expiration=new Date(Date.now()+30000).toISOString();
  assert.equal(await proposerAvecReprises(client,bail,{autorise,expiration,attendre:assert.fail}),pause);
  assert.equal(n,2);
});
