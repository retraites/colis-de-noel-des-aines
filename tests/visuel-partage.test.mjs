import test from "node:test";
import assert from "node:assert/strict";
import { creerVisuel } from "../public/visuel-partage.mjs";

// Vérifier les coordonnées et le texte envoyé au Canvas sans navigateur en CI.
function simulerCanvas(t, sansImages = false) {
  const traces = [];
  const doc = globalThis.document, image = globalThis.Image;
  t.after(() => {
    if (doc) globalThis.document = doc;
    else delete globalThis.document;
    if (image) globalThis.Image = image;
    else delete globalThis.Image;
  });
  globalThis.Image = class {
    async decode() {
      if (sansImages) throw new Error("Hors ligne");
      const nom = this.src.split("/").pop();
      [this.naturalWidth, this.naturalHeight] = {
        "panier.webp": [1200, 800], "houx.svg": [54, 34],
        "neige.svg": [600, 425], "village.svg": [1440, 145],
      }[nom];
    }
  };
  globalThis.document = {
    createElement(nom) {
      assert.equal(nom, "canvas");
      const canvas = {
        getContext: () => ctx,
        toBlob: (fin, type) => fin(new Blob(["test"], { type })),
      };
      const ctx = {
        canvas, textes: [], images: [],
        save() {}, restore() {}, fillRect() {}, translate() {}, scale() {},
        beginPath() {}, moveTo() {}, quadraticCurveTo() {}, fill() {},
        measureText(s) { return { width: s.length * Number(this.font.match(/(\d+)px/)[1]) * 0.5 }; },
        fillText(s, x, y) {
          const largeur = this.measureText(s).width;
          const debut = x - largeur * ({ center: 0.5, right: 1, left: 0 }[this.textAlign]);
          assert.ok(debut >= 0 && debut + largeur <= canvas.width && y > 0 && y < canvas.height, s);
          this.textes.push(s);
        },
        drawImage(img, x, y, w, h) {
          assert.ok(Math.abs(w / h - img.naturalWidth / img.naturalHeight) < 1e-10);
          this.images.push(img.src);
        },
      };
      traces.push(ctx);
      return canvas;
    },
  };
  return traces;
}

test("Deux formats PNG, montants groupés et seules références publiques", async t => {
  const traces = simulerCanvas(t);
  for (const [format, largeur, hauteur] of [["carte", 1200, 630], ["story", 1080, 1920]]) {
    const blob = await creerVisuel({
      titre: "La Chapelle-Saint-Mesmin · 2025",
      etiquette: "Dossier communal",
      texte: "821 colis remis. Commande documentée de 16 990,72 €. Le paiement reste à vérifier.",
      adresse: "https://colisnoelretraites.fr/commune.html?code=45075&contact=confidentiel",
    }, format);
    const { canvas, textes, images } = traces.at(-1);
    assert.deepEqual([canvas.width, canvas.height, blob.type], [largeur, hauteur, "image/png"]);
    assert.ok(images.some(s => s.endsWith("/visuels/panier.webp")));
    assert.ok(textes.includes("Code INSEE 45075"));
    assert.ok(textes.includes("colisnoelretraites.fr"));
    assert.ok(textes.some(s => s.includes("16\u202f990,72\u202f€")));
    assert.match(textes.join(" "), /DOSSIER COMMUNAL · 2025.*Le paiement reste à vérifier\./);
    assert.doesNotMatch(textes.join(" "), /contact|confidentiel|https:/);
  }
});

test("Sans illustration, les textes longs restent dans le cadre, y compris sans espaces", async t => {
  const traces = simulerCanvas(t, true);
  for (const format of ["carte", "story"]) {
    await creerVisuel({
      titre: "Saint-Remy-en-Bouzemont-Saint-Genest-et-Isson · 2019",
      texte: "Texte".repeat(180), etiquette: "Remise à vérifier",
      adresse: "/fiche.html?id=2A004-2019-essai",
    }, format);
    const { images, textes } = traces.at(-1);
    assert.equal(images.length, 0);
    assert.ok(textes.includes("Code INSEE 2A004"));
    assert.ok(textes.some(s => s.endsWith("…")));
    assert.ok(textes.some(s => s.includes("REMISE À VÉRIFIER")));
  }
  await assert.rejects(creerVisuel({}, "inconnu"), RangeError);
});
