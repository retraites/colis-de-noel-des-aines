import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { genererReperes } from "../portable/reperes-carte.mjs";
import communes from "../public/donnees/communes.json" with { type: "json" };

function interieur([x, y], polygone) {
  let dedans = false;
  for (const anneau of polygone) {
    let [a, b] = anneau.at(-1);
    for (const [c, d] of anneau) {
      if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) dedans = !dedans;
      [a, b] = [c, d];
    }
  }
  return dedans;
}

test("Les noms se chargent par zone et par niveau de zoom, même sans campagnes", async t => {
  const parent = resolve(tmpdir());
  const dossier = await mkdtemp(join(parent, "reperes-carte-"));
  t.after(async () => {
    assert.equal(dirname(resolve(dossier)), parent);
    await rm(dossier, { recursive: true });
  });
  await genererReperes(pathToFileURL(dossier + sep));
  const carte = join(dossier, "donnees", "carte");
  const fonds = new URL("../public/donnees/carte/", import.meta.url);
  const zones = (await readdir(fonds)).filter(f => f.endsWith(".geojson")).map(f => f.split(".")[0]);
  assert.equal(zones.length, 12);
  await Promise.all(zones.map(async zone => {
    const fichier = await readFile(join(carte, "reperes-" + zone + ".json"));
    const points = JSON.parse(fichier);
    assert.ok(points.length && points[0][3] === 3);
    for (const [i, [lon, lat, nom, zoom]] of points.entries()) {
      assert.ok(Number.isFinite(lon) && Number.isFinite(lat) && nom.length, zone);
      assert.ok(Number.isInteger(zoom) && zoom <= 10 && (!i || points[i - 1][3] <= zoom), zone);
    }
    const noms = points.map(p => p[2]);
    if (zone === "metropole") {
      assert.ok(fichier.length < 165_000);
      assert.ok(points.length >= 2500 && points.length <= 3500);
      const depart = points.filter(p => p[3] === 3).map(p => p[2]);
      for (const nom of ["Paris", "Brest", "Strasbourg", "Limoges", "Ajaccio", "Marseille"]) {
        assert.ok(depart.includes(nom), nom);
      }
    } else {
      const attendus = { 977: ["Saint-Barthélemy"], 978: ["Saint-Martin"], 986: ["Wallis", "Futuna"] };
      const liste = attendus[zone] ?? communes.filter(c => c[2] === zone).map(c => c[1]);
      assert.deepEqual(noms.sort(), liste.sort());
      const geo = JSON.parse(await readFile(new URL(zone + ".geojson", fonds)));
      const terres = geo.features.filter(f => f.properties.nature === "territoire")
        .flatMap(({ geometry: g }) => g.type === "Polygon" ? [g.coordinates] : g.coordinates);
      for (const p of points) assert.ok(terres.some(polygone => interieur(p, polygone)), p[2]);
    }
  }));
});
