import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cadreDuFond, zonesCarte } from "../lib/carte-contours.mts";
import { indexCommunes } from "../lib/carte-groupes.mts";
import { classerCampagnes } from "../lib/carte-territoires.mts";
import centres from "../data/centres-campagnes.json" with { type: "json" };
import contours from "../public/donnees/carte/territoires.json" with { type: "json" };

const fond = async zone => JSON.parse(await readFile(
  new URL("../public/donnees/carte/" + zone + ".geojson", import.meta.url), "utf8"));
const monde = [-180, -85, 180, 85];

test("Chaque clic restitue toutes les communes annoncées, indépendamment du tri du registre", () => {
  const points = Object.entries(centres).filter(([code]) => !/^9[78]/.test(code))
    .map(([code, [lon,lat]]) => ({ code, lon, lat }));
  const codes = points.map(p => p.code).sort();
  const index = indexCommunes(points);
  const inverse = indexCommunes([...points].reverse());
  for (const zoom of [4.7, 5.25, 5.6, 8]) {
    const k = 256 * 2 ** zoom;
    const projeter = (lat,lon) => ({
      x: Math.round(k * (lon + 180) / 360),
      y: Math.round(k * (0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI))),
    });
    const groupes = index.groupes(monde, zoom, projeter, 34);
    const liste = groupes.flatMap(g => {
      const membres = g.villes;
      assert.equal(membres.length, g.nombre);
      return membres.map(p => p.code);
    });
    assert.deepEqual(liste.sort(), codes);
    assert.deepEqual(groupes.map(g => g.cle), inverse.groupes(monde, zoom, projeter, 34).map(g => g.cle));
    if (zoom === 5.25) assert.ok(groupes.length >= 25);
  }
});

test("Au dernier zoom, deux points confondus restent accessibles dans une seule liste", () => {
  const points = ["37001","37002"].map(code => ({ code, lon: 1, lat: 47 }));
  const index = indexCommunes(points);
  const groupes = index.groupes(monde, 14, () => ({ x: 300, y: 120 }), 34);
  assert.equal(groupes.length, 1);
  assert.deepEqual(groupes[0].villes.map(p => p.code).sort(), ["37001","37002"]);
});

test("En bord de carte, le groupe contient exactement les communes à l'écran", () => {
  const points = Object.entries(centres).map(([code, [lon,lat]]) => ({ code, lon, lat }));
  const index = indexCommunes(points);
  for (const cadre of [
    [-2.48291015625,42.68243539838622,4.98779296875,48.80686346108517],
    [2.28,48.83,2.50,48.97], [165.76,-21.89,166.1,-21.64], [-61.7,16,-61.44,16.3],
  ]) {
    const [o,s,e,n] = cadre;
    const prevus = points.filter(p => p.lon >= o && p.lon <= e && p.lat >= s && p.lat <= n);
    for (const z of [4,6,9,13,14]) {
      const groupes = index.groupes(cadre,z,(lat,lon) => ({x:lon*100,y:lat*100}),34);
      assert.deepEqual(groupes.flatMap(g => g.villes.map(p => p.code)).sort(), prevus.map(p => p.code).sort());
    }
  }
});

test("Chaque commune des petites sélections ultramarines a son repère même à faible zoom", () => {
  for (const zone of ["971","972","973","987","988"]) {
    const points = Object.entries(centres).filter(([code]) => code.startsWith(zone))
      .map(([code, [lon,lat]]) => ({ code, lon, lat }));
    const index = indexCommunes(points);
    const groupes = index.groupes(monde, 4, () => ({ x: 90, y: 80 }), 0);
    assert.equal(groupes.length, points.length);
    assert.ok(groupes.every(g => g.nombre === 1));
  }
});

test("Le cadrage inclut chaque île et exclut les marges et les pays voisins", async () => {
  assert.equal(zonesCarte.length, 12);
  await Promise.all(zonesCarte.map(async id => {
    const geo = await fond(id);
    const cadre = cadreDuFond(geo, id);
    assert.ok(cadre, id);
    const coords = geo.features.filter(f => f.properties.nature === "territoire" ||
      f.properties.nom === "Sint Maarten").flatMap(f => f.geometry.coordinates.flat(Infinity));
    const x = coords.filter((_,i) => i%2 === 0), y = coords.filter((_,i) => i%2 === 1);
    assert.deepEqual(cadre, [Math.min(...y),Math.min(...x),Math.max(...y),Math.max(...x)], id);
    if (id === "987") assert.ok(cadre[3] - cadre[1] > 20);
  }));
});

test("À Saint-Martin le fond et la campagne ont la même frontière et l’île entière tient dans la vue", async () => {
  const geo = await fond("978");
  const france = geo.features.find(f => f.properties.nature === "territoire");
  const voisin = geo.features.find(f => f.properties.nom === "Sint Maarten");
  assert.deepEqual(france.geometry, contours["CT-978"]);
  function segments(geom) {
    return new Set(geom.coordinates.flatMap(([anneau]) =>
      anneau.slice(1).map((p,i) => [p,anneau[i]].map(String).sort().join("/"))));
  }
  const frontiere = segments(france.geometry).intersection(segments(voisin.geometry));
  assert.equal(frontiere.size, 23);
  assert.deepEqual(cadreDuFond(geo,"978"), [18.0052,-63.1527,18.1251,-62.9719]);
});

test("La campagne de Cayenne utilise le même point terrestre que le nom de la commune", () => {
  const { territoires } = classerCampagnes([{ code: "97302", city: "Cayenne", year: 2025 }], centres, "");
  const p = territoires.get("973")[0];
  assert.deepEqual([p.lon,p.lat],[-52.30995,4.93924]);
});
