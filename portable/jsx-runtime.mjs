// Couche d’adaptation réservée à l’édition statique. Normaliser aussi les liens
// dynamiques, avant le rendu, pour préserver les formulaires et les nouveaux onglets.
import { jsx as simple, jsxs as multiple, Fragment } from "react/jsx-runtime";
import { relatif } from "../lib/chemins.mts";
export { Fragment };

function cheminWeb(lien) {
  if (typeof lien !== "string") return lien;
  if (lien.startsWith("/api/annuaire/") || lien.startsWith("/api/enquetes/") || lien.startsWith("/recherches/file"))
    return "./export.html?fichier=" + encodeURIComponent(lien);
  return relatif(lien);
}

function adapter(fabrique) {
  return (tag, props, cle) => {
    if (tag === "a" && typeof props.href === "string" && props.href.startsWith("/")) {
      const href = cheminWeb(props.href);
      props = { ...props, href };
      if (href.startsWith("./export.html?")) delete props.download;
    } else if (tag === "form" && typeof props.action === "string") {
      props = { ...props, action: cheminWeb(props.action) };
    } else if (tag === "img" && typeof props.src === "string") {
      props = { ...props, src: cheminWeb(props.src) };
    }
    return fabrique(tag, props, cle);
  };
}
export const jsx = adapter(simple);
export const jsxs = adapter(multiple);
