// Ce paramètre existe uniquement dans la compilation sans hébergeur imposé.
declare const __PANIER_AUTONOME__: boolean;
export const autonome = typeof __PANIER_AUTONOME__ !== "undefined" && __PANIER_AUTONOME__;

// Tous les documents autonomes se trouvent dans le même répertoire.
// Aucun nom de domaine, préfixe de dépôt ou règle de réécriture à configurer.
export function relatif(lien: string) {
  if (!lien.startsWith("/") || lien.startsWith("//")) return lien;
  const [route, suite] = lien.split(/(?=[?#])(.+)/, 2);
  const fin = suite || "";
  if (route === "/") return "./index.html" + fin;
  const detail = route.match(/^\/(fiche|marche|commune)\/([^/]+)$/);
  if (detail) return "./" + detail[1] + ".html?" + (detail[1] === "commune" ? "code" : "id") +
    "=" + detail[2] + (fin.startsWith("?") ? "&" + fin.slice(1) : fin);
  if (/^\/[a-z-]+$/.test(route)) return "." + route + ".html" + fin;
  return "." + lien;
}
export const chemin = (lien: string) => autonome ? relatif(lien) : lien;

export function telechargerJSON(nom: string, objet: unknown) {
  const fichier = new Blob([JSON.stringify(objet, null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(fichier);
  a.download = nom;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
