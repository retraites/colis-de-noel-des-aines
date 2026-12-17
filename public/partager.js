// Une seule fenêtre pour l’accueil et les dossiers. Ne jamais partager les
// champs d'un formulaire, les recherches, les paramètres entrants ou l’ancre.
const marque = "Les colis de Noël des aînés";
const accueil = "Que dépense votre commune pour les colis de Noël des aînés ? Consultez les sources et aidez le collectif à compléter la carte.";
const publiques = /^(?:seniors|missions|couverture|contribuer|methode|recherches|base|enquetes|veille-seniors|export)\.html$/;

export function sujet(href, fiche, meta = {}) {
  const origine = new URL(".", href);
  const page = new URL(href).pathname.split("/").pop();
  const url = new URL("./" + (page || ""), origine);
  if ((page === "commune.html" || page === "commune-"+fiche?.code+".html") && /^(?:\d{5}|2[AB]\d{3}|(?:CIAS|EPCI|CD|CT)-[0-9A-Z]{2,12})$/.test(fiche?.code)) {
    if (/^(?:\d{5}|2[AB]\d{3})$/.test(fiche.code) && fiche.actuelle && (!fiche.annee || String(fiche.annee)==="2025")) {
      url.pathname=origine.pathname+"commune-"+fiche.code+".html";
    } else {
      url.pathname=origine.pathname+"commune.html";
      url.searchParams.set("code", fiche.code);
    }
    if (/^20\d\d$/.test(fiche.annee)) url.searchParams.set("annee", fiche.annee);
  } else if (["fiche.html","marche.html"].includes(page) && fiche?.id && /^[a-zA-Z0-9_-]{1,250}$/.test(fiche.id)) {
    url.searchParams.set("id", fiche.id);
  } else if (publiques.test(page) && meta.titre && meta.texte) {
    return {titre:meta.titre.split(" · ")[0], texte:meta.texte, etiquette:"Collectif citoyen", adresse:url.href};
  } else {
    return {titre:marque, texte:accueil, etiquette:"Carte citoyenne", adresse:origine.href};
  }
  return {titre:fiche.titre, texte:fiche.texte, etiquette:fiche.etiquette, adresse:url.href};
}

export function destinations({titre, texte, adresse}) {
  const resume = (titre === marque ? "" : titre + " · ") + texte;
  const legende = resume + "\n" + adresse;
  const court = Array.from(resume).length > 207 ? titre + " · Colis de Noël des aînés. Retrouvez les sources du collectif." : resume;
  const url = encodeURIComponent(adresse);
  return {legende, liens:[
    ["WhatsApp", "https://wa.me/?text=" + encodeURIComponent(legende)],
    ["Facebook", "https://www.facebook.com/sharer/sharer.php?u=" + url],
    ["X", "https://twitter.com/intent/tweet?text=" + encodeURIComponent(court) + "&url=" + url],
    ["LinkedIn", "https://www.linkedin.com/sharing/share-offsite/?url=" + url],
    ["Bluesky", "https://bsky.app/intent/compose?text=" + encodeURIComponent(
      Array.from(legende).length <= 295 ? legende : "Colis de Noël des aînés\n" + adresse)],
    ["Courriel", "mailto:?subject=" + encodeURIComponent(titre) + "&body=" + encodeURIComponent(legende)],
  ]};
}

let feuille;
function habillage() {
  if (!feuille) feuille = new Promise(resolve => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = new URL("partage.css", import.meta.url).href;
    css.onload = resolve;
    css.onerror = () => { feuille = undefined; css.remove(); resolve(); };
    document.head.append(css);
  });
  return feuille;
}

function ouvrir(d) {
  const boite = document.createElement("dialog");
  boite.id = "diffusion";
  boite.setAttribute("aria-labelledby","diffusion-titre");
  // Seul le gabarit statique est du HTML. Les données passent par le DOM.
  boite.innerHTML = '<header><h2 id="diffusion-titre">Partager</h2><form method="dialog"><button aria-label="Fermer" autofocus>×</button></form></header>' +
    '<div class="diff-corps"><strong class="diff-nom"></strong><p class="diff-texte"></p>' +
    '<div class="diff-ligne"><button class="diff-copie fort">Copier le lien</button><button class="diff-natif">Autres applis</button>' +
    '<button class="diff-legende">Copier la légende</button></div>' +
    '<textarea aria-label="Texte à copier" readonly hidden></textarea><p class="diff-etat" role="status"></p>' +
    '<div class="diff-liens"></div>' +
    '<section><h3>Visuels et code QR</h3>' +
    '<p>Pour Instagram ou TikTok, ajoutez le lien à votre publication. Pour une affiche, choisissez le code QR.</p>' +
    '<div class="diff-ligne"><button data-format="story" aria-pressed="false">Story · 9∶16</button>' +
    '<button data-format="carte" aria-pressed="false">Carte · paysage</button>' +
    '<button data-format="qr" aria-pressed="false">Code QR</button></div>' +
    '<p role="status" class="diff-image-etat"></p><div class="diff-sortie" hidden><img alt=""><div><a class="fort">Enregistrer le PNG</a>' +
    '<button hidden>Partager l’image</button></div></div></section></div>';
  const el = s => boite.querySelector(s);
  el(".diff-nom").textContent = d.titre;
  el(".diff-texte").textContent = d.texte;
  const {legende, liens} = destinations(d);
  const etat = el(".diff-etat");
  const champ = el("textarea");
  async function copier(texte, retour) {
    try {
      await navigator.clipboard.writeText(texte);
      champ.hidden = true;
      etat.textContent = retour;
    } catch {
      champ.value = texte;
      champ.hidden = false;
      champ.focus();
      champ.select();
      etat.textContent = "Copiez le texte sélectionné.";
    }
  }
  el(".diff-copie").onclick = () => copier(d.adresse,"Lien copié.");
  el(".diff-legende").onclick = () => copier(legende,"Légende et lien copiés.");
  async function envoyer(donnees) {
    try {
      await navigator.share(donnees);
    } catch (e) {
      if (e.name !== "AbortError") (donnees.files ? el(".diff-image-etat") : etat).textContent =
        donnees.files ? "Enregistrez l’image, puis ouvrez votre application." : "Utilisez « Copier le lien » pour partager cette page.";
    }
  }
  el(".diff-natif").hidden = typeof navigator.share !== "function";
  el(".diff-natif").onclick = () => envoyer({title:d.titre, text:legende.split("\n")[0], url:d.adresse});
  for (const [nom, lien] of liens) {
    const a = document.createElement("a");
    a.href = lien;
    if (!lien.startsWith("mailto:")) a.target = "_blank";
    a.rel = "noopener noreferrer nofollow";
    a.textContent = nom;
    el(".diff-liens").append(a);
  }

  let blobURL, tour = 0;
  const sortie = el(".diff-sortie");
  const attente = el(".diff-image-etat");
  const image = el("img");
  const ouvrirAppli = el(".diff-sortie button");
  const boutons = boite.querySelectorAll("[data-format]");
  for (const bouton of boutons) bouton.onclick = async () => {
    const generation = ++tour;
    const format = bouton.dataset.format;
    if (blobURL) URL.revokeObjectURL(blobURL);
    sortie.hidden = ouvrirAppli.hidden = true;
    ouvrirAppli.onclick = null;
    attente.textContent = "Préparation de l’image…";
    for (const b of boutons) {
      b.setAttribute("aria-pressed", String(b === bouton));
      b.disabled = true;
    }
    try {
      const qr = format === "qr";
      const blob = qr ? await (await import("./qr-partage.js")).creerQR(d.adresse)
        : await (await import("./visuel-partage.mjs")).creerVisuel(d, format);
      if (generation !== tour || !boite.open) return;
      image.src = blobURL = URL.createObjectURL(blob);
      sortie.classList.toggle("diff-qr", qr);
      image.alt = (qr ? "Code QR pour " : "Aperçu du visuel pour ") + d.titre;
      const fichier = el(".diff-sortie a");
      fichier.href = blobURL;
      fichier.download = "colis-noel-" + format + ".png";
      attente.textContent = qr ? "Ce code QR ouvre " + d.adresse
        : format === "story" ? "Format vertical · 1 080 × 1 920 px" : "Format paysage · 1 200 × 630 px";
      sortie.hidden = false;
      if (navigator.share && navigator.canShare && typeof File === "function") {
        const files = [new File([blob], fichier.download, {type:"image/png"})];
        if (navigator.canShare({files})) {
          ouvrirAppli.hidden = false;
          ouvrirAppli.onclick = () => envoyer({files});
        }
      }
      await image.decode().catch(() => {});
      if (boite.open && generation === tour) boite.scrollTop = boite.scrollHeight;
    } catch {
      if (sortie.hidden) attente.textContent = "Image indisponible. Vous pouvez copier le lien et la légende.";
    } finally {
      for (const b of boutons) b.disabled = false;
    }
  };
  boite.onclose = () => {
    tour++;
    if (blobURL) URL.revokeObjectURL(blobURL);
    boite.remove();
  };
  boite.addEventListener("click", e => {
    if (e.target !== boite) return;
    const r = boite.getBoundingClientRect();
    if (e.clientX < r.left || e.clientY < r.top || e.clientX > r.right || e.clientY > r.bottom) boite.close();
  });
  document.body.append(boite);
  boite.showModal();
}

if (typeof document !== "undefined") document.addEventListener("click", async event => {
  const bouton = event.target.closest?.("[data-diffuser]");
  if (!bouton) return;
  const contexte = document.querySelector("main [data-diffuser]")?.dataset.diffuser;
  const info = sujet(location.href, contexte && JSON.parse(contexte), {
    titre:document.querySelector('meta[property="og:title"]')?.content,
    texte:document.querySelector('meta[property="og:description"]')?.content,
  });
  await habillage();
  if (!document.getElementById("diffusion")) ouvrir(info);
});
