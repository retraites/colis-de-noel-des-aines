import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import QRCode from "qrcode";
import { genererQR } from "../portable/generer-qr.mjs";
import { site, metadonnees } from "../portable/reseaux.mjs";
import { pages } from "../portable/pages.mjs";
import { sujet } from "../public/partager.js";

// Vérifier le PNG produit, y compris chaque module et les quatre rangées
// blanches qui garantissent la lisibilité du code une fois imprimé.
async function verifierPNG(png, destination) {
  const image = await loadImage(png);
  const { modules } = QRCode.create(destination, {errorCorrectionLevel:"M"});
  const pas = image.width / (modules.size + 8);
  assert.equal(image.width, image.height);
  assert.ok(Number.isInteger(pas) && pas >= 20);
  const ctx = createCanvas(image.width, image.height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
  for (let y = 0; y < image.height; y += pas) {
    for (let x = 0; x < image.width; x += pas) {
      const ligne = y / pas - 4, colonne = x / pas - 4;
      const noir = ligne >= 0 && colonne >= 0 && ligne < modules.size && colonne < modules.size && modules.get(ligne, colonne);
      const i = 4 * ((y + Math.floor(pas / 2)) * image.width + x + Math.floor(pas / 2));
      assert.deepEqual([...pixels.slice(i, i + 4)], noir ? [18,59,51,255] : [255,255,255,255]);
    }
  }
}

test("Le kit diffuse l’accueil et lui seul charge d’emblée le module QR", () => {
  assert.equal(site, "https://colisnoelretraites.fr/");
  assert.ok(pages.kit);
  for (const page of Object.keys(pages)) {
    assert.equal(metadonnees(page).includes("./qr-partage.js"), page === "kit");
  }
  assert.equal(sujet(site + "kit.html?cle=privee#source", null, {titre:"Kit", texte:"Guide"}).adresse, site);
});

test("L’affiche et le module autonome encodent exactement les URL publiques, sans ancre ni saisie", async t => {
  const dossier = await mkdtemp(join(tmpdir(), "colis-qr-"));
  t.after(() => rm(dossier, {recursive:true, force:true}));
  const sortie = pathToFileURL(dossier + "/");
  await genererQR(sortie);
  const [png, js] = await Promise.all([
    readFile(new URL("visuels/qr-accueil.png", sortie)),
    readFile(new URL("qr-partage.js", sortie)),
  ]);
  await verifierPNG(png, site);
  const {creerQR} = await import("data:text/javascript;base64," + js.toString("base64"));
  const avant = globalThis.document;
  t.after(() => { if (avant) globalThis.document = avant; else delete globalThis.document; });
  globalThis.document = {createElement: tag => {
    assert.equal(tag, "canvas");
    return createCanvas(1,1);
  }};
  const dossierPublic = sujet(site + "fiche.html?id=prive&mail=prive#suivi", {id:"paris-2025"});
  for (const url of [dossierPublic.adresse, site + "commune-75056.html", site + "commune.html?code=2A004&annee=2025"]) {
    assert.doesNotMatch(url, /prive|suivi/);
    const blob = await creerQR(url);
    assert.equal(blob.type, "image/png");
    await verifierPNG(Buffer.from(await blob.arrayBuffer()), url);
  }
  for (const adresse of ["mailto:test@example.invalid", "https://a:b@example.invalid/", site+"#secret"]) {
    await assert.rejects(creerQR(adresse), /Adresse publique/);
  }
});
