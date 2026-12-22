import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, Path2D } from "@napi-rs/canvas";

const vert = "#103f36", creme = "#fff9ec", or = "#ffd381", baie = "#a52136";
const serif = '"ColisSerif"', sans = '"ColisSans"';
const toile = () => createCanvas(1200, 630).getContext("2d");

function polices() {
  for (const [famille, nom] of [["ColisSerif", "dm-serif"], ["ColisSans", "dm-sans"]]) {
    const source = new URL("../public/fonts/" + nom + ".woff2", import.meta.url);
    if (!GlobalFonts.has(famille) && !GlobalFonts.registerFromPath(fileURLToPath(source), famille))
      throw Error("Police du visuel indisponible " + nom);
  }
}

// Le décor, identique pour tout le catalogue, n'est dessiné qu'une fois.
function decor() {
  const ctx = toile();
  function forme(couleur, chemin) {
    ctx.fillStyle = couleur;
    ctx.fill(new Path2D(chemin));
  }
  function disque(couleur, x, y, rayon) {
    ctx.fillStyle = couleur;
    ctx.beginPath();
    ctx.arc(x, y, rayon, 0, 2 * Math.PI);
    ctx.fill();
  }
  function etoile(x, y, r, couleur = or) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(r, r);
    forme(couleur, "M0-1.3Q.1-.1 1 0Q.1.1 0 1.3Q-.1.1-1 0Q-.1-.1 0-1.3Z");
    ctx.restore();
  }
  ctx.fillStyle = creme;
  ctx.fillRect(0, 0, 1200, 630);
  ctx.save();
  ctx.translate(951, 243);
  disque("#ddebdc", 0, 0, 193);
  disque("#1c6051", 0, 0, 184);
  ctx.clip();
  disque("#397967", -138, 220, 237);
  disque("#134e43", 205, 190, 235);
  for (const [x, y, taille] of [[-144, 82, 1.2], [-102, 80, .8], [152, 74, .94], [115, 77, 1.36]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(taille, taille);
    forme(vert, "M0-145L-26-83H-18L-39-45H-26L-47-5H47L26-45H39L18-83H26Z");
    forme("#c6e1d6", "M0-145L-21-93L0-105L22-94ZM-15-78L-37-48L-8-64L7-55L22-60L38-46L15-79Z");
    ctx.restore();
  }
  forme("#d5e9db", "M-190 76Q-89 32 6 57T190 37V199H-190Z");
  forme(creme, "M-190 47Q-47 99 190 53V200H-190Z");
  for (let i = 0; i < 43; i++) disque("#cce4ce", i * 71 % 365 - 182, i * 117 % 211 - 170, i % 3 + .8);
  for (const [x, y, r] of [[-108, -71, 13], [14, -123, 17], [126, -70, 10], [-61, -134, 5], [72, -109, 6]])
    etoile(x, y, r);
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#97bfa8";
  ctx.stroke(new Path2D("M-157-50Q-139-112-77-146 M-57-154L-49-157"));
  ctx.fillStyle = "#b4d2c1";
  ctx.beginPath();
  ctx.ellipse(0, 100, 107, 12, 0, 0, 2 * Math.PI);
  ctx.fill();
  // Le paquet reprend le nœud rouge et le ruban doré de l’icône du site.
  ctx.strokeStyle = "#bd2432";
  ctx.lineWidth = 19;
  ctx.stroke(new Path2D("M0-34C-29-120-88-97-62-58C-40-26 39-26 62-58C88-97 29-120 0-34Z"));
  forme("#b31d32", "M-83-19H83V87Q83 98 72 98H-72Q-83 98-83 87Z");
  forme("#8d1b32", "M-83 0H83V23H-83Z");
  forme("#da323a", "M-95-28Q-95-37-86-37H86Q95-37 95-28V3Q95 12 86 12H-86Q-95 12-95 3Z");
  forme(or, "M-16-37H16V98H-16Z");
  forme("#fff2c6", "M-16-37H16V12H-16Z");
  ctx.restore();
  forme(baie, "M830 419H1072L1093 465H809Z");
  couleurBarre(ctx, "#d29940", 801, 460, 300, 11);
  couleurBarre(ctx, "#eeb955", 823, 411, 256, 11);
  etoile(777, 99, 14, "#dc9a39");
  etoile(1137, 385, 11, "#dc9a39");

  ctx.fillStyle = vert;
  ctx.fillRect(0, 512, 1200, 118);
  ctx.fillStyle = creme;
  ctx.font = "42px " + serif;
  ctx.fillText("Les colis de Noël des aînés", 66, 587);
  ctx.fillStyle = or;
  ctx.font = "700 30px " + sans;
  ctx.textAlign = "right";
  ctx.fillText("colisnoelretraites.fr", 1134, 584);
  etoile(738, 572, 11);
  return ctx.canvas;
}

function couleurBarre(ctx, couleur, x, y, l, h) {
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, h / 2);
  ctx.fill();
}

// Pour les noms longs, essayer les coupures
// naturelles et retenir celle qui équilibre les deux lignes, sans abréger.
function nomCommune(ctx, nom) {
  ctx.font = "100px " + serif;
  const largeur = texte => ctx.measureText(texte).width;
  let lignes = [nom], maximum = largeur(nom);
  if (maximum > 945) {
    for (const coupure of nom.matchAll(/[ -]/g)) {
      const i = coupure.index + 1;
      const paire = [nom.slice(0, i).trim(), nom.slice(i).trim()];
      const taille = Math.max(...paire.map(largeur));
      if (taille < maximum) {
        lignes = paire;
        maximum = taille;
      }
    }
  }
  const px = Math.min(lignes.length === 1 ? 108 : 81, Math.floor(64900 / maximum));
  ctx.fillStyle = vert;
  ctx.font = px + "px " + serif;
  lignes.forEach((s, i) => ctx.fillText(s, 64, 224 + px * (.32 + i - (lignes.length - 1) / 2)));
}

function dessiner(ctx, fond, { nom, departement, annee, remise, depense }) {
  ctx.drawImage(fond, 0, 0);
  ctx.fillStyle = baie;
  ctx.font = "700 33px " + sans;
  ctx.fillText("Noël " + annee + (departement ? "   ·   " + departement : ""), 68, 98, 678);
  nomCommune(ctx, nom);
  ctx.fillStyle = vert;
  ctx.font = "600 34px " + sans;
  const texte = depense ? "Dépense constatée · " + depense : "Dépense à documenter";
  const suite = ctx.measureText(texte).width > 682 && texte.match(/^(.*€)[\s·,]*(.+)$/);
  const y = suite ? 363 : 384;
  ctx.fillText(remise ? "Remise attestée" : "Remise à établir", 68, y);
  ctx.fillStyle = depense ? vert : "#774121";
  ctx.fillText(suite ? suite[1] : texte, 68, y + 53, 682);
  if (suite) {
    ctx.font = "500 27px " + sans;
    ctx.fillText(suite[2], 68, y + 92, 682);
  }
}

export async function imagesCommunes(sortie, dossiers) {
  polices();
  const destination = new URL("visuels/communes/", sortie);
  await mkdir(destination, { recursive: true });
  const fond = decor();
  let prochain = 0;
  // Deux surfaces réutilisées suffisent pour chevaucher dessin, encodage et
  // écriture disque sans conserver la collection entière en mémoire.
  async function produire() {
    const ctx = toile();
    while (prochain < dossiers.length) {
      const fiche = dossiers[prochain++];
      if (!/^(?:\d{5}|2[AB]\d{3})$/.test(fiche.code)) throw Error("Code communal invalide.");
      dessiner(ctx, fond, fiche);
      let jpg = await ctx.canvas.encode("jpeg", 42);
      if (jpg.length >= 40_000) jpg = await ctx.canvas.encode("jpeg", 34);
      if (jpg.length >= 40_000) jpg = await ctx.canvas.encode("jpeg", 28);
      await writeFile(new URL(fiche.code + ".jpg", destination), jpg);
    }
  }
  await Promise.all([produire(), produire()]);
}
