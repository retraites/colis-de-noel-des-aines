import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { construireMissions, idMission, rechercher } from "../scripts/missions.mjs";
import { rapprocherFile, cleDocument } from "../lib/file-recherche.mts";
import { classerPistes } from "../lib/seniors.mts";

const source = "https://mairie.example/colis.pdf";
const piece = {
  code: "29108", commune: "Landudec", annee: 2026, titre: "Colis de Noël des aînés",
  url: source, documents: [], statut: "a_lire", canal: "publication-municipale"
};
const fiche = { id: "exemple", code: "29108", year: 2026, sources: [{ url: source + "#page=7" }] };

test("Un lien déjà cité sort de la pile à lire, mais un motif à recouper reste visible", () => {
  const suivi = source + "?utm_source=exemple#page=8";
  assert.equal(idMission(source), idMission(suivi));
  assert.match(idMission(source), /^m[0-9a-f]{16}$/);
  assert.equal(construireMissions([piece], [fiche]).missions.length, 0);
  const a = { ...piece, statut: "a_recouper", motif: "Composition inconnue." };
  const { missions } = construireMissions([a, { ...a, url: suivi }], [fiche]);
  assert.equal(missions.length, 1);
  assert.equal(missions[0].motif, a.motif);
  assert.deepEqual(missions[0].fiches, [fiche.id]);
});

test("Ne pas proposer un lien privé ni exposer des champs supplémentaires", () => {
  assert.throws(() => construireMissions([{ ...piece, url: source + "?access_token=exemple" }], []));
  const { missions } = construireMissions([{ ...piece, interne: "ne pas exporter" }], []);
  assert.equal("interne" in missions[0], false);
  assert.throws(() => rechercher({ code: "108" }));
});

test("Même sélection et ordre que la page de recherche du collectif", () => {
  const lire = nom => JSON.parse(readFileSync(new URL("../public/donnees/" + nom + ".json", import.meta.url), "utf8"));
  const file = lire("collecte/file-documentaire");
  const campagnes = lire("campagnes");
  const attendues = classerPistes(rapprocherFile(file, campagnes), campagnes)
    .filter(p => p.seniors && ["a_recouper", "a_lire"].includes(p.statut))
    .sort((a,b) => a.priorite - b.priorite || (b.annee || 0) - (a.annee || 0));
  const { missions } = rechercher({});
  assert.deepEqual(missions.map(p => cleDocument(p.url)), [...new Set(attendues.map(p => cleDocument(p.url)))]);
  if (missions.length) {
    const m = missions[0];
    assert.equal(rechercher({ id: m.id }).total, 1);
    assert.ok(rechercher({ url: m.url }).dossier.historique.length > 0);
  }
});