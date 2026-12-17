export type Vue = "campagnes" | "marches" | "communes";
export type Filters = {
  q: string;
  year: string;
  region: string;
  dept: string;
  stage: string;
  family: string;
  money: boolean | "depense";
  sort: string;
  coverage: string;
};
export const clear: Filters = {
  q: "", year: "", region: "", dept: "", stage: "", family: "",
  money: false, sort: "selection", coverage: "",
};
const avances = ["region", "dept", "stage", "family", "money", "coverage", "sort"] as const;
export function filtresAvances(f: Filters) {
  return avances.filter(cle => f[cle] !== clear[cle]);
}
export type EtatVue = {
  f: Filters;
  page: number;
  more: boolean;
  affichage: "carte" | "liste";
};
type Registre = { tab: Vue; vues: Record<Vue, EtatVue> };

function vueInitiale(year = ""): EtatVue {
  return { f: { ...clear, year }, page: 1, more: false, affichage: "carte" };
}

export function registreInitial(dernierCOG: number): Registre {
  return {
    tab: "campagnes",
    vues: {
      campagnes: vueInitiale(),
      marches: vueInitiale(),
      communes: vueInitiale(String(dernierCOG)),
    },
  };
}

// Une sélection ordinaire ne copie aucun filtre d’une vue à l’autre.
export function ouvrirVue(registre: Registre, tab: Vue, vue?: EtatVue): Registre {
  if (vue) return { tab, vues: { ...registre.vues, [tab]: vue } };
  return registre.tab === tab ? registre : { ...registre, tab };
}

// Seul le raccourci explicite de recherche transmet les critères communs.
export function chercherDansAnnuaire(f: Filters, millesime: number): EtatVue {
  const vue = vueInitiale(String(millesime));
  return { ...vue, f: { ...vue.f, q: f.q, region: f.region, dept: f.dept },
    more: !!(f.region || f.dept) };
}

export function lireVue(
  recherche: string, anneesCOG: number[], anneesCampagnes: number[],
): { tab: Vue; vue: EtatVue } {
  const u = new URLSearchParams(recherche);
  const v = u.get("vue");
  const tab = v === "communes" || v === "marches" ? v : "campagnes";
  const annuaire = tab === "communes";
  const valeur = (k: string) => u.get(k) || "";
  const an = valeur("annee");
  let year = an === "toutes" ? "" : an;
  if (annuaire && an !== "toutes" && !anneesCOG.some(a => String(a) === an))
    year = String(anneesCOG[0]);
  if (tab === "campagnes" && !anneesCampagnes.some(a => String(a) === an))
    year = "";
  const f: Filters = {
    q: valeur("q"), year, region: valeur("region"), dept: valeur("departement"),
    stage: annuaire ? "" : valeur("statut"),
    family: tab === "campagnes" && ["noel", "festif", "festif-solidaire"].includes(valeur("famille")) ? valeur("famille") : "",
    coverage: annuaire ? valeur("couverture") : "",
    money: tab === "campagnes" && valeur("montant") === "depense"
      ? "depense" : !annuaire && valeur("montant") === "1",
    sort: annuaire ? "selection" : valeur("tri") || "selection",
  };
  const n = Number(u.get("page"));
  const page = Number.isSafeInteger(n) && n > 0 ? n : 1;
  const liste = valeur("affichage") === "liste" || (!u.has("affichage") && page > 1);
  return { tab, vue: {
    f, page,
    more: filtresAvances(f).length > 0,
    affichage: tab === "campagnes" && liste ? "liste" : "carte",
  } };
}

export function urlRegistre(href: string, tab: Vue, { f, page, affichage }: EtatVue) {
  const u = new URL(href);
  u.search = "";
  if (tab !== "campagnes") u.searchParams.set("vue", tab);
  if (tab === "campagnes" && affichage === "liste")
    u.searchParams.set("affichage", "liste");
  const fields = {
    q: f.q, annee: f.year || (tab === "communes" ? "toutes" : ""),
    region: f.region, departement: f.dept, statut: f.stage, famille: f.family,
    couverture: f.coverage, montant: f.money === "depense"
      ? (tab === "campagnes" ? "depense" : "") : f.money && tab !== "communes" ? "1" : "",
    tri: f.sort === "selection" ? "" : f.sort, page: page > 1 ? String(page) : "",
  };
  Object.entries(fields).forEach(([k, v]) => {
    if (v) u.searchParams.set(k, v);
  });
  return u;
}
