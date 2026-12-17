import {pages, descriptions} from "./pages.mjs";

export const site = "https://colisnoelretraites.fr/";
const marque = pages.index;
const image = site + "visuels/partage-noel.png";
const echapper = valeur => valeur.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function metadonnees(page, local = {}) {
  const titre = local.titre || (page === "index" ? marque : pages[page] + " · " + marque);
  const commun = {title:titre, description:local.description || descriptions[page], image:local.image || image,
    "image:alt":local.image ? titre + ". " + local.description : "Les colis de Noël des aînés. Que dépense votre commune ?"};
  // Les fiches dépendent de la requête. Une adresse og:url générique
  // remplacerait le lien de la commune ou de la campagne par une page vide.
  const og = {type:"website", locale:"fr_FR", site_name:marque, ...commun,
    "image:type":local.image ? "image/jpeg" : "image/png", "image:width":"1200", "image:height":"630"};
  if (local.url) og.url = local.url;
  if (!["fiche","marche","commune"].includes(page)) og.url = site + (page === "index" ? "" : page+".html");
  function balises(type, prefixe, objet) {
    return Object.entries(objet).map(([k, v]) =>
      '<meta '+type+'="'+prefixe+':'+k+'" content="'+echapper(v)+'">').join("\n");
  }
  return [
    '<meta name="theme-color" content="#074c3f">',
    ["alertes","relecture"].includes(page) ? '<meta name="robots" content="noindex,nofollow">' : "",
    '<link rel="manifest" href="./app.webmanifest">',
    '<link rel="apple-touch-icon" sizes="180x180" href="./icones/apple.png">',
    '<meta name="apple-mobile-web-app-title" content="Colis de Noël">',
    balises("property","og",og),
    balises("name","twitter",{card:"summary_large_image", ...commun}),
    '<script defer src="./pwa.js"></script>',
    '<script type="module" src="./partager.js"></script>',
    page === "kit" ? '<script type="module" src="./qr-partage.js"></script>' : "",
    page === "confidentialite" ? '<script type="module" src="./droits.js"></script>' : "",
  ].join("\n");
}
