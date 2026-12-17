import test from "node:test";
import assert from "node:assert/strict";
import {
  anneeDuDepot, dossierDisponible, lienDepot, liensDossier, parametresContribution, suggestionsDepot,
} from "../lib/liens-contribution.mts";
import { codes, communes, validerFormulaire } from "../lib/depot.mts";
import { relatif } from "../lib/chemins.mts";
import campagnes from "../public/donnees/campagnes.json" with { type: "json" };
import journal from "../public/donnees/journal-verifications.json" with { type: "json" };

const source = "https://mairie.example/bilan.pdf";
const parametres = lien => new URL(relatif(lien), "https://exemple.invalid/").searchParams;
const valider = champs => validerFormulaire({ source, ...champs }, id => campagnes.find(c => c.id === id));

test("La commune choisie dans la recherche ou une mission relue reste la bonne parmi ses homonymes", () => {
  const commune = "Saint-Sauveur", code = "60597", annee = 2025;
  const m = { id: "m8f4237875501fbf5", commune, code, annee, url: source, rattachement: "relu" };
  const mission = parametres(lienDepot(m));
  assert.equal(mission.get("mission"), m.id);
  assert.equal(mission.get("source"), source);
  assert.equal(parametres(lienDepot({ ...m, rattachement: "propose" })).has("code_insee"), false);
  for (const p of [mission, parametresContribution({ commune, code, annee })]) {
    assert.equal(p.get("code_insee"), code);
    assert.equal(valider({ commune: p.get("commune"), code_insee: p.get("code_insee"), annee: p.get("annee") }).code, code);
  }
  assert.equal(typeof valider({ commune }), "string");
  assert.ok(suggestionsDepot(communes, "saint sauveur").some(c => c[0] === code));
  assert.ok(suggestionsDepot(communes, "Saint-Marcel").some(c => c[0] === "71445"));
  assert.ok(suggestionsDepot(communes, "Saint").length <= 6);
});

test("Une collectivité ou une ancienne commune se complète depuis la fiche du bon millésime", () => {
  for (const code of ["CT-978", "CD-13", "CIAS-262904113", "EPCI-200023372", "02475", "76484"]) {
    const fiches = campagnes.filter(c => c.code === code);
    const fiche = fiches[0];
    const liens = annee => liensDossier(code, fiche.city, codes.get(code)?.[1], annee, fiches);
    assert.equal(liens("").length, fiches.length);
    const cible = parametres(liens(String(fiche.year))[0].href);
    assert.equal(cible.get("fiche"), fiche.id);
    assert.equal(cible.has("code_insee"), false);
    const accepte = valider({ fiche: cible.get("fiche"), commune: fiche.city, annee: fiche.year });
    assert.equal(accepte.fiche, fiche.id);
    assert.equal(accepte.annee, fiche.year);
    assert.deepEqual(liens("1900"), []);
  }
  const courant = liensDossier("87116", "Peyrat-de-Bellac", "Peyrat-de-Bellac", "2025", []);
  assert.equal(valider(Object.fromEntries(parametres(courant[0].href))).code, "87116");
});

test("Seule la fiche de référence donne sa date à un complément antérieur à 2004", () => {
  const anciennes = campagnes.filter(c => c.year < 2004);
  assert.ok(anciennes.length);
  for (const f of anciennes) {
    const cible = { fiche: f.id, annee: String(f.year) };
    const annee = anneeDuDepot(cible, cible);
    assert.equal(annee, null);
    const saisie = { fiche: f.id, commune: f.city, annee };
    assert.equal(valider(saisie).annee, f.year);
    assert.equal(typeof valider({ ...saisie, fiche: "introuvable" }), "string");
    assert.equal(typeof valider({ ...saisie, annee: 2025 }), "string");
  }
  const libre = { fiche: "", annee: "2003" };
  assert.equal(anneeDuDepot(libre, libre), 2003);
  assert.equal(typeof valider({ commune: "Peyrat-de-Bellac", annee: 2003 }), "string");
  assert.equal(anneeDuDepot({ fiche: "a", annee: "2003" }, { fiche: "b", annee: "2003" }), 2003);
  assert.equal(anneeDuDepot({ fiche: "a", annee: "2025" }, { fiche: "a", annee: "2025" }), 2025);
});

test("Le carnet ne lie que les dossiers présents dans l’annuaire ou les campagnes", () => {
  const accessibles = new Set([...codes.keys(), ...campagnes.map(c => c.code)]);
  for (const { code } of journal) {
    assert.equal(dossierDisponible(code, codes, campagnes), accessibles.has(code), code);
  }
  assert.equal(dossierDisponible("EPCI-200068120", codes, []), false);
  assert.equal(dossierDisponible("CT-978", codes, campagnes), true);
});
