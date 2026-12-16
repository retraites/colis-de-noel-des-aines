import type { Campaign, Commune } from "./catalogue";

type Fiche = Pick<Campaign, "code" | "id" | "title" | "stage" | "year">;
export type Suivi = { commune: Commune; nouvelles: Omit<Fiche, "code">[] };
export type Modification = { code: string } & (
  { action: "suivre" } | { action: "retirer" } | { action: "lire"; ids: string[] }
);

export type Historique = { code: string; lues: string[] }[];
export const format = "panier-public/alertes";
export const limite = 4_000_000;
export const sauvegarde = (suivis: Historique) => ({ format, version: 1, suivis });

export function lireSauvegarde(texte: string): Historique {
  const erreur = Error("Fichier d’alertes invalide. Les suivis de ce navigateur sont conservés.");
  if (!texte || texte.length > limite) throw erreur;
  let data;
  try { data = JSON.parse(texte); } catch { throw erreur; }
  if (data?.format !== format || data.version !== 1 || !Array.isArray(data.suivis)) throw erreur;
  const codes = new Set<string>();
  return data.suivis.map((ligne: unknown) => {
    if (!ligne || typeof ligne !== "object") throw erreur;
    const { code, lues } = ligne as Record<string, unknown>;
    if (typeof code !== "string" || !/^(?:\d{5}|2[AB]\d{3})$/.test(code) || codes.has(code) ||
        !Array.isArray(lues) || !lues.every(id => typeof id === "string" && /^[a-zA-Z0-9._-]{1,240}$/.test(id))) throw erreur;
    codes.add(code);
    return { code, lues: [...new Set<string>(lues)] };
  });
}

// Un import ne supprime ni les abonnements locaux, ni les lectures de l’autre appareil.
export function reunirSuivis(avant: Historique, ajouts: Historique, villes: Map<string, Commune>) {
  const fusion = new Map(avant.map(s => [s.code, s]));
  for (const { code, lues } of ajouts) {
    if (!villes.has(code)) throw Error("Code Insee absent de cet annuaire (" + code + "). Import annulé.");
    fusion.set(code, { code, lues: [...new Set([...(fusion.get(code)?.lues || []), ...lues])] });
  }
  return [...fusion.values()];
}

export function changerSuivis(avant: Historique, demande: Modification, fiches: Fiche[]) {
  const { code } = demande;
  if (demande.action === "retirer") return avant.filter(s => s.code !== code);
  const presentes = fiches.filter(c => c.code === code).map(c => c.id);
  if (demande.action === "suivre") return avant.some(s => s.code === code)
    ? avant : [{ code, lues: presentes }, ...avant];
  const visibles = new Set(demande.ids);
  return avant.map(s => s.code === code ? {
    code, lues: [...new Set([...s.lues, ...presentes.filter(id => visibles.has(id))])],
  } : s);
}

export function nouvellesFiches(historique: Historique, villes: Map<string, Commune>, fiches: Fiche[]): Suivi[] {
  const parCode = new Map(historique.map(({ code, lues }) => {
    const commune: Commune = villes.get(code) ?? [code, "Ancienne commune " + code, ""];
    const suivi: Suivi = { commune, nouvelles: [] };
    return [code, { suivi, lues: new Set(lues) }];
  }));
  for (const { code, id, year, title, stage } of fiches) {
    const groupe = code && parCode.get(code);
    if (groupe && !groupe.lues.has(id)) groupe.suivi.nouvelles.push({ id, year, title, stage });
  }
  return [...parCode.values()].map(g => g.suivi).sort((a, b) => b.nouvelles.length - a.nouvelles.length);
}
