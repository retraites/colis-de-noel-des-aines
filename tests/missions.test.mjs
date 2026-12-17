import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { construireMissions, idMission, idMissionDepense, rechercher } from "../scripts/missions.mjs";
import { rapprocherFile, cleDocument } from "../lib/file-recherche.mts";
import { classerPistes } from "../lib/seniors.mts";
import { lienDepot, lieuDuLotValide } from "../lib/liens-contribution.mts";
import { validerFormulaire } from "../lib/depot.mts";

const lire = nom => JSON.parse(readFileSync(new URL("../public/donnees/" + nom + ".json", import.meta.url), "utf8"));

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

test("Les missions documentaires conservent leurs identifiants, leur sélection et leur ordre", () => {
  const file = lire("collecte/file-documentaire");
  const campagnes = lire("campagnes");
  const attendues = classerPistes(rapprocherFile(file, campagnes), campagnes)
    .filter(p => p.seniors && ["a_recouper", "a_lire"].includes(p.statut))
    .sort((a,b) => a.priorite - b.priorite || (b.annee || 0) - (a.annee || 0));
  const missions = rechercher({}).missions.filter(m => m.statut !== "depense");
  assert.deepEqual(missions.map(p => cleDocument(p.url)), [...new Set(attendues.map(p => cleDocument(p.url)))]);
  assert.ok(missions.every(m => m.id === idMission(m.url)));
  if (missions.length) {
    const m = missions[0];
    assert.equal(rechercher({ id: m.id }).total, 1);
    assert.ok(rechercher({ url: m.url }).dossier.historique.length > 0);
  }
});

test("Une mission par remise 2025, même si les sources sont partagées ou le budget connu", () => {
  const remise = { ...fiche, id: "campagne-a", city: "Landudec", title: "Colis des aînés", year: 2025,
    stage: "distribue", amountKind: "commande", amount: 1200, unit: 20, q: 60, org: "CCAS" };
  const pieces = [{ ...piece, statut: "a_recouper" }];
  const cas = [remise, { ...remise, id: "campagne-b", amountKind: "budget" },
    { ...remise, id: "campagne-c", amountKind: "depense", amount: null },
    { ...remise, id: "campagne-d", amountKind: "depense", amount: 0 },
    { ...remise, id: "campagne-e", amountKind: "depense", amount: 430 },
    { ...remise, id: "campagne-f", year: 2024 },
    ...["annonce", "prepare", "achete", "inconnu", "indice"].map(stage => ({ ...remise, id: stage, stage }))];
  const { missions } = construireMissions(pieces, cas);
  assert.equal(missions[0].statut, "depense");
  assert.equal(missions[2].id, idMission(piece.url));
  assert.deepEqual(missions.filter(m => m.statut === "depense").map(m => m.fiche).sort(),
    ["campagne-a", "campagne-b", "campagne-c"]);
  const autre = { ...remise, sources: [{ url: "https://mairie.example/autre.pdf" }] };
  assert.equal(construireMissions([], [autre]).missions[0].id, idMissionDepense(remise.id));
  const paiement = { code: remise.code, annee: 2025, centimes: 120000 };
  assert.equal(construireMissions([], [remise], [paiement]).missions.length, 0);
  assert.equal(construireMissions([], [remise], [{ ...paiement, annee: 2024 }]).missions.length, 1);
  assert.throws(() => construireMissions([], [remise, remise]), /Collision/);
});

test("Toutes les campagnes éligibles donnent un dépôt sans source préremplie, département compris", () => {
  const campagnes = lire("campagnes"), paiements = lire("paiements");
  const attendues = campagnes.filter(c => c.year === 2025 && c.stage === "distribue" &&
    !(c.amountKind === "depense" && c.amount != null) &&
    !paiements.some(p => p.code === c.code && p.annee === c.year));
  const index = new Map(campagnes.map(c => [c.id, c]));
  const { missions } = rechercher({ statut: "depense", annee: "2025" });
  assert.deepEqual(missions.map(m => m.fiche).sort(), attendues.map(c => c.id).sort());
  for (const m of missions) {
    assert.match(m.id, /^m[0-9a-f]{16}$/);
    assert.equal(m.id, idMissionDepense(m.fiche));
    const p = new URL(lienDepot(m), "https://exemple.invalid").searchParams;
    assert.equal(p.get("mission"), m.id);
    assert.equal(p.get("fiche"), m.fiche);
    assert.equal(p.has("source"), false);
    const champs = { commune: p.get("commune"), annee: p.get("annee"), code_insee: p.get("code_insee") || "",
      fiche: p.get("fiche"), source: "https://mairie.example/paiement.pdf#page=2" };
    assert.ok(lieuDuLotValide(champs));
    const proposition = validerFormulaire(champs, id => index.get(id));
    assert.equal(proposition.fiche, m.fiche);
    assert.equal(proposition.annee, 2025);
    assert.equal(proposition.code, m.code.startsWith("CD-") ? null : m.code);
  }
  assert.deepEqual(rechercher({ code: "CD-13", statut: "depense" }).missions, missions.filter(m => m.code === "CD-13"));
  const departement = { code_insee: "", fiche: "cd-13-2025-colis-des-aines", annee: 2025 };
  assert.ok(lieuDuLotValide(departement));
  assert.equal(lieuDuLotValide({ ...departement, code_insee: "13001" }), false);
  assert.equal(lieuDuLotValide({ ...departement, annee: 2024 }), false);
  assert.equal(lieuDuLotValide({ ...departement, fiche: "" }), false);
});
