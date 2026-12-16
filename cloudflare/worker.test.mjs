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
  local.exec(readFileSync(new URL("migrations/0001_propositions.sql", import.meta.url), "utf8"));
  const DB = {
    prepare(sql) {
      const statement = local.prepare(sql);
      return { bind: (...values) => () => ({results:statement.all(...values)}) };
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
  return { local, env: { ORIGINE: origin, DB, ENVOIS: compteur, CAMPAGNE: compteur } };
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
  assert.equal((await envoi(env, null, {path:"/api/relecture"})).status, 404);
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
    {observations:"Le CCAS annonce un repas."},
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
