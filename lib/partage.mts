import type { Campaign, Market } from "./catalogue";

// Le partage est réactivé depuis l’attribut data-partage de la fiche statique.
export function donneesPartage(r: Campaign | Market) {
  return {
    id: r.id, city: r.city, year: r.year, title: r.title, org: r.org,
    q: r.q,
    approx: "approx" in r ? r.approx : undefined,
    unite: r.q != null && typeof r.unit === "string" ? r.unit : undefined,
    amount: r.amount, amountKind: r.amountKind, tax: r.tax,
    sources: [{ publisher: r.sources[0]?.publisher }],
  };
}

export type FichePartage = ReturnType<typeof donneesPartage>;

// Construire le lien à partir de la fiche consultée. Les éventuels paramètres
// ajoutés au lien d’arrivée restent dans le navigateur du lecteur.
export function adressePartage(href: string, id: string, autonome: boolean) {
  const source = new URL(href);
  const chemin = source.origin + source.pathname;
  return autonome ? chemin + "?id=" + encodeURIComponent(id) : chemin;
}

export function volumePartage(r: FichePartage, num: (n: number) => string) {
  if (r.q == null) return null;
  const nombre = num(r.q);
  const precision = r.approx ? " · borne ou arrondi" : "";
  return {
    valeur: nombre + (r.approx ? "*" : ""),
    precision,
    texte: nombre + " " + (r.unite || "unités") + precision,
  };
}
