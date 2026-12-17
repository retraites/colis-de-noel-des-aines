import type { RecordBase } from "./catalogue";

export type PointCommune = {
  code: string;
  nom: string;
  dept: string;
  lon: number;
  lat: number;
  fiches: RecordBase[];
  remise: boolean;
};

export type Territoire = {
  code: string;
  nom: string;
  type: string;
  dept: string;
  fiches: RecordBase[];
};

const types: Record<string, string> = {
  CD: "Département",
  CIAS: "Centre intercommunal d’action sociale",
  EPCI: "Intercommunalité",
  CT: "Collectivité territoriale",
};

// 02475 était une commune de l’Aisne jusqu’en 2018. En 2018, 02360
// désignait encore Guignicourt. Le code de la pièce reste celui d’origine.
// https://www.insee.fr/fr/statistiques/2011101?geo=COM-02475
// Position de la mairie déléguée, pour la vue historique uniquement.
// https://lannuaire.service-public.gouv.fr/hauts-de-france/aisne/7a0c3ad4-8903-4707-beae-b51b61902f9d
const fusions: Record<string, {
  depuis: number; code: string; nom: string; ancienPoint: number[];
}> = {
  "02475": {
    depuis: 2019, code: "02360", nom: "Villeneuve-sur-Aisne",
    ancienPoint: [4.0076156, 49.418816],
  },
};

function autreTerritoire(r: RecordBase, code: string) {
  const prefixe = code.split("-")[0];
  const communaute = /^Communauté de communes (?:de la |du |des |de l’|de )/i;
  const nom = r.city.replace(communaute, "");
  const type = communaute.test(r.city) ? "Communauté de communes"
    : code === "CT-978" ? "Collectivité d’outre-mer" : types[prefixe] || "Collectivité";
  return { code, nom, type, dept: r.dept || "", fiches: [] } as Territoire;
}

const parAnnee = (a: RecordBase, b: RecordBase) =>
  b.year - a.year || a.title.localeCompare(b.title, "fr") || a.id.localeCompare(b.id);

export function classerCampagnes(
  lignes: RecordBase[], centres: Record<string, number[]>, annee: string,
) {
  const communes = new Map<string, PointCommune>();
  const groupes = new Map<string, Territoire>();
  const aLocaliser: RecordBase[] = [];
  for (const r of lignes) {
    if (!r.code) {
      aLocaliser.push(r);
      continue;
    }
    if (!/^(\d{5}|2[AB]\d{3})$/.test(r.code)) {
      const groupe = groupes.get(r.code) ?? autreTerritoire(r, r.code);
      groupe.fiches.push(r);
      groupes.set(r.code, groupe);
      continue;
    }
    const fusion = fusions[r.code];
    const actuelle = fusion && (!annee || Number(annee) >= fusion.depuis);
    const code = actuelle ? fusion.code : r.code;
    const nom = actuelle ? fusion.nom : r.city;
    // Le centre géométrique de Cayenne tombe en mer. Même point intérieur
    // que le libellé du fond de Guyane, issu du contour communal.
    const coord = fusion && !actuelle ? fusion.ancienPoint
      : code === "97302" ? [-52.30995, 4.93924] : centres[code];
    if (!coord) {
      aLocaliser.push(r);
      continue;
    }
    let point = communes.get(code);
    if (!point) {
      point = {
        code, nom, dept: r.dept || "", lon: coord[0], lat: coord[1],
        fiches: [], remise: false,
      };
      communes.set(code, point);
    }
    point.fiches.push(r);
    if (r.stage === "distribue") point.remise = true;
  }
  const territoires = new Map<string, PointCommune[]>();
  for (const point of communes.values()) {
    point.fiches.sort(parAnnee);
    const zone = /^(97|98)/.test(point.code) ? point.code.slice(0, 3) : "metropole";
    if (!territoires.has(zone)) territoires.set(zone, []);
    territoires.get(zone)!.push(point);
  }
  const collectivites = [...groupes.values()].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  for (const groupe of collectivites) groupe.fiches.sort(parAnnee);
  return { territoires, collectivites, aLocaliser };
}
