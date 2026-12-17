// Génération locale au moment du téléchargement. L’adresse de la page ne sert
// qu’à retrouver son code communal. Aucun paramètre de navigation n’est imprimé.
const domaine = "colisnoelretraites.fr";
const marque = "Les colis de Noël des aînés";
const sapin = "#104c3f", encre = "#123b33", baie = "#b31f34";
const creme = "#f8f4e9", or = "#ffda91";
const serif = '"DM Serif Text", Georgia, serif';
const sans = '"DM Sans", Arial, sans-serif';

function codeCommune(adresse) {
  try {
    const u = new URL(adresse, "https://" + domaine);
    const page = u.pathname.split("/").pop();
    const code = /^commune-(?:\d{5}|2[AB]\d{3})\.html$/.test(page) ? page.slice(8,-5)
      : page === "commune.html" ? u.searchParams.get("code")
      : page === "fiche.html" ? u.searchParams.get("id")?.split("-")[0] : "";
    return /^(?:\d{5}|2[AB]\d{3})$/.test(code) ? code : "";
  } catch {
    return "";
  }
}

async function illustration(nom) {
  const img = new Image();
  img.src = new URL("./visuels/" + nom, import.meta.url).href;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

async function police(famille, fichier, poids) {
  if (!document.fonts) return;
  try {
    // Les pages mobiles utilisent les polices système à l’écran.
    const faces = await document.fonts.load('32px "' + famille + '"');
    if (!faces.length && typeof FontFace !== "undefined") {
      const url = new URL("./fonts/" + fichier, import.meta.url);
      const face = new FontFace(famille, 'url("' + url.href + '")', { weight: poids });
      document.fonts.add(await face.load());
    }
  } catch {
    // Les familles de secours sont aussi mesurées avant composition.
  }
}

function dessiner(ctx, img, x, y, largeur) {
  if (img) ctx.drawImage(img, x, y, largeur, largeur * img.naturalHeight / img.naturalWidth);
}

function nettoyer(valeur) {
  return String(valeur ?? "").slice(0, 1000).normalize("NFC").trim().replace(/\s+/g, " ")
    .replace(/(\d) (?=\d{3}\b|€|%)/g, "$1\u202f").replace(/ ([?!:;])/g, "\u00a0$1");
}

// Préserver les mots et les groupes de chiffres. Pour les noms de communes
// composés, préférer les traits d’union aux coupures en milieu de mot.
function lignes(ctx, valeur, largeur) {
  const liste = [];
  let ligne = "";
  for (const mot of valeur.split(" ")) {
    if (!mot) continue;
    const suite = ligne ? ligne + " " + mot : mot;
    if (ctx.measureText(suite).width <= largeur) {
      ligne = suite;
      continue;
    }
    if (ctx.measureText(mot).width <= largeur) {
      if (ligne) liste.push(ligne);
      ligne = mot;
      continue;
    }
    for (const [i, fragment] of mot.split(/(?<=-)/).entries()) {
      if (!fragment) continue;
      const essai = ligne && !i ? ligne + " " + fragment : ligne + fragment;
      if (ctx.measureText(essai).width <= largeur) {
        ligne = essai;
        continue;
      }
      if (ligne) liste.push(ligne);
      ligne = "";
      for (const c of fragment) {
        if (ctx.measureText(ligne + c).width > largeur) {
          liste.push(ligne);
          ligne = "";
        }
        ligne += c;
      }
    }
  }
  if (ligne) liste.push(ligne);
  return liste;
}

function composer(ctx, valeur, largeur, hauteur, maxi, mini, interligne, style) {
  let liste, pas;
  for (let taille = maxi; taille >= mini; taille--) {
    ctx.font = style(taille);
    pas = Math.round(taille * interligne);
    liste = lignes(ctx, valeur, largeur);
    if (liste.length * pas <= hauteur) break;
    if (taille === mini) {
      liste.length = Math.max(1, Math.floor(hauteur / pas));
      const fin = Array.from(liste.pop());
      while (fin.length && ctx.measureText(fin.join("") + "…").width > largeur) fin.pop();
      liste.push(fin.join("").trimEnd() + "…");
    }
  }
  // Équilibrer la dernière ligne, particulièrement visible en format vertical.
  if (liste.length > 1 && !liste.at(-1).endsWith("…")) {
    for (const proportion of [0.94, 0.88, 0.82]) {
      const autre = lignes(ctx, valeur, largeur * proportion);
      if (autre.length !== liste.length) break;
      if (ctx.measureText(autre.at(-1)).width > ctx.measureText(liste.at(-1)).width) liste = autre;
    }
  }
  return { liste, pas, hauteur: liste.length * pas, font: ctx.font };
}

function imprimer(ctx, bloc, x, y, couleur) {
  ctx.font = bloc.font;
  ctx.fillStyle = couleur;
  bloc.liste.forEach((v, i) => ctx.fillText(v, x, y + (i + 0.5) * bloc.pas));
}

function etoile(ctx, x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r, r);
  ctx.fillStyle = "#d79b39";
  ctx.beginPath();
  ctx.moveTo(0, -1.3);
  for (const [a, b] of [[1, 0], [0, 1.3], [-1, 0], [0, -1.3]])
    ctx.quadraticCurveTo(0, 0, a, b);
  ctx.fill();
  ctx.restore();
}

function pied(ctx, story, village, neige, code) {
  const { width, height } = ctx.canvas;
  const haut = story ? 1480 : 514;
  ctx.fillStyle = sapin;
  ctx.fillRect(0, haut, width, height - haut);
  if (neige) {
    ctx.globalAlpha = 0.45;
    dessiner(ctx, neige, 0, haut, width);
    ctx.globalAlpha = 1;
  }
  ctx.textAlign = story ? "center" : "left";
  ctx.fillStyle = creme;
  ctx.font = (story ? 54 : 36) + "px " + serif;
  ctx.fillText(marque, story ? width / 2 : 65, story ? 1563 : 570);
  ctx.textAlign = story ? "center" : "right";
  ctx.fillStyle = or;
  ctx.font = "700 " + (story ? 38 : 28) + "px " + sans;
  ctx.fillText(domaine, story ? width / 2 : width - 65, story ? 1634 : code ? 552 : 572);
  if (code) {
    ctx.font = "500 " + (story ? 29 : 21) + "px " + sans;
    ctx.fillStyle = creme;
    ctx.fillText("Code INSEE " + code, story ? width / 2 : width - 65, story ? 1695 : 591);
  }
  if (story) dessiner(ctx, village, -300, height - 144, 1440);
}

export async function creerVisuel({ titre, texte, etiquette, adresse }, format) {
  if (format !== "story" && format !== "carte") throw new RangeError("Format de partage inconnu.");
  const story = format === "story";
  const canvas = document.createElement("canvas");
  canvas.width = story ? 1080 : 1200;
  canvas.height = story ? 1920 : 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Le navigateur ne peut pas créer l’image.");
  const [panier, houx, neige, village] = await Promise.all([
    illustration("panier.webp"), illustration("houx.svg"), illustration("neige.svg"),
    story && illustration("village.svg"),
    police("DM Serif Text", "dm-serif.woff2", "400"),
    police("DM Sans", "dm-sans.woff2", "100 1000"),
  ]);

  ctx.fillStyle = creme;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = "middle";
  const nom = nettoyer(titre) || marque;
  const annee = nom.match(/ · (\d{4})$/);
  const contexte = [nettoyer(etiquette), annee?.[1]].filter(Boolean).join(" · ");
  const resume = nettoyer(texte);
  const dense = nom.length + resume.length > 195;
  const largeur = story ? 884 : !panier ? 1070 : dense ? 687 : 610;
  const centre = story || !panier;
  ctx.textAlign = centre ? "center" : "left";
  const origine = centre ? canvas.width / 2 : 65;
  const titreBloc = composer(ctx, annee ? nom.slice(0, annee.index) : nom,
    largeur, story ? 295 : 170, story ? 104 : 78, story ? 60 : 44, 1.05, t => t + "px " + serif);
  const texteBloc = composer(ctx, resume, largeur,
    (story ? 550 : 354) - titreBloc.hauteur, story ? 48 : 34, story ? 34 : 24, 1.26,
    t => "500 " + t + "px " + sans);
  const inter = story ? 36 : 24;
  const hauteur = titreBloc.hauteur + texteBloc.hauteur + inter;
  const y = Math.round(((story ? (panier ? 1090 : 1575) : 579) - hauteur) / 2);

  const label = composer(ctx, contexte.toLocaleUpperCase("fr"), largeur - (story ? 0 : 74),
    story ? 64 : 34, story ? 34 : 23, story ? 24 : 17, 1.1, t => "800 " + t + "px " + sans);
  const repere = y - (story ? 70 : 46);
  if (houx && story) {
    ctx.fillStyle = "#d5b984";
    for (const x of [272, 640]) ctx.fillRect(x, repere - 85, 168, 2);
    dessiner(ctx, houx, 474, repere - 130, 132);
  } else if (houx && !centre) {
    dessiner(ctx, houx, origine, repere - 7, 55);
  }
  imprimer(ctx, label, origine + (centre || !houx ? 0 : 72), repere, baie);
  imprimer(ctx, titreBloc, origine, y, sapin);
  imprimer(ctx, texteBloc, origine, y + titreBloc.hauteur + inter, encre);

  if (panier) {
    dessiner(ctx, panier, story ? 111 : dense ? 760 : 672, story ? 862 : dense ? 118 : 90,
      story ? 858 : dense ? 425 : 510);
    const eclats = story ? [[167,935,19],[130,973,8],[884,1268,14],[925,1230,8]]
      : dense ? [[795,138,14],[776,163,6],[1155,357,12],[1168,338,5]]
      : [[712,144,14],[695,170,6],[1138,375,12],[1160,354,5]];
    for (const e of eclats) etoile(ctx, ...e);
  }
  pied(ctx, story, village, neige, codeCommune(adresse));
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("L’export PNG a échoué.")), "image/png");
  });
}
