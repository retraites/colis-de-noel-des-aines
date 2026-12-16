import reference from "../public/donnees/communes.json";
import changements from "../public/donnees/variations-communes.json";
import { anneeValide, dernierCOG } from "./couverture";
import type { Commune } from "./catalogue";
type Delta = { supprimer: string[]; inscrire: Commune[] };
const deltas = changements as unknown as Record<string, Delta>;
const base = reference as unknown as Commune[];
export function annuaireAnnuel(annee: number): Commune[] {
  if (!anneeValide(String(annee))) throw Error("Millésime inconnu");
  if (annee === dernierCOG) return base;
  const codes = new Map(base.map((row) => [row[0], row] as const));
  for (let n = dernierCOG - 1; n >= annee; n--) {
    const delta = deltas[String(n)];
    delta.supprimer.forEach((code) => codes.delete(code));
    delta.inscrire.forEach((row) => codes.set(row[0], row));
  }
  return Array.from(codes.values()).sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );
}
